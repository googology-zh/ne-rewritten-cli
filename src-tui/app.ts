import readline from 'node:readline';
import process from 'node:process';
import type { NotationDefinition, TextSpec } from '@/notation-definition.ts';
import { resolve_display, resolve_display_name, resolve_name } from '@/notation-definition.ts';
import {
    get_category,
    get_category_ancestors,
    get_category_children,
    get_notation,
    get_root_items,
    list_notations,
} from '@/core/registry.ts';
import { FS_variant_label, active_FS_variant, list_FS_variants, resolve_FS } from '@/core/fs_variants.ts';
import { set_max_find_fs } from '@/core/expander.ts';
import { create_t } from '@/composables/use_i18n.ts';
import { CellBuffer, type Style } from './render/cell.ts';
import { get_theme, latex_color, THEME_IDS, type Theme } from './render/theme.ts';
import { detect_color_mode, type ColorMode } from './render/color.ts';
import { truncate, width as text_width, wrap } from './text/width.ts';
import { TreeStore, type VisibleNode } from './store/tree.ts';
import {
    ANALYSIS_DIR,
    SETTINGS_PATH,
    load_notation_state,
    save_notation_state,
    save_settings,
    type TuiSettings,
} from './store/settings.ts';
import { render_latex_png } from './latex/render.ts';
import { render_diagram_png } from './diagram/render.ts';
import { default_state_file, export_state_file, import_state_file } from './store/state_io.ts';
import {
    clear_images_sequence,
    detect_protocol,
    png_dimensions,
    protocol_label,
    protocol_sequence,
    type GraphicsProtocol,
    type ProtocolChoice,
    type ProtocolInfo,
} from './latex/protocol.ts';

type Focus = 'nav' | 'tree' | 'inspector';
type ModalState =
    | { kind: 'settings'; index: number }
    | { kind: 'help'; scroll: number }
    | { kind: 'latex'; tex: string; status: 'loading' | 'ready' | 'error'; png?: Buffer; message?: string }
    | { kind: 'diagram'; status: 'loading' | 'ready' | 'error'; png?: Buffer; message?: string }
    | { kind: 'find'; query: string; cursor: number; results: Array<{ id: string; label: string }>; index: number };

interface PromptState {
    kind: 'analysis' | 'find' | 'command';
    label: string;
    value: string;
    cursor: number;
    target?: string;
}

interface NavItem {
    kind: 'category' | 'notation';
    id: string;
    label: string;
}

interface SettingsItem {
    label: string;
    value: () => string;
    change: (dir: number) => void;
}

export interface AppOptions {
    settings: TuiSettings;
    notation?: string;
    expand?: number;
    protocol?: ProtocolChoice;
    width?: number;
    height?: number;
    snapshot?: boolean;
}

const UI = {
    zh: {
        tree: '展开树',
        inspector: '检查器',
        expression: '表达式',
        fs: '基本列',
        equiv: '等价表示',
        latex: 'LaTeX',
        description: '说明',
        analysis: '分析',
        path: '路径',
        no_selection: '（未选择节点）',
        empty_tree: '（空树；按 Enter 展开）',
        settings: '设置',
        help: '快捷键',
        close: 'Esc 关闭',
        save: '已保存',
        loading: '渲染中…',
        no_protocol: '当前终端未探测到图形协议；按 L 查看源码，或用 --protocol 指定。',
    },
    en: {
        tree: 'Tree',
        inspector: 'Inspector',
        expression: 'Expression',
        fs: 'Fundamental sequence',
        equiv: 'Equivalent notation',
        latex: 'LaTeX',
        description: 'Description',
        analysis: 'Analysis',
        path: 'Path',
        no_selection: '(no node selected)',
        empty_tree: '(empty tree; press Enter to expand)',
        settings: 'Settings',
        help: 'Keybindings',
        close: 'Esc to close',
        save: 'saved',
        loading: 'rendering…',
        no_protocol: 'No graphics protocol detected; press L for source or pass --protocol.',
    },
} as const;

export class App {
    readonly settings: TuiSettings;
    private t: (key: string, params?: Record<string, string>) => string;
    private theme: Theme;
    private notation!: NotationDefinition<unknown>;
    private store!: TreeStore;
    private protocol_info: ProtocolInfo;
    private color_mode: ColorMode;

    private focus: Focus = 'tree';
    private nav_path: string[] = [];
    private nav_level = 0;
    private nav_index = 0;
    private selected = 0;
    private scroll = 0;
    private status = '';
    private prompt: PromptState | null = null;
    private modal: ModalState | null = null;
    private images_visible = false;
    private latex_request = 0;
    private diagram_request = 0;
    private running = false;
    private resolve_exit: ((code: number) => void) | null = null;
    private readonly snapshot: boolean;
    private readonly forced_size?: { width: number; height: number };

    constructor(private readonly opts: AppOptions) {
        this.settings = opts.settings;
        this.t = create_t(this.settings.language);
        this.theme = get_theme(this.settings.color_scheme);
        this.protocol_info = detect_protocol(opts.protocol ?? this.settings.latex_protocol);
        this.color_mode = detect_color_mode();
        if (this.settings.color_mode !== 'auto') this.color_mode = this.settings.color_mode;
        this.snapshot = !!opts.snapshot;
        this.forced_size = opts.width && opts.height ? { width: opts.width, height: opts.height } : undefined;
        set_max_find_fs(this.settings.max_find_fs);
        this.select_notation(opts.notation ?? this.settings.current_notation_id);
        if (opts.expand && opts.expand > 0) {
            const node = this.current_node();
            if (node) {
                for (let i = 0; i < opts.expand; i++) {
                    const created = this.store.expand(node, this.settings.tier);
                    if (!created) break;
                }
                this.rebuild_selection();
            }
        }
    }

    private ui(): Record<keyof typeof UI.zh, string> {
        return this.settings.language === 'en' ? UI.en : UI.zh;
    }

    private size(): { width: number; height: number } {
        if (this.forced_size) return this.forced_size;
        const width = Math.max(40, process.stdout.columns ?? 120);
        const height = Math.max(16, process.stdout.rows ?? 40);
        return { width, height };
    }

    // ===== notation / tree =====

    private select_notation(id: string): void {
        const found = get_notation(id) ?? get_notation('bm4') ?? list_notations()[0];
        if (!found) throw new Error('没有任何已注册记号');
        this.notation = found;
        this.settings.current_notation_id = found.id;
        const n = found;
        this.nav_path = n.category_id ? get_category_ancestors(n.category_id) : [];
        this.nav_level = this.nav_path.length;
        this.nav_index = Math.max(0, this.items_at(this.nav_level).findIndex((x) => x.id === n.id));
        this.store = new TreeStore(n, this.settings, load_notation_state(n.id), () => this.save_state());
        this.selected = 0;
        this.scroll = 0;
        this.save_settings();
    }

    private save_state(): void {
        if (!this.store) return;
        save_notation_state(this.notation.id, this.store.snapshot_state());
    }

    private save_settings(): void {
        save_settings(this.settings);
    }

