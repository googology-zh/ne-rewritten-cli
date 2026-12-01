import stringWidth from 'string-width';

/** 终端显示宽度（CJK=2，组合符号=0）。 */
export function width(s: string): number {
    return stringWidth(s);
}

/** 按显示宽度截断，超出时加省略号。 */
export function truncate(s: string, max: number, ellipsis = '…'): string {
    if (max <= 0) return '';
    if (width(s) <= max) return s;
    const ell = width(ellipsis) <= max ? ellipsis : '';
    const limit = max - width(ell);
    let out = '';
    let w = 0;
    for (const ch of Array.from(s)) {
        const cw = width(ch);
        if (w + cw > limit) break;
        out += ch;
        w += cw;
    }
    return out + ell;
}

/** 右侧补空格到指定显示宽度。 */
export function padRight(s: string, n: number): string {
    const w = width(s);
    return w >= n ? s : s + ' '.repeat(n - w);
}

/** 按显示宽度换行；优先在空格处断，CJK 可逐字断。 */
export function wrap(s: string, max: number): string[] {
    if (max <= 0) return [];
    const lines: string[] = [];
    for (const raw of s.split('\n')) {
        let line = '';
        let w = 0;
        let lastSpace = -1;
        for (const ch of Array.from(raw)) {
            const cw = width(ch);
            if (w + cw > max) {
                if (lastSpace > 0) {
                    lines.push(line.slice(0, lastSpace).trimEnd());
                    const rest = line.slice(lastSpace + 1);
                    line = rest + ch;
                    w = width(line);
                } else {
                    lines.push(line);
                    line = ch;
                    w = cw;
                }
                lastSpace = -1;
                continue;
            }
            line += ch;
            w += cw;
            if (ch === ' ') lastSpace = line.length - 1;
        }
        lines.push(line);
    }
    return lines;
}
