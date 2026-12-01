import { spawnSync } from 'node:child_process';

export type GraphicsProtocol = 'kitty' | 'iterm' | 'sixel' | 'none';
export type ProtocolChoice = 'auto' | GraphicsProtocol;

export interface ProtocolInfo {
    protocol: GraphicsProtocol;
    /** 探测依据，用于界面显示。 */
    reason: string;
}

/** 依据环境变量探测终端图形协议。auto 无法可靠探测 Sixel，需显式指定。 */
export function detect_protocol(choice: ProtocolChoice = 'auto'): ProtocolInfo {
    if (choice !== 'auto') return { protocol: choice, reason: '手动指定' };
    const env = process.env;
    const term = (env.TERM ?? '').toLowerCase();
    const program = (env.TERM_PROGRAM ?? '').toLowerCase();
    if (env.KITTY_WINDOW_ID || term.includes('kitty') || program.includes('wezterm') || env.WEZTERM_PANE || env.GHOSTTY_RESOURCES_DIR) {
        return { protocol: 'kitty', reason: 'Kitty/WezTerm/Ghostty 环境变量' };
    }
    if (program === 'iterm.app' || env.LC_TERMINAL === 'iTerm2') {
        return { protocol: 'iterm', reason: 'iTerm2 环境变量' };
    }
    if (term.includes('sixel') || env.COLORTERM === 'sixel') {
        return { protocol: 'sixel', reason: 'TERM/COLORTERM 含 sixel' };
    }
    return { protocol: 'none', reason: '未探测到 Kitty/iTerm2/Sixel' };
}

function base64(png: Buffer): string {
    return png.toString('base64');
}

/**
 * Kitty graphics protocol：a=T 传输并显示，f=100 PNG，t=d 直接数据，c/r 为显示单元格数。
 * 数据按 4096 字节分块；q=2 关闭终端响应，C=1 不移动光标。
 */
export function kitty_sequence(png: Buffer, cols: number, rows: number): string {
    const data = base64(png);
    const chunks: string[] = [];
    for (let i = 0; i < data.length; i += 4096) chunks.push(data.slice(i, i + 4096));
    if (chunks.length === 0) chunks.push('');
    const c = Math.max(1, Math.floor(cols));
    const r = Math.max(1, Math.floor(rows));
    let out = '';
    for (let i = 0; i < chunks.length; i++) {
        const last = i === chunks.length - 1;
        if (i === 0) {
            out += `\x1b_Ga=T,f=100,t=d,c=${c},r=${r},q=2,C=1,m=${last ? 0 : 1};${chunks[i]}\x1b\\`;
        } else {
            out += `\x1b_Gm=${last ? 0 : 1};${chunks[i]}\x1b\\`;
        }
    }
    return out;
}

/** iTerm2 inline image protocol；尺寸以像素给出，终端按比例缩放。 */
export function iterm_sequence(png: Buffer, cols: number, rows: number, cell_px: { w: number; h: number } = { w: 8, h: 16 }): string {
    const c = Math.max(1, Math.floor(cols));
    const r = Math.max(1, Math.floor(rows));
    const w = c * cell_px.w;
    const h = r * cell_px.h;
    return `\x1b]1337;File=inline=1;size=${png.length};width=${w}px;height=${h}px;preserveAspectRatio=1:${base64(png)}\x07`;
}

/** Sixel 依赖外部 img2sixel；未安装时抛错，由调用方降级。 */
export function sixel_sequence(png: Buffer, cols: number): string {
    const px = Math.max(80, Math.floor(cols) * 8);
    const res = spawnSync('img2sixel', ['-w', String(px)], {
        input: png,
        maxBuffer: 64 * 1024 * 1024,
        encoding: 'buffer',
    });
    if (res.error) throw res.error;
    if (res.status !== 0) {
        throw new Error(`img2sixel 退出码 ${res.status}: ${res.stderr?.toString().slice(0, 200) ?? ''}`);
    }
    return res.stdout.toString('utf8');
}

export function protocol_sequence(
    protocol: GraphicsProtocol,
    png: Buffer,
    cols: number,
    rows: number,
    cell_px?: { w: number; h: number },
): string {
    switch (protocol) {
        case 'kitty':
            return kitty_sequence(png, cols, rows);
        case 'iterm':
            return iterm_sequence(png, cols, rows, cell_px);
        case 'sixel':
            return sixel_sequence(png, cols);
        default:
            return '';
    }
}

/** 关闭/删除 Kitty 已放置的图片；其它协议返回空串。 */
export function clear_images_sequence(protocol: GraphicsProtocol): string {
    if (protocol === 'kitty') return '\x1b_Ga=d,d=A\x1b\\';
    return '';
}

export function png_dimensions(png: Buffer): { width: number; height: number } {
    if (png.length >= 24 && png.toString('ascii', 1, 4) === 'PNG') {
        return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    }
    return { width: 1, height: 1 };
}

export function protocol_label(protocol: GraphicsProtocol): string {
    switch (protocol) {
        case 'kitty':
            return 'Kitty';
        case 'iterm':
            return 'iTerm2';
        case 'sixel':
            return 'Sixel';
        default:
            return '无';
    }
}