    private items_at(level: number): NavItem[] {
        if (this.settings.nav_mode === 'flat') {
            return list_notations().map((n) => ({ kind: 'notation', id: n.id, label: this.item_label('notation', n.id) }));
        }
        if (level <= 0) {
            return get_root_items().map((item) => ({
                kind: item.kind,
                id: item.id,
                label: this.item_label(item.kind, item.id),
            }));
        }
        const parent = this.nav_path[level - 1];
        if (!parent) return [];
        return get_category_children(parent).map((item) => ({
            kind: item.kind,
            id: item.id,
            label: this.item_label(item.kind, item.id),
        }));
    }

    private nav_rows(): Array<{ level: number; label: string; items: NavItem[] }> {
        if (this.settings.nav_mode === 'flat') {
            return [{ level: 0, label: 'flat', items: this.items_at(0) }];
        }
        const rows: Array<{ level: number; label: string; items: NavItem[] }> = [];
        rows.push({ level: 0, label: '根', items: this.items_at(0) });
        for (let i = 0; i < this.nav_path.length; i++) {
            const cat = get_category(this.nav_path[i]);
            rows.push({
                level: i + 1,
                label: cat ? (resolve_name(cat.simple_name ?? cat.name, this.t) ?? this.nav_path[i]) : this.nav_path[i],
                items: this.items_at(i + 1),
            });
        }
        return rows;
    }

    private item_label(kind: 'category' | 'notation', id: string): string {
        if (kind === 'category') {
            const cat = get_category(id);
            if (!cat) return id;
            return resolve_name(
                this.settings.notation_name_mode === 'simple' ? cat.simple_name ?? cat.name : cat.name,
                this.t,
            ) ?? id;
        }
        const n = get_notation(id);
        if (!n) return id;
        return resolve_name(
            this.settings.notation_name_mode === 'simple' ? n.simple_name ?? n.name : n.name,
            this.t,
        ) ?? id;
    }

    private visible(): VisibleNode[] {
        return this.store.visible();
    }

    private current_node() {
        return this.visible()[this.selected]?.node;
    }

    private rebuild_selection(): void {
        const rows = this.visible();
        if (rows.length === 0) {
            this.selected = 0;
            this.scroll = 0;
            return;
        }
        this.selected = Math.min(this.selected, rows.length - 1);
        this.scroll = Math.min(this.scroll, Math.max(0, rows.length - 1));
    }

    private move_selection(delta: number): void {
        const rows = this.visible();
        if (rows.length === 0) return;
        this.selected = Math.max(0, Math.min(rows.length - 1, this.selected + delta));
    }

    private expand_current(tier: number): void {
        const node = this.current_node();
        if (!node) return;
        if (this.store.is_folded(node) && node.children.length > 0) {
            this.store.set_folded(node, false);
            this.rebuild_selection();
            return;
        }
        try {
            const created = this.store.expand(node, tier);
            if (created) {
                this.status = `展开: ${this.plain_of(created.expr)}`;
                this.rebuild_selection();
                const rows = this.visible();
                const idx = rows.findIndex((r) => r.node === created);
                if (idx >= 0) this.selected = idx;
            } else {
                this.status = '无法继续展开';
            }
        } catch (err) {
            this.status = `展开失败: ${err instanceof Error ? err.message : String(err)}`;
        }
    }

    private plain_of(expr: unknown): string {
        try {
            return resolve_display(this.notation.display).plain(expr);
        } catch (err) {
            return `<显示失败: ${err instanceof Error ? err.message : String(err)}>`;
        }
    }

    private display_spec() {
        const eq = this.settings.equiv_active[this.notation.id];
        if (eq && this.notation.display_equiv?.[eq]) return this.notation.display_equiv[eq];
        return this.notation.display;
    }

    private active_equiv(): string | undefined {
        const eq = this.settings.equiv_active[this.notation.id];
        return eq && this.notation.display_equiv?.[eq] ? eq : undefined;
    }

    private cycle_equiv(dir = 1): void {
        const ids = Object.keys(this.notation.display_equiv ?? {});
        if (ids.length === 0) {
            this.status = '该记号没有等价表示';
            return;
        }
        const all = [undefined, ...ids];
        const cur = this.settings.equiv_active[this.notation.id];
        let idx = all.findIndex((x) => x === cur);
        if (idx < 0) idx = 0;
        idx = (idx + dir + all.length) % all.length;
        this.settings.equiv_active[this.notation.id] = all[idx];
        this.save_settings();
        this.status = `等价表示: ${this.equiv_label(all[idx])}`;
    }

    private equiv_label(id: string | undefined): string {
        if (!id) return this.settings.language === 'en' ? 'original' : '原记号';
        const spec = this.notation.display_equiv?.[id];
        if (!spec) return id;
        return resolve_display_name(spec, this.t) ?? id;
    }

    private cycle_variant(dir = 1): void {
        const ids = list_FS_variants(this.notation);
        if (ids.length === 0) return;
        const cur = active_FS_variant(this.settings, this.notation);
        let idx = ids.indexOf(cur);
        if (idx < 0) idx = 0;
        idx = (idx + dir + ids.length) % ids.length;
        this.settings.FS_active[this.notation.id] = ids[idx];
        this.save_settings();
        this.status = `基本列: ${FS_variant_label(ids[idx], this.t)}`;
    }

    private cycle_theme(dir = 1): void {
        let idx = THEME_IDS.indexOf(this.settings.color_scheme);
        if (idx < 0) idx = 0;
        idx = (idx + dir + THEME_IDS.length) % THEME_IDS.length;
        this.settings.color_scheme = THEME_IDS[idx];
        this.theme = get_theme(this.settings.color_scheme);
        this.save_settings();
        this.status = `主题: ${this.theme.label}`;
    }

    private cycle_name_mode(): void {
        this.settings.notation_name_mode = this.settings.notation_name_mode === 'simple' ? 'full' : 'simple';
        this.save_settings();
        this.status = `记号名: ${this.settings.notation_name_mode}`;
    }

    // ===== drawing =====

    render_frame(): string {
        const { width, height } = this.size();
        const buf = new CellBuffer(width, height, this.color_mode);
        buf.clear({ fg: this.theme.text, bg: this.theme.bg });
        this.draw_header(buf);
        const nav = this.draw_nav(buf);
        this.draw_toolbar(buf, nav.bottom + 1);
        this.draw_main(buf, nav.bottom + 2);
        this.draw_footer(buf);
        if (!this.prompt && this.modal) this.draw_modal(buf, this.modal);
        else if (this.prompt) this.draw_prompt(buf);
        return buf.to_ansi();
    }

    render(): void {
        if (this.snapshot) return;
        if (this.images_visible && !(this.modal?.kind === 'latex' || this.modal?.kind === 'diagram')) this.clear_images();
        const frame = this.render_frame();
        process.stdout.write('\x1b[H' + frame + '\x1b[J');
    }

    private clear_images(): void {
        if (this.protocol_info.protocol === 'kitty') process.stdout.write(clear_images_sequence('kitty'));
        if (this.protocol_info.protocol === 'sixel' && this.images_visible) process.stdout.write('\x1b[2J');
        this.images_visible = false;
    }

    private draw_header(buf: CellBuffer): void {
        const w = buf.width;
        buf.fill_rect(0, 0, w, 1, { bg: this.theme.primary_active, fg: this.theme.bg });
        buf.text(1, 0, ' NE-TUI · Notation Explorer ', { bg: this.theme.primary_active, fg: this.theme.bg, bold: true });
        const right = ` ${this.notation.id} · ${this.settings.language} · tier ${this.settings.tier} · ${this.theme.label} · ${protocol_label(this.protocol_info.protocol)} `;
        buf.text(Math.max(0, w - text_width(right)), 0, right, { bg: this.theme.primary_active, fg: this.theme.bg });
    }

