import { bg_sgr, ColorMode, fg_sgr, type Rgb } from './color.ts';
import { width } from '../text/width.ts';

export interface Style {
    fg?: Rgb;
    bg?: Rgb;
    bold?: boolean;
    dim?: boolean;
    inverse?: boolean;
    underline?: boolean;
}

export interface Cell {
    ch: string;
    style: Style;
    /** 该格是宽字符的右半部分，渲染时跳过。 */
    cont?: boolean;
    /** 该格是宽字符的左半部分。 */
    wide?: boolean;
}

function same_style(a: Style, b: Style): boolean {
    return (
        a.fg === b.fg &&
        a.bg === b.bg &&
        !!a.bold === !!b.bold &&
        !!a.dim === !!b.dim &&
        !!a.inverse === !!b.inverse &&
        !!a.underline === !!b.underline
    );
}

export class CellBuffer {
    readonly cells: Cell[][];
    constructor(
        readonly width: number,
        readonly height: number,
        readonly mode: ColorMode = 'truecolor',
    ) {
        this.cells = Array.from({ length: height }, () =>
            Array.from({ length: width }, () => ({ ch: ' ', style: {} })),
        );
    }

    clear(style: Style = {}): void {
        for (const row of this.cells) {
            for (const cell of row) {
                cell.ch = ' ';
                cell.style = style;
                cell.cont = false;
                cell.wide = false;
            }
        }
    }

    private clear_wide_at(x: number, y: number): void {
        const row = this.cells[y];
        if (!row || x < 0 || x >= this.width) return;
        const c = row[x];
        if (c.cont && x > 0) {
            row[x - 1].ch = ' ';
            row[x - 1].wide = false;
            row[x - 1].cont = false;
        }
        if (c.wide && x + 1 < this.width) {
            row[x + 1].ch = ' ';
            row[x + 1].wide = false;
            row[x + 1].cont = false;
        }
    }

    set(x: number, y: number, ch: string, style: Style = {}): number {
        if (y < 0 || y >= this.height || x < 0 || x >= this.width) return 0;
        const w = Math.max(1, width(ch));
        const row = this.cells[y];
        this.clear_wide_at(x, y);
        if (w === 1) {
            row[x] = { ch, style, wide: false, cont: false };
            return 1;
        }
        // 宽字符：左格写字符，右格标记 cont；若右格越界则退化为空格。
        if (x + 1 >= this.width) {
            row[x] = { ch: ' ', style, wide: false, cont: false };
            return 1;
        }
        row[x] = { ch, style, wide: true, cont: false };
        row[x + 1] = { ch: ' ', style, wide: false, cont: true };
        return 2;
    }

    /** 写一段文本，返回结束列（不包含）。 */
    text(x: number, y: number, s: string, style: Style = {}, max_width = Infinity): number {
        let cx = x;
        const limit = Math.min(this.width, x + Math.max(0, max_width));
        for (const ch of Array.from(s)) {
            if (ch === '\n') break;
            const w = Math.max(1, width(ch));
            if (cx + w > limit) break;
            cx += this.set(cx, y, ch, style);
        }
        return cx;
    }

    fill_rect(x: number, y: number, w: number, h: number, style: Style = {}): void {
        for (let yy = y; yy < y + h; yy++) {
            if (yy < 0 || yy >= this.height) continue;
            for (let xx = x; xx < x + w; xx++) {
                if (xx < 0 || xx >= this.width) continue;
                this.set(xx, yy, ' ', style);
            }
        }
    }

    box(x: number, y: number, w: number, h: number, style: Style = {}, title?: string): void {
        if (w < 2 || h < 2) return;
        const right = x + w - 1;
        const bottom = y + h - 1;
        this.set(x, y, '┌', style);
        this.set(right, y, '┐', style);
        this.set(x, bottom, '└', style);
        this.set(right, bottom, '┘', style);
        for (let xx = x + 1; xx < right; xx++) {
            this.set(xx, y, '─', style);
            this.set(xx, bottom, '─', style);
        }
        for (let yy = y + 1; yy < bottom; yy++) {
            this.set(x, yy, '│', style);
            this.set(right, yy, '│', style);
        }
        if (title) {
            this.text(x + 2, y, ' ' + title + ' ', style, w - 4);
        }
    }

    /** 渲染为 ANSI 字符串（行间 CRLF）。 */
    to_ansi(): string {
        const out: string[] = [];
        for (let y = 0; y < this.height; y++) {
            let line = '';
            let current: Style = {};
            let has_style = false;
            const reset = () => {
                if (has_style) {
                    line += '\x1b[0m';
                    has_style = false;
                }
                current = {};
            };
            for (let x = 0; x < this.width; x++) {
                const cell = this.cells[y][x];
                if (cell.cont) continue;
                if (!same_style(current, cell.style)) {
                    reset();
                    const bits: string[] = [];
                    const fg = fg_sgr(cell.style.fg, this.mode);
                    const bg = bg_sgr(cell.style.bg, this.mode);
                    if (fg) bits.push(fg);
                    if (bg) bits.push(bg);
                    if (cell.style.bold) bits.push('1');
                    if (cell.style.dim) bits.push('2');
                    if (cell.style.inverse) bits.push('7');
                    if (cell.style.underline) bits.push('4');
                    if (bits.length) {
                        line += `\x1b[${bits.join(';')}m`;
                        has_style = true;
                    }
                    current = cell.style;
                }
                line += cell.ch;
            }
            reset();
            out.push(line);
        }
        return out.join('\r\n');
    }
}
