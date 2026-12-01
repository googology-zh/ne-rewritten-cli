import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTINGS, type Settings } from '@/core/settings.ts';

const CONFIG_DIR =
    process.env.NE_TUI_CONFIG_DIR ?? path.join(os.homedir(), '.config', 'ne-tui');
const DATA_DIR =
    process.env.NE_TUI_DATA_DIR ?? path.join(os.homedir(), '.local', 'share', 'ne-tui');
const CACHE_DIR =
    process.env.NE_TUI_CACHE_DIR ?? path.join(os.homedir(), '.cache', 'ne-tui');

export const SETTINGS_PATH = path.join(CONFIG_DIR, 'settings.json');
export const ANALYSIS_DIR = DATA_DIR;
export const LATEX_CACHE_DIR = path.join(CACHE_DIR, 'latex');
export const DIAGRAM_CACHE_DIR = path.join(CACHE_DIR, 'diagram');

export interface TuiSettings extends Settings {
    /** 终端专用: LaTeX 图形协议。auto 时按环境探测。 */
    latex_protocol: 'auto' | 'kitty' | 'iterm' | 'sixel' | 'none';
    /** 终端专用: 是否用真彩色。 */
    color_mode: 'auto' | 'truecolor' | '256' | '16';
}

export const DEFAULT_TUI_SETTINGS: TuiSettings = {
    ...DEFAULT_SETTINGS,
    // TUI 不渲染 HTML，强制纯文本；持久化时也写 plain，避免与 Web 互相干扰。
    display_mode: 'plain',
    show_input: true,
    latex_protocol: 'auto',
    color_mode: 'auto',
};

function ensure_dir(dir: string): void {
    fs.mkdirSync(dir, { recursive: true });
}

function atomic_write(file: string, text: string): void {
    ensure_dir(path.dirname(file));
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
}

/** 读取 TUI 设置；不存在时用默认值。 */
export function load_settings(): TuiSettings {
    let parsed: Partial<TuiSettings> = {};
    try {
        if (fs.existsSync(SETTINGS_PATH)) {
            const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
            const obj = JSON.parse(raw);
            if (obj && typeof obj === 'object') parsed = obj;
        }
    } catch (err) {
        console.warn(`[ne-tui] 读取设置失败，使用默认值: ${String(err)}`);
    }
    const merged: TuiSettings = { ...DEFAULT_TUI_SETTINGS, ...parsed };
    merged.display_mode = 'plain';
    return merged;
}

export function save_settings(settings: TuiSettings): void {
    try {
        atomic_write(SETTINGS_PATH, JSON.stringify(settings, null, 2) + '\n');
    } catch (err) {
        console.warn(`[ne-tui] 保存设置失败: ${String(err)}`);
    }
}

/** Web 版 localStorage 的 ne-settings JSON 可直接迁移；只取重合字段。 */
export function migrate_web_settings(json_text: string): { settings: TuiSettings; warnings: string[] } {
    const warnings: string[] = [];
    let parsed: any;
    try {
        parsed = JSON.parse(json_text);
    } catch {
        throw new Error('不是合法的 JSON');
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('不是对象');
    const settings: TuiSettings = { ...DEFAULT_TUI_SETTINGS };
    const keys = Object.keys(DEFAULT_SETTINGS) as Array<keyof Settings>;
    for (const key of keys) {
        if (key in parsed) (settings as any)[key] = parsed[key];
    }
    settings.display_mode = 'plain';
    if (parsed.display_html_mode !== undefined && parsed.display_mode === undefined) {
        warnings.push('检测到旧版 display_html_mode，已忽略（TUI 固定纯文本）。');
    }
    return { settings, warnings };
}

export interface NotationState {
    analysis: Record<string, string[]>;
    folds: Record<string, boolean>;
}

function state_path(notation_id: string): string {
    const safe = notation_id.replace(/[^A-Za-z0-9_.-]/g, '_');
    return path.join(ANALYSIS_DIR, `${safe}.json`);
}

export function load_notation_state(notation_id: string): NotationState {
    try {
        const file = state_path(notation_id);
        if (!fs.existsSync(file)) return { analysis: {}, folds: {} };
        const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
        return {
            analysis: obj?.analysis && typeof obj.analysis === 'object' ? obj.analysis : {},
            folds: obj?.folds && typeof obj.folds === 'object' ? obj.folds : {},
        };
    } catch (err) {
        console.warn(`[ne-tui] 读取 ${notation_id} 状态失败: ${String(err)}`);
        return { analysis: {}, folds: {} };
    }
}

export function save_notation_state(notation_id: string, state: NotationState): void {
    try {
        atomic_write(state_path(notation_id), JSON.stringify(state, null, 2) + '\n');
    } catch (err) {
        console.warn(`[ne-tui] 保存 ${notation_id} 状态失败: ${String(err)}`);
    }
}

export function ensure_cache_dir(): string {
    ensure_dir(LATEX_CACHE_DIR);
    return LATEX_CACHE_DIR;
}