    private draw_nav(buf: CellBuffer): { bottom: number } {
        const rows = this.nav_rows();
        const max_rows = 3;
        const shown = rows.slice(0, max_rows);
        let y = 1;
        for (const row of shown) {
            buf.fill_rect(0, y, buf.width, 1, { bg: this.theme.bg, fg: this.theme.text });
            const active_row = this.focus === 'nav' && this.nav_level === row.level;
            const marker = active_row ? '▸' : ' ';
            buf.text(0, y, marker, { fg: this.theme.accent, bold: true });
            let x = 2;
            const max_x = buf.width - 1;
            let hidden = 0;
            for (let i = 0; i < row.items.length; i++) {
                const item = row.items[i];
                const label = truncate(item.label, 22);
                const chip = ` ${label} `;
                const cw = text_width(chip);
                if (x + cw > max_x) {
                    hidden = row.items.length - i;
                    break;
                }
                const current = item.kind === 'notation' && item.id === this.notation.id;
                const selected = active_row && this.nav_index === i;
                const style: Style =
                    item.kind === 'category'
                        ? { bg: this.theme.category_bg, fg: this.theme.category, bold: true }
                        : { bg: this.theme.primary_bg, fg: this.theme.primary };
                if (current) style.inverse = true;
                if (selected) style.underline = true;
                buf.text(x, y, chip, style, cw);
                x += cw;
            }
            if (hidden > 0) {
                buf.text(Math.min(x + 1, max_x - 4), y, `+${hidden}`, { fg: this.theme.text_muted, dim: true });
            }
            y++;
        }
        // 如果当前记号在更深的分类里，而导航被截断，提示层数。
        if (rows.length > max_rows) {
            const more = ` … +${rows.length - max_rows} 层 `;
            buf.text(Math.max(0, buf.width - text_width(more)), 1 + max_rows - 1, more, {
                fg: this.theme.text_muted,
                bg: this.theme.bg,
                dim: true,
            });
        }
        return { bottom: y - 1 };
    }

    private draw_toolbar(buf: CellBuffer, y: number): void {
        if (y >= buf.height) return;
        buf.fill_rect(0, y, buf.width, 1, { bg: this.theme.bg_secondary, fg: this.theme.text_secondary });
        const parts = [
            ' s 设置',
            ' t 主题',
            ' m 名称',
            ' v 变体',
            ' e 等价',
            ' i 分析',
            ' L LaTeX',
            ' d 图表',
            ' Tab 焦点',
            ' ? 帮助',
            ' q 退出',
        ];
        buf.text(0, y, parts.join(' │ '), { bg: this.theme.bg_secondary, fg: this.theme.text_secondary }, buf.width);
    }

    private draw_main(buf: CellBuffer, y: number): void {
        const h = buf.height - y - 1;
        if (h <= 0) return;
        if (buf.width >= 110) {
            const tree_w = Math.max(45, Math.floor(buf.width * 0.62));
            this.draw_tree(buf, 0, y, tree_w, h);
            this.draw_inspector(buf, tree_w, y, buf.width - tree_w, h);
            return;
        }
        // 窄终端：树占满整行；Tab 聚焦检查器时，用覆盖层显示检查器。
        this.draw_tree(buf, 0, y, buf.width, h);
        if (this.focus === 'inspector') {
            const ox = 2;
            const oy = y + 1;
            const ow = buf.width - 4;
            const oh = Math.max(4, h - 2);
            buf.fill_rect(ox, oy, ow, oh, { bg: this.theme.bg, fg: this.theme.text });
            this.draw_inspector(buf, ox, oy, ow, oh);
        }
    }

