export interface Rgb {
    r: number;
    g: number;
    b: number;
}

export type ColorMode = 'truecolor' | '256' | '16' | 'none';

export function parse_hex(hex: string): Rgb {
    const h = hex.replace('#', '');
    const n = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
    return {
        r: parseInt(n.slice(0, 2), 16),
        g: parseInt(n.slice(2, 4), 16),
        b: parseInt(n.slice(4, 6), 16),
    };
}

export function detect_color_mode(): ColorMode {
    const ct = (process.env.COLORTERM ?? '').toLowerCase();
    if (ct.includes('truecolor') || ct.includes('24bit')) return 'truecolor';
    const term = (process.env.TERM ?? '').toLowerCase();
    if (term.includes('256color')) return '256';
    if (term === 'dumb' || term === '') return '16';
    return '256';
}

const ANSI16: Array<[number, number, number]> = [
    [0, 0, 0],
    [128, 0, 0],
    [0, 128, 0],
    [128, 128, 0],
    [0, 0, 128],
    [128, 0, 128],
    [0, 128, 128],
    [192, 192, 192],
    [128, 128, 128],
    [255, 0, 0],
    [0, 255, 0],
    [255, 255, 0],
    [0, 0, 255],
    [255, 0, 255],
    [0, 255, 255],
    [255, 255, 255],
];

function nearest_16(c: Rgb): number {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < ANSI16.length; i++) {
        const p = ANSI16[i];
        const d = (p[0] - c.r) ** 2 + (p[1] - c.g) ** 2 + (p[2] - c.b) ** 2;
        if (d < bestD) {
            bestD = d;
            best = i;
        }
    }
    return best;
}

function to_256(c: Rgb): number {
    const q = (v: number) => Math.round(v / 51);
    return 16 + 36 * q(c.r) + 6 * q(c.g) + q(c.b);
}

/** 生成前景/背景 SGR 参数；返回空串表示默认色。 */
export function fg_sgr(c: Rgb | null | undefined, mode: ColorMode): string {
    if (!c || mode === 'none') return '';
    if (mode === 'truecolor') return `38;2;${c.r};${c.g};${c.b}`;
    if (mode === '256') return `38;5;${to_256(c)}`;
    const n = nearest_16(c);
    return n < 8 ? `3${n}` : `9${n - 8}`;
}

export function bg_sgr(c: Rgb | null | undefined, mode: ColorMode): string {
    if (!c || mode === 'none') return '';
    if (mode === 'truecolor') return `48;2;${c.r};${c.g};${c.b}`;
    if (mode === '256') return `48;5;${to_256(c)}`;
    const n = nearest_16(c);
    return n < 8 ? `4${n}` : `10${n - 8}`;
}
