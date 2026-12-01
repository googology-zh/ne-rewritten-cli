import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import type { ColorSpec, Diagram } from '@/core/diagram_types.ts';
import type { Rgb } from '../render/color.ts';
import type { Theme } from '../render/theme.ts';
import { DIAGRAM_CACHE_DIR, ensure_cache_dir } from '../store/settings.ts';

export interface DiagramRenderOptions {
    theme: Theme;
    /** 输出 PNG 的目标宽度。 */
    width?: number;
    cache_dir?: string;
    no_cache?: boolean;
}

export interface DiagramRenderResult {
    png: Buffer;
    svg: string;
    width: number;
    height: number;
    cached: boolean;
    cache_path?: string;
}

function hex(n: number): string {
    return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
}

function css_rgb(c: Rgb): string {
    return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
}

function css_color(spec: ColorSpec | undefined, theme: Theme): string {
    if (!spec) return css_rgb(theme.text);
    if ('color' in spec) {
        const c = spec.color;
        if (c.a !== undefined && c.a < 1) return `rgba(${c.r},${c.g},${c.b},${c.a})`;
        return `#${hex(c.r)}${hex(c.g)}${hex(c.b)}`;
    }
    switch (spec.type) {
        case 'text':
            return css_rgb(theme.text);
        case 'background':
            return css_rgb(theme.bg);
        case 'gray':
            return css_rgb(theme.text_muted);
        case 'red':
            return css_rgb(theme.danger);
        case 'green':
            return css_rgb(theme.success);
        case 'blue':
            return css_rgb(theme.accent);
        case 'primary':
            return css_rgb(theme.primary);
        default:
            return css_rgb(theme.text_secondary);
    }
}

function xml_escape(s: string): string {
    return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** 去掉图表文字里的 HTML 标签；图表用 SVG text 渲染，不支持 <sub>/<span>。 */
function plain_text(s: string): string {
    return s
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]*>/g, '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&amp;/gi, '&')
        .replace(/&#(\d+);/g, (_m, n) => {
            const code = Number(n);
            return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
        })
        .replace(/\s+/g, ' ')
        .trim();
}

function anchor(align: 'left' | 'center' | 'right' | undefined): string {
    return align === 'left' ? 'start' : align === 'right' ? 'end' : 'middle';
}

function text_element(text: string, x: number, y: number, size: number, color: string, align: 'left' | 'center' | 'right' | undefined): string {
    return `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor(align)}" dominant-baseline="middle">${xml_escape(text)}</text>`;
}

/** 把 Diagram（像素坐标）转成独立 SVG；scale 放大以保持栅格清晰。 */
export function diagram_svg(diagram: Diagram, theme: Theme): string {
    const pad = 6;
    const width = Math.max(1, Math.ceil(diagram.width)) + pad * 2;
    const height = Math.max(1, Math.ceil(diagram.height)) + pad * 2;
    const scale = Math.max(1, Math.min(4, 2400 / Math.max(width, height)));
    const parts: string[] = [];
    parts.push(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width * scale)}" height="${Math.round(height * scale)}" viewBox="0 0 ${width} ${height}">`,
        `<rect x="0" y="0" width="${width}" height="${height}" fill="${css_rgb(theme.bg)}"/>`,
        `<g transform="translate(${pad},${pad})" font-family="Noto Sans CJK SC, Noto Sans SC, DejaVu Sans, sans-serif">`,
    );
    for (const el of diagram.elements) {
        if (el.type === 'line') {
            parts.push(
                `<line x1="${el.x1}" y1="${el.y1}" x2="${el.x2}" y2="${el.y2}" stroke="${css_color(el.stroke_color, theme)}" stroke-width="${el.width ?? 1}" />`,
            );
        } else if (el.type === 'circle') {
            const fill = el.fill ? css_color(el.fill_color, theme) : 'none';
            const stroke = el.stroke ? css_color(el.stroke_color, theme) : 'none';
            parts.push(
                `<circle cx="${el.x}" cy="${el.y}" r="${el.r}" fill="${fill}" stroke="${stroke}" stroke-width="${el.width ?? 1}" />`,
            );
        } else {
            const text = plain_text(el.text);
            if (text) parts.push(text_element(text, el.x, el.y, el.size ?? 14, el.fill ? css_color(el.fill_color, theme) : css_rgb(theme.text), el.align));
        }
    }
    for (const t of diagram.extra_text) {
        const text = plain_text(t.text);
        if (text) parts.push(text_element(text, t.x, t.y, t.size ?? 14, css_color(t.color, theme), t.align));
    }
    parts.push('</g></svg>');
    return parts.join('');
}

function diagram_hash(diagram: Diagram, theme: Theme, width: number): string {
    return crypto
        .createHash('sha1')
        .update(JSON.stringify(diagram))
        .update('\0')
        .update(JSON.stringify({ bg: theme.bg, text: theme.text, muted: theme.text_muted, danger: theme.danger, success: theme.success, accent: theme.accent, primary: theme.primary }))
        .update('\0')
        .update(String(width))
        .digest('hex');
}

/** Diagram → SVG → PNG；按图内容/主题/宽度缓存。 */
export function render_diagram_png(diagram: Diagram, opts: DiagramRenderOptions): DiagramRenderResult {
    const width = Math.max(320, Math.min(2400, opts.width ?? 1400));
    const hash = diagram_hash(diagram, opts.theme, width);
    const cache_dir = opts.cache_dir ?? DIAGRAM_CACHE_DIR;
    const cache_path = path.join(cache_dir, `${hash}.png`);
    if (!opts.no_cache) {
        try {
            if (fs.existsSync(cache_path)) {
                return { png: fs.readFileSync(cache_path), svg: '', width, height: 0, cached: true, cache_path };
            }
        } catch {
            // 缓存读失败则重新渲染
        }
    }
    const svg = diagram_svg(diagram, opts.theme);
    const resvg = new Resvg(svg, {
        fitTo: { mode: 'width', value: width },
        background: 'rgba(0,0,0,0)',
    });
    const rendered = resvg.render();
    const png = Buffer.from(rendered.asPng());
    if (!opts.no_cache) {
        try {
            ensure_cache_dir();
            fs.mkdirSync(cache_dir, { recursive: true });
            const tmp = `${cache_path}.${process.pid}.tmp`;
            fs.writeFileSync(tmp, png);
            fs.renameSync(tmp, cache_path);
        } catch (err) {
            console.warn(`[ne-tui] 图表缓存写入失败: ${String(err)}`);
        }
    }
    return { png, svg, width, height: rendered.height, cached: false, cache_path };
}