    private draw_tree(buf: CellBuffer, x: number, y: number, w: number, h: number): void {
        const rows = this.visible();
        const head_style: Style = { fg: this.theme.text_secondary, bg: this.theme.bg_secondary, bold: true };
        buf.fill_rect(x, y, w, 1, head_style);
        buf.text(x + 1, y, ` ${this.ui().tree} · ${this.notation.id} · ${rows.length} 行 `, head_style, w - 2);
        const body_y = y + 1;
        const body_h = h - 1;
        if (rows.length === 0) {
            buf.text(x + 2, body_y, this.ui().empty_tree, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, w - 4);
            return;
        }
        if (this.selected < this.scroll) this.scroll = this.selected;
        if (this.selected >= this.scroll + body_h) this.scroll = this.selected - body_h + 1;
        this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, rows.length - body_h)));
        for (let i = 0; i < body_h; i++) {
            const idx = this.scroll + i;
            if (idx >= rows.length) break;
            const { node, depth } = rows[idx];
            const selected = idx === this.selected;
            const analyzed = this.store.has_analysis(node);
            let bg = this.theme.bg;
            if (analyzed) bg = this.theme.tree_analyzed;
            if (selected) bg = analyzed ? this.theme.tree_analyzed_hover : this.theme.tree_hover;
            const fg = selected ? this.theme.text : analyzed ? this.theme.text_secondary : this.theme.text;
            const row_style: Style = { bg, fg, bold: selected };
            buf.fill_rect(x, body_y + i, w, 1, row_style);
            const indent = Math.min(depth, 20) * 2;
            let glyph = '·';
            if (node.children.length > 0) glyph = this.store.is_folded(node) ? '▶' : '▼';
            else if (node.pending_items?.length) glyph = '◌';
            const marker = analyzed ? '● ' : '  ';
            const prefix = ' '.repeat(indent) + glyph + ' ' + marker;
            buf.text(x + 1, body_y + i, prefix, { ...row_style, fg: selected ? this.theme.accent : this.theme.text_muted }, w - 2);
            const expr_x = x + 1 + text_width(prefix);
            const plain = this.plain_of(node.expr);
            const expr = truncate(plain || '∅', Math.max(1, w - (expr_x - x) - 1));
            buf.text(expr_x, body_y + i, expr, row_style, w - (expr_x - x) - 1);
        }
        // 滚动条
        if (rows.length > body_h) {
            const bar_x = x + w - 1;
            const bar_h = Math.max(1, Math.floor((body_h * body_h) / rows.length));
            const bar_y = body_y + Math.floor((this.scroll / Math.max(1, rows.length - body_h)) * (body_h - bar_h));
            for (let i = 0; i < bar_h; i++) {
                buf.set(bar_x, bar_y + i, '█', { fg: this.theme.border_light, bg: this.theme.bg });
            }
        }
    }

    private draw_inspector(buf: CellBuffer, x: number, y: number, w: number, h: number): void {
        const border: Style = { fg: this.theme.border, bg: this.theme.bg };
        buf.box(x, y, w, h, border, this.ui().inspector);
        buf.text(x + 2, y, ` ${this.ui().inspector} `, { fg: this.theme.accent, bg: this.theme.bg, bold: true }, Math.max(1, w - 4));
        const node = this.current_node();
        const inner_x = x + 2;
        const inner_y = y + 1;
        const inner_w = w - 4;
        const inner_h = h - 2;
        if (!node) {
            buf.text(inner_x, inner_y, this.ui().no_selection, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, inner_w);
            return;
        }
        const lines: Array<{ text: string; style: Style }> = [];
        const push = (text: string, style: Style, indent = 0) => {
            const prefix = ' '.repeat(indent);
            for (const line of wrap(prefix + text, Math.max(1, inner_w))) {
                lines.push({ text: line, style });
            }
        };
        const section = (text: string) => {
            lines.push({ text: '', style: { fg: this.theme.text, bg: this.theme.bg } });
            push(text, { fg: this.theme.accent, bg: this.theme.bg, bold: true });
        };
        section(this.ui().expression);
        push(this.plain_of(node.expr), { fg: this.theme.text, bg: this.theme.bg }, 2);

        section(this.ui().fs);
        try {
            const fs = resolve_FS(this.notation, active_FS_variant(this.settings, this.notation));
            if (this.notation.is_limit(node.expr)) {
                const max = Math.max(0, this.settings.max_popup_fs);
                for (let i = 0; i <= max; i++) {
                    let s: string;
                    try {
                        s = `${i}: ${this.plain_of(fs(node.expr, i))}`;
                    } catch (err) {
                        s = `${i}: <${err instanceof Error ? err.message : String(err)}>`;
                    }
                    push(s, { fg: this.theme.text_secondary, bg: this.theme.bg }, 2);
                }
            } else {
                push('（非极限，FS 不展开）', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, 2);
            }
        } catch (err) {
            push(String(err), { fg: this.theme.danger, bg: this.theme.bg }, 2);
        }

        section(this.ui().equiv);
        push(`当前: ${this.equiv_label(this.active_equiv())}`, { fg: this.theme.text_secondary, bg: this.theme.bg }, 2);
        const eqs = Object.keys(this.notation.display_equiv ?? {});
        if (eqs.length > 0) push(`可用: ${eqs.map((id) => this.equiv_label(id)).join(' / ')}`, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, 2);

        const tex = this.latex_source(node);
        section(this.ui().latex);
        push(truncate(tex.replace(/\s+/g, ' '), Math.max(10, inner_w - 2)), { fg: this.theme.text_secondary, bg: this.theme.bg }, 2);
        push('[L] 预览（图形协议）', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, 2);

        if (this.settings.show_description && this.notation.description) {
            section(this.ui().description);
            const desc = Array.isArray(this.notation.description) ? this.notation.description : [this.notation.description];
            for (const d of desc) push(resolve_name(d as TextSpec, this.t) ?? '', { fg: this.theme.text_secondary, bg: this.theme.bg }, 2);
        }
        const analysis = this.store.analysis_of(node);
        section(this.ui().analysis);
        push(analysis ? analysis : '(空，按 i 编辑)', { fg: analysis ? this.theme.text : this.theme.text_muted, bg: this.theme.bg, dim: !analysis }, 2);
        section(this.ui().path);
        push(node.path ?? '', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, 2);

        for (let i = 0; i < Math.min(lines.length, inner_h); i++) {
            buf.text(inner_x, inner_y + i, lines[i].text, { ...lines[i].style, bg: this.theme.bg }, inner_w);
        }
    }

    private draw_footer(buf: CellBuffer): void {
        const y = buf.height - 1;
        buf.fill_rect(0, y, buf.width, 1, { bg: this.theme.bg_secondary, fg: this.theme.text_secondary });
        const focus = this.focus === 'tree' ? '' : `[${this.focus}] `;
        const left = ` ${focus}${this.status || (this.settings.language === 'en' ? 'ready' : '就绪')} `;
        buf.text(0, y, left, { bg: this.theme.bg_secondary, fg: this.theme.text_secondary }, buf.width - 30);
        const keys = this.settings.language === 'en'
            ? ' ↑↓ move  Enter expand  i analysis  L latex  ? help '
            : ' ↑↓ 移动  Enter 展开  i 分析  L LaTeX  ? 帮助 ';
        if (text_width(keys) < buf.width) {
            buf.text(buf.width - text_width(keys), y, keys, { bg: this.theme.bg_secondary, fg: this.theme.text_muted, dim: true });
        }
    }

    private draw_prompt(buf: CellBuffer): void {
        if (!this.prompt) return;
        const y = buf.height - 1;
        buf.fill_rect(0, y, buf.width, 1, { bg: this.theme.bg_active, fg: this.theme.text });
        const label = ` ${this.prompt.label}: `;
        buf.text(0, y, label, { bg: this.theme.bg_active, fg: this.theme.accent, bold: true });
        const x = text_width(label);
        const value = this.prompt.value.replace(/\n/g, '⏎');
        buf.text(x, y, value, { bg: this.theme.bg_active, fg: this.theme.text }, buf.width - x - 1);
        const before = Array.from(this.prompt.value)
            .slice(0, this.prompt.cursor)
            .join('')
            .replace(/\n/g, '⏎');
        const cursor = x + text_width(before);
        buf.set(Math.min(buf.width - 1, cursor), y, '█', { bg: this.theme.bg_active, fg: this.theme.accent });
    }

    private draw_modal(buf: CellBuffer, modal: ModalState): void {
        if (modal.kind === 'settings') this.draw_settings(buf, modal);
        else if (modal.kind === 'help') this.draw_help(buf, modal);
        else if (modal.kind === 'find') this.draw_find(buf, modal);
        else if (modal.kind === 'latex') this.draw_latex_modal(buf, modal);
        else if (modal.kind === 'diagram') this.draw_diagram_modal(buf, modal);
    }

    private modal_rect(buf: CellBuffer, w: number, h: number): { x: number; y: number; w: number; h: number } {
        const width = Math.min(w, buf.width - 4);
        const height = Math.min(h, buf.height - 2);
        return { x: Math.floor((buf.width - width) / 2), y: Math.floor((buf.height - height) / 2), w: width, h: height };
    }

    private draw_settings(buf: CellBuffer, modal: { kind: 'settings'; index: number }): void {
        const items = this.settings_items();
        const box = this.modal_rect(buf, 72, items.length + 6);
        buf.fill_rect(box.x, box.y, box.w, box.h, { bg: this.theme.bg, fg: this.theme.text });
        buf.box(box.x, box.y, box.w, box.h, { fg: this.theme.border, bg: this.theme.bg }, this.ui().settings);
        const inner_w = box.w - 4;
        for (let i = 0; i < items.length; i++) {
            const y = box.y + 2 + i;
            if (y >= box.y + box.h - 2) break;
            const selected = i === modal.index;
            const style: Style = selected
                ? { bg: this.theme.primary_bg, fg: this.theme.primary, bold: true }
                : { bg: this.theme.bg, fg: this.theme.text };
            buf.fill_rect(box.x + 2, y, inner_w, 1, style);
            buf.text(box.x + 2, y, ` ${items[i].label}`, style, Math.floor(inner_w * 0.45));
            const val = items[i].value();
            buf.text(box.x + 2 + Math.floor(inner_w * 0.45), y, truncate(val, Math.floor(inner_w * 0.5)), style, Math.floor(inner_w * 0.55));
        }
        const hint = this.settings.language === 'en'
            ? ' ↑↓ select  ←→ change  Enter cycle  Esc close '
            : ' ↑↓ 选择  ←→ 调整  Enter 切换  Esc 关闭 ';
        buf.text(box.x + 2, box.y + box.h - 2, truncate(hint, inner_w), { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, inner_w);
    }

    private settings_items(): SettingsItem[] {
        const lang = this.settings.language;
        const items: SettingsItem[] = [];
        items.push({
            label: lang === 'en' ? 'Theme' : '主题',
            value: () => this.theme.label,
            change: (dir) => this.cycle_theme(dir),
        });
        items.push({
            label: lang === 'en' ? 'Language' : '语言',
            value: () => this.settings.language,
            change: () => {
                this.settings.language = this.settings.language === 'zh' ? 'en' : 'zh';
                this.t = create_t(this.settings.language);
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'Notation names' : '记号名',
            value: () => this.settings.notation_name_mode,
            change: () => this.cycle_name_mode(),
        });
        items.push({
            label: lang === 'en' ? 'Navigation' : '导航',
            value: () => this.settings.nav_mode,
            change: () => {
                this.settings.nav_mode = this.settings.nav_mode === 'grouped' ? 'flat' : 'grouped';
                this.nav_level = 0;
                this.nav_index = 0;
                this.nav_path = [];
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'Tier' : '展开层数 tier',
            value: () => String(this.settings.tier),
            change: (dir) => {
                this.settings.tier = Math.max(0, Math.min(5, this.settings.tier + dir));
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'FS preview max' : '基本列预览上限',
            value: () => String(this.settings.max_popup_fs),
            change: (dir) => {
                this.settings.max_popup_fs = Math.max(0, Math.min(10, this.settings.max_popup_fs + dir));
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'LaTeX protocol' : 'LaTeX 协议',
            value: () => this.settings.latex_protocol === 'auto'
                ? `auto (${protocol_label(this.protocol_info.protocol)})`
                : this.settings.latex_protocol,
            change: (dir) => {
                const choices: TuiSettings['latex_protocol'][] = ['auto', 'kitty', 'iterm', 'sixel', 'none'];
                let idx = choices.indexOf(this.settings.latex_protocol);
                idx = (idx + dir + choices.length) % choices.length;
                this.settings.latex_protocol = choices[idx];
                this.protocol_info = detect_protocol(this.settings.latex_protocol);
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'Color mode' : '颜色模式',
            value: () => this.settings.color_mode,
            change: (dir) => {
                const choices: TuiSettings['color_mode'][] = ['auto', 'truecolor', '256', '16'];
                let idx = choices.indexOf(this.settings.color_mode);
                idx = (idx + dir + choices.length) % choices.length;
                this.settings.color_mode = choices[idx];
                this.color_mode = this.settings.color_mode === 'auto' ? detect_color_mode() : this.settings.color_mode;
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'Show description' : '显示说明',
            value: () => (this.settings.show_description ? 'on' : 'off'),
            change: () => {
                this.settings.show_description = !this.settings.show_description;
                this.save_settings();
            },
        });
        items.push({
            label: lang === 'en' ? 'Reload notation' : '重置当前记号树',
            value: () => this.notation.id,
            change: () => {
                this.store = new TreeStore(this.notation, this.settings, { analysis: {}, folds: {} }, () => this.save_state());
                this.selected = 0;
                this.scroll = 0;
                this.status = '已重置当前树（磁盘分析/折叠保留）';
            },
        });
        items.push({
            label: lang === 'en' ? 'Close' : '关闭',
            value: () => 'Esc',
            change: () => {
                this.modal = null;
                this.save_settings();
            },
        });
        return items;
    }

    private draw_help(buf: CellBuffer, modal: { kind: 'help'; scroll: number }): void {
        const lines = this.help_lines();
        const box = this.modal_rect(buf, 84, Math.min(lines.length + 4, buf.height - 4));
        buf.fill_rect(box.x, box.y, box.w, box.h, { bg: this.theme.bg, fg: this.theme.text });
        buf.box(box.x, box.y, box.w, box.h, { fg: this.theme.border, bg: this.theme.bg }, this.ui().help);
        const inner_h = box.h - 3;
        for (let i = 0; i < inner_h; i++) {
            const line = lines[modal.scroll + i];
            if (!line) break;
            buf.text(box.x + 2, box.y + 1 + i, truncate(line, box.w - 4), { bg: this.theme.bg, fg: this.theme.text }, box.w - 4);
        }
        buf.text(box.x + 2, box.y + box.h - 2, ' ↑↓ 滚动  Esc 关闭 ', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, box.w - 4);
    }

    private help_lines(): string[] {
        const zh = this.settings.language !== 'en';
        const rows = zh
            ? [
                  '全局',
                  '  q / Ctrl+C       退出',
                  '  ?                本帮助',
                  '  s                设置',
                  '  t                切换主题',
                  '  L                LaTeX 图形预览',
                  '  d                图表预览（图形协议）',
                  '  Tab              切换 导航/树/检查器',
                  '导航',
                  '  ↑↓               切换层级',
                  '  ←→               选择条目',
                  '  Enter            进入分类 / 选择记号',
                  '树',
                  '  ↑↓ / j k         移动',
                  '  PgUp/PgDn        翻页',
                  '  Enter            展开（tier = 设置值）',
                  '  Shift+Enter      展开 tier 1',
                  '  Space / Ctrl+H   折叠/展开当前节点',
                  '  ← / →            折叠 / 展开',
                  '  i                编辑分析',
                  '  e                切换等价表示',
                  '  v                切换基本列变体',
                  '  /                跳转记号',
                  '  :                命令（:theme dark / :notation bm4 / :protocol kitty）',
                  '  g / G            顶部 / 底部',
              ]
            : [
                  'Global',
                  '  q / Ctrl+C       quit',
                  '  ?                help',
                  '  s                settings',
                  '  t                cycle theme',
                  '  L                LaTeX graphics preview',
                  '  d                diagram preview (graphics protocol)',
                  '  Tab              focus nav/tree/inspector',
                  'Navigation',
                  '  ↑↓               change level',
                  '  ←→               select item',
                  '  Enter            enter category / choose notation',
                  'Tree',
                  '  ↑↓ / j k         move',
                  '  PgUp/PgDn        page',
                  '  Enter            expand (tier setting)',
                  '  Shift+Enter      expand tier 1',
                  '  Space / Ctrl+H   fold/unfold',
                  '  ← / →            fold / expand',
                  '  i                edit analysis',
                  '  e                cycle equivalent notation',
                  '  v                cycle FS variant',
                  '  /                jump to notation',
                  '  :                command',
                  '  g / G            top / bottom',
              ];
        return rows;
    }

    private draw_find(buf: CellBuffer, modal: { kind: 'find'; query: string; cursor: number; results: Array<{ id: string; label: string }>; index: number }): void {
        const box = this.modal_rect(buf, 76, Math.min(24, buf.height - 4));
        buf.fill_rect(box.x, box.y, box.w, box.h, { bg: this.theme.bg, fg: this.theme.text });
        buf.box(box.x, box.y, box.w, box.h, { fg: this.theme.border, bg: this.theme.bg }, '跳转到记号');
        buf.text(box.x + 2, box.y + 1, '> ' + modal.query, { bg: this.theme.bg, fg: this.theme.text, bold: true }, box.w - 4);
        for (let i = 0; i < Math.min(modal.results.length, box.h - 4); i++) {
            const r = modal.results[i];
            const selected = i === modal.index;
            const style: Style = selected ? { bg: this.theme.accent_bg, fg: this.theme.accent } : { bg: this.theme.bg, fg: this.theme.text_secondary };
            buf.fill_rect(box.x + 2, box.y + 3 + i, box.w - 4, 1, style);
            buf.text(box.x + 2, box.y + 3 + i, truncate(`${r.id}  ${r.label}`, box.w - 4), style, box.w - 4);
        }
        buf.text(box.x + 2, box.y + box.h - 2, ' ↑↓ 选择  Enter 跳转  Esc 取消 ', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, box.w - 4);
    }

    private draw_latex_modal(buf: CellBuffer, modal: { kind: 'latex'; tex: string; status: 'loading' | 'ready' | 'error'; png?: Buffer; message?: string }): void {
        buf.fill_rect(0, 0, buf.width, buf.height, { bg: this.theme.bg, fg: this.theme.text });
        buf.box(0, 0, buf.width, buf.height, { fg: this.theme.border, bg: this.theme.bg }, `LaTeX · ${protocol_label(this.protocol_info.protocol)}`);
        const title = ` ${this.notation.id} · ${this.plain_of(this.current_node()?.expr) || '∅'} `;
        buf.text(2, 1, truncate(title, buf.width - 4), { fg: this.theme.accent, bg: this.theme.bg, bold: true }, buf.width - 4);
        if (modal.status === 'loading') {
            buf.text(3, 3, this.ui().loading, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 6);
        } else if (modal.status === 'error') {
            buf.text(3, 3, truncate(modal.message ?? '渲染失败', buf.width - 6), { fg: this.theme.danger, bg: this.theme.bg }, buf.width - 6);
            const source = wrap(modal.tex, Math.max(10, buf.width - 6));
            for (let i = 0; i < source.length && i + 5 < buf.height - 2; i++) {
                buf.text(3, 5 + i, truncate(source[i], buf.width - 6), { fg: this.theme.text_secondary, bg: this.theme.bg }, buf.width - 6);
            }
        } else if (this.protocol_info.protocol === 'none') {
            const source = wrap(modal.tex, Math.max(10, buf.width - 6));
            for (let i = 0; i < source.length && i + 4 < buf.height - 2; i++) {
                buf.text(3, 4 + i, truncate(source[i], buf.width - 6), { fg: this.theme.text_secondary, bg: this.theme.bg }, buf.width - 6);
            }
            buf.text(3, buf.height - 2, truncate(this.ui().no_protocol, buf.width - 6), { fg: this.theme.danger, bg: this.theme.bg, dim: true }, buf.width - 6);
        } else {
            buf.text(3, 2, ` PNG ${modal.png?.length ?? 0} bytes · ${this.protocol_info.reason} `, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 6);
        }
        buf.text(2, buf.height - 2, ' Esc / q 关闭 ', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 4);
    }

    private draw_diagram_modal(buf: CellBuffer, modal: { kind: 'diagram'; status: 'loading' | 'ready' | 'error'; png?: Buffer; message?: string }): void {
        buf.fill_rect(0, 0, buf.width, buf.height, { bg: this.theme.bg, fg: this.theme.text });
        const zh = this.settings.language !== 'en';
        buf.box(0, 0, buf.width, buf.height, { fg: this.theme.border, bg: this.theme.bg }, `图表 · ${protocol_label(this.protocol_info.protocol)}`);
        const node = this.current_node();
        const title = ` ${this.notation.id} · ${node ? this.plain_of(node.expr) : '∅'} `;
        buf.text(2, 1, truncate(title, buf.width - 4), { fg: this.theme.accent, bg: this.theme.bg, bold: true }, buf.width - 4);
        if (modal.status === 'loading') {
            buf.text(3, 3, this.ui().loading, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 6);
        } else if (modal.status === 'error') {
            buf.text(3, 3, truncate(modal.message ?? '渲染失败', buf.width - 6), { fg: this.theme.danger, bg: this.theme.bg }, buf.width - 6);
        } else if (this.protocol_info.protocol === 'none') {
            const msg = zh
                ? '当前终端未探测到图形协议；图表需要 Kitty / iTerm2 / Sixel。'
                : 'No graphics protocol detected; diagram needs Kitty / iTerm2 / Sixel.';
            buf.text(3, 3, truncate(msg, buf.width - 6), { fg: this.theme.danger, bg: this.theme.bg, dim: true }, buf.width - 6);
            buf.text(3, 5, zh ? '按 Esc 关闭；可用 --protocol 强制。' : 'Esc to close; pass --protocol to force.', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 6);
        } else {
            const dim = modal.png ? png_dimensions(modal.png) : { width: 0, height: 0 };
            buf.text(3, 2, ` PNG ${dim.width}×${dim.height} · ${modal.png?.length ?? 0} bytes · ${this.protocol_info.reason} `, { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 6);
        }
        buf.text(2, buf.height - 2, zh ? ' d / Esc / q 关闭 ' : ' d / Esc / q close ', { fg: this.theme.text_muted, bg: this.theme.bg, dim: true }, buf.width - 4);
    }

    private latex_source(node = this.current_node()): string {
        if (!node) return '';
        const spec = resolve_display(this.display_spec());
        try {
            const tex = spec.latex(node.expr);
            return tex.trim() === '' ? '\\varnothing' : tex;
        } catch (err) {
            return `<LaTeX 生成失败: ${err instanceof Error ? err.message : String(err)}>`;
        }
    }

    // ===== input =====

    setup_input(): void {
        if (!process.stdin.isTTY) throw new Error('stdin 不是 TTY；请用 --snapshot 输出静态帧。');
        readline.emitKeypressEvents(process.stdin);
        process.stdin.setRawMode(true);
        process.stdin.resume();
        process.stdin.on('keypress', this.on_keypress);
        process.stdout.on('resize', this.on_resize);
    }

    private on_resize = (): void => {
        this.render();
    };

    private on_keypress = (str: string, key: readline.Key): void => {
        try {
            this.handle_key(str, key);
            if (this.running) this.render();
        } catch (err) {
            this.status = `错误: ${err instanceof Error ? err.message : String(err)}`;
            if (this.running) this.render();
        }
    };

    private handle_key(str: string, key: readline.Key): void {
        if (key?.ctrl && key.name === 'c') {
            this.quit();
            return;
        }
        if (this.modal?.kind === 'latex' || this.modal?.kind === 'diagram') {
            this.close_graphic();
            return;
        }
        if (this.prompt) {
            this.handle_prompt_key(str, key);
            return;
        }
        if (this.modal) {
            this.handle_modal_key(str, key);
            return;
        }
        if (key.name === 'tab') {
            this.focus = this.focus === 'nav' ? 'tree' : this.focus === 'tree' ? 'inspector' : 'nav';
            if (this.focus === 'nav') {
                this.nav_level = Math.min(this.nav_level, Math.max(0, this.nav_rows().length - 1));
            }
            return;
        }
        if (key.name === 'escape') {
            this.focus = 'tree';
            return;
        }
        if (key.name === '?' || str === '?') {
            this.modal = { kind: 'help', scroll: 0 };
            return;
        }
        if (key.name === 'q') {
            this.quit();
            return;
        }
        if (key.name === 's') {
            this.modal = { kind: 'settings', index: 0 };
            return;
        }
        if (key.name === 't') {
            this.cycle_theme();
            return;
        }
        if (key.name === 'L' || (key.shift && key.name === 'l')) {
            this.open_latex();
            return;
        }
        if (!key.ctrl && !key.meta && key.name === 'd') {
            this.open_diagram();
            return;
        }
        if (key.name === 'n') {
            this.focus = 'nav';
            return;
        }
        if (this.focus === 'nav') {
            this.handle_nav_key(str, key);
            return;
        }
        if (this.focus === 'inspector') {
            if (key.name === 'i') this.open_analysis_prompt();
            return;
        }
        this.handle_tree_key(str, key);
    }

    private handle_nav_key(str: string, key: readline.Key): void {
        const rows = this.nav_rows();
        if (rows.length === 0) return;
        if (key.name === 'up') {
            this.nav_level = Math.max(0, this.nav_level - 1);
            this.nav_index = 0;
        } else if (key.name === 'down') {
            this.nav_level = Math.min(rows.length - 1, this.nav_level + 1);
            this.nav_index = 0;
        } else if (key.name === 'left') {
            this.nav_index = Math.max(0, this.nav_index - 1);
        } else if (key.name === 'right') {
            const items = rows[this.nav_level]?.items ?? [];
            this.nav_index = Math.min(Math.max(0, items.length - 1), this.nav_index + 1);
        } else if (key.name === 'return') {
            const row = rows[this.nav_level];
            const item = row?.items[this.nav_index];
            if (!item) return;
            if (item.kind === 'category') {
                this.nav_path = [...this.nav_path.slice(0, this.nav_level), item.id];
                this.nav_level = Math.min(this.nav_level + 1, 2);
                this.nav_index = 0;
            } else {
                this.select_notation(item.id);
                this.focus = 'tree';
            }
        } else if (str === '/') {
            this.open_find_prompt();
        }
    }

    private handle_tree_key(str: string, key: readline.Key): void {
        const rows = this.visible();
        if (key.name === 'up' || key.name === 'k') this.move_selection(-1);
        else if (key.name === 'down' || key.name === 'j') this.move_selection(1);
        else if (key.name === 'pageup') this.move_selection(-10);
        else if (key.name === 'pagedown') this.move_selection(10);
        else if (key.name === 'home' || key.name === 'g') this.selected = 0;
        else if (key.name === 'end' || key.name === 'G') this.selected = Math.max(0, rows.length - 1);
        else if (key.name === 'return') this.expand_current(key.shift ? 1 : this.settings.tier);
        else if (key.name === 'space') {
            const node = this.current_node();
            if (node) {
                this.store.toggle_folded(node);
                this.rebuild_selection();
            }
        } else if (key.name === 'right') this.expand_current(this.settings.tier);
        else if (key.name === 'left') {
            const node = this.current_node();
            if (node && node.children.length > 0) {
                this.store.set_folded(node, true);
                this.rebuild_selection();
            }
        } else if (key.name === 'i') this.open_analysis_prompt();
        else if (key.name === 'e') this.cycle_equiv();
        else if (key.name === 'v') this.cycle_variant();
        else if (key.name === 'm') this.cycle_name_mode();
        else if (str === '/') this.open_find_prompt();
        else if (str === ':') this.open_command_prompt();
        else if (key.ctrl && key.name === 'h') {
            const node = this.current_node();
            if (node) {
                this.store.set_folded(node, !this.store.is_folded(node));
                this.rebuild_selection();
            }
        } else if (key.ctrl && key.name === 'e') this.expand_current(1);
        else if (key.ctrl && key.name === 'r') {
            this.selected = 0;
            this.scroll = 0;
        }
    }

    private open_analysis_prompt(): void {
        const node = this.current_node();
        if (!node) return;
        const value = this.store.analysis_of(node);
        this.prompt = {
            kind: 'analysis',
            label: `分析 ${this.plain_of(node.expr)}`,
            value,
            cursor: Array.from(value).length,
            target: node.path,
        };
    }

    private open_find_prompt(): void {
        this.prompt = { kind: 'find', label: '跳转记号', value: '', cursor: 0 };
    }

    private open_command_prompt(): void {
        this.prompt = { kind: 'command', label: '命令', value: '', cursor: 0 };
    }

    private handle_prompt_key(str: string, key: readline.Key): void {
        if (!this.prompt) return;
        const p = this.prompt;
        const chars = Array.from(p.value);
        if (key.name === 'escape') {
            this.prompt = null;
            return;
        }
        if (key.name === 'return' && key.shift && p.kind === 'analysis') {
            // 分析文本允许多行；Enter 提交，Shift+Enter 插入换行。
            chars.splice(p.cursor, 0, '\n');
            p.cursor++;
            p.value = chars.join('');
            return;
        }
        if (key.name === 'return') {
            this.submit_prompt(p);
            return;
        }
        if (key.name === 'backspace') {
            if (p.cursor > 0) {
                chars.splice(p.cursor - 1, 1);
                p.cursor--;
                p.value = chars.join('');
            }
            return;
        }
        if (key.name === 'delete') {
            if (p.cursor < chars.length) {
                chars.splice(p.cursor, 1);
                p.value = chars.join('');
            }
            return;
        }
        if (key.name === 'left') {
            p.cursor = Math.max(0, p.cursor - 1);
            return;
        }
        if (key.name === 'right') {
            p.cursor = Math.min(chars.length, p.cursor + 1);
            return;
        }
        if (key.name === 'home') {
            p.cursor = 0;
            return;
        }
        if (key.name === 'end') {
            p.cursor = chars.length;
            return;
        }
        if (key.ctrl && key.name === 'u') {
            p.value = '';
            p.cursor = 0;
            return;
        }
        if (str && !key.ctrl && !key.meta) {
            const insert = Array.from(str).filter((c) => c >= ' ' && c !== '\x7f');
            if (insert.length) {
                chars.splice(p.cursor, 0, ...insert);
                p.cursor += insert.length;
                p.value = chars.join('');
            }
        }
    }

    private submit_prompt(p: PromptState): void {
        this.prompt = null;
        if (p.kind === 'analysis') {
            const node = p.target ? this.store.find(p.target) : this.current_node();
            if (node) {
                this.store.set_analysis(node, p.value);
                this.status = this.ui().save;
            }
            return;
        }
        if (p.kind === 'find') {
            const q = p.value.trim().toLowerCase();
            if (!q) return;
            const matches = list_notations().filter((n) => {
                const label = this.item_label('notation', n.id).toLowerCase();
                return n.id.toLowerCase().includes(q) || label.includes(q);
            });
            if (matches.length === 1) {
                this.select_notation(matches[0].id);
                this.status = `跳转: ${matches[0].id}`;
            } else if (matches.length > 1) {
                this.status = `匹配 ${matches.length} 个，请用更精确的 id`;
            } else {
                this.status = `未找到: ${p.value}`;
            }
            return;
        }
        if (p.kind === 'command') {
            this.run_command(p.value);
        }
    }

    private run_command(cmd: string): void {
        const [name, ...rest] = cmd.trim().split(/\s+/);
        const arg = rest.join(' ');
        if (name === 'q' || name === 'quit') this.quit();
        else if (name === 'theme') {
            if (THEME_IDS.includes(arg)) {
                this.settings.color_scheme = arg;
                this.theme = get_theme(arg);
                this.save_settings();
                this.status = `主题: ${this.theme.label}`;
            } else this.status = `主题可选: ${THEME_IDS.join(', ')}`;
        } else if (name === 'notation' || name === 'n') {
            if (get_notation(arg)) {
                this.select_notation(arg);
                this.status = `记号: ${arg}`;
            } else this.status = `未找到记号: ${arg}`;
        } else if (name === 'protocol') {
            const choices = ['auto', 'kitty', 'iterm', 'sixel', 'none'];
            if (choices.includes(arg)) {
                this.settings.latex_protocol = arg as TuiSettings['latex_protocol'];
                this.protocol_info = detect_protocol(this.settings.latex_protocol);
                this.save_settings();
                this.status = `LaTeX 协议: ${arg}`;
            } else this.status = `协议可选: ${choices.join(', ')}`;
        } else if (name === 'tier') {
            const n = Number(arg);
            if (Number.isFinite(n)) {
                this.settings.tier = Math.max(0, Math.min(5, Math.floor(n)));
                this.save_settings();
                this.status = `tier: ${this.settings.tier}`;
            }
        } else if (name === 'latex') {
            this.open_latex();
        } else if (name === 'export' || name === 'export-state') {
            try {
                const target = arg || default_state_file(this.notation.id);
                const saved = export_state_file(target, this.notation.id, this.store.snapshot_state());
                this.status = `已导出: ${saved}`;
            } catch (err) {
                this.status = `导出失败: ${err instanceof Error ? err.message : String(err)}`;
            }
        } else if (name === 'import' || name === 'import-state') {
            if (!arg) {
                this.status = '用法: :import <file>';
            } else {
                try {
                    const data = import_state_file(arg);
                    if (data.notation_id !== this.notation.id) {
                        this.status = `状态属于 ${data.notation_id}，请先 :notation ${data.notation_id}`;
                    } else {
                        this.save_state();
                        this.store = new TreeStore(this.notation, this.settings, data.state, () => this.save_state());
                        this.selected = 0;
                        this.scroll = 0;
                        this.save_state();
                        this.status = `已导入: ${data.notation_id} · ${data.saved_at || '无时间戳'}`;
                    }
                } catch (err) {
                    this.status = `导入失败: ${err instanceof Error ? err.message : String(err)}`;
                }
            }
        } else {
            this.status = `未知命令: ${name}`;
        }
    }

    private handle_modal_key(str: string, key: readline.Key): void {
        if (this.modal?.kind === 'settings') {
            const items = this.settings_items();
            const m = this.modal;
            if (key.name === 'escape') {
                this.modal = null;
                this.save_settings();
            } else if (key.name === 'up') m.index = Math.max(0, m.index - 1);
            else if (key.name === 'down') m.index = Math.min(items.length - 1, m.index + 1);
            else if (key.name === 'return') items[m.index]?.change(1);
            else if (key.name === 'left') items[m.index]?.change(-1);
            else if (key.name === 'right') items[m.index]?.change(1);
            return;
        }
        if (this.modal?.kind === 'help') {
            if (key.name === 'escape') this.modal = null;
            else if (key.name === 'up') this.modal.scroll = Math.max(0, this.modal.scroll - 1);
            else if (key.name === 'down') this.modal.scroll = Math.min(this.help_lines().length - 1, this.modal.scroll + 1);
            return;
        }
    }

    // ===== LaTeX =====

    private async open_latex(): Promise<void> {
        const node = this.current_node();
        if (!node) return;
        const request = ++this.latex_request;
        const tex = this.latex_source(node);
        this.modal = { kind: 'latex', tex, status: 'loading' };
        this.render();
        try {
            const res = render_latex_png(tex, { color: latex_color(this.theme), width: 1400 });
            if (request !== this.latex_request) return;
            this.modal = { kind: 'latex', tex, status: 'ready', png: res.png };
            this.render();
            this.place_image(res.png);
        } catch (err) {
            if (request !== this.latex_request) return;
            this.modal = { kind: 'latex', tex, status: 'error', message: err instanceof Error ? err.message : String(err) };
            this.render();
        }
    }

    private async open_diagram(): Promise<void> {
        const node = this.current_node();
        if (!node) return;
        const control = this.notation.draw_diagram;
        if (!control) {
            this.status = this.settings.language === 'en' ? 'This notation has no diagram.' : '该记号没有图表。';
            return;
        }
        const request = ++this.diagram_request;
        this.modal = { kind: 'diagram', status: 'loading' };
        this.render();
        try {
            const diagram = control.draw_diagram(node.expr, control.default_data);
            if (request !== this.diagram_request) return;
            if (!diagram) {
                this.modal = null;
                this.status = this.settings.language === 'en' ? 'This node has no diagram.' : '该节点没有图表。';
                this.render();
                return;
            }
            const res = render_diagram_png(diagram, { theme: this.theme, width: 1400 });
            if (request !== this.diagram_request) return;
            this.modal = { kind: 'diagram', status: 'ready', png: res.png };
            this.render();
            this.place_image(res.png);
        } catch (err) {
            if (request !== this.diagram_request) return;
            this.modal = { kind: 'diagram', status: 'error', message: err instanceof Error ? err.message : String(err) };
            this.render();
        }
    }

    private place_image(png: Buffer): void {
        if (this.snapshot) return;
        const protocol = this.protocol_info.protocol;
        if (protocol === 'none') return;
        const { width, height } = this.size();
        const max_cols = Math.max(1, width - 6);
        const max_rows = Math.max(1, height - 5);
        // 终端单元格近似 8×16；先按宽度算行数，超出可用高度时再收窄，
        // 保证 Kitty/iTerm2 的 c/r 不会把图纵向拉伸。
        const dim = png_dimensions(png);
        const aspect = dim.width / Math.max(1, dim.height);
        let cols = max_cols;
        let rows = Math.max(1, Math.round((cols * 8) / 16 / Math.max(0.05, aspect)));
        if (rows > max_rows) {
            rows = max_rows;
            cols = Math.max(1, Math.min(max_cols, Math.round((rows * aspect * 16) / 8)));
        }
        const seq = protocol_sequence(protocol, png, cols, rows);
        if (!seq) return;
        const row = 3;
        const col = Math.max(1, Math.floor((width - cols) / 2) + 1);
        process.stdout.write(`\x1b[${row};${col}H` + seq);
        this.images_visible = true;
    }

    private close_graphic(): void {
        this.latex_request++;
        this.diagram_request++;
        this.modal = null;
        this.clear_images();
        this.render();
    }

    // ===== lifecycle =====

    run(): Promise<number> {
        this.setup_input();
        this.running = true;
        process.stdout.write('\x1b[?1049h\x1b[?25l');
        this.render();
        return new Promise((resolve) => {
            this.resolve_exit = resolve;
        });
    }

    private quit(): void {
        if (!this.running) return;
        this.running = false;
        this.latex_request++;
        this.diagram_request++;
        this.clear_images();
        process.stdout.write('\x1b[?25h\x1b[?1049l');
        try {
            process.stdin.setRawMode(false);
        } catch {
            // ignore
        }
        process.stdin.pause();
        process.stdin.off('keypress', this.on_keypress);
        process.stdout.off('resize', this.on_resize);
        const resolve = this.resolve_exit;
        this.resolve_exit = null;
        resolve?.(0);
    }

    get info(): { settings_path: string; analysis_dir: string } {
        return { settings_path: SETTINGS_PATH, analysis_dir: ANALYSIS_DIR };
    }
}
