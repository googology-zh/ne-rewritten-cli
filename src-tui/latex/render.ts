import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { Resvg } from '@resvg/resvg-js';
import { LATEX_CACHE_DIR, ensure_cache_dir } from '../store/settings.ts';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const tex_input = new TeX({ packages: AllPackages });
const svg_output = new SVG({ fontCache: 'local' });
const document = mathjax.document('', { InputJax: tex_input, OutputJax: svg_output });

export interface LatexRenderOptions {
    /** 十六进制颜色；MathJax 输出 currentColor，这里替换。 */
    color?: string;
    /** 渲染宽度（像素），高度按比例。 */
    width?: number;
    /** 缓存目录；测试时可覆盖。 */
    cache_dir?: string;
    /** 跳过磁盘缓存。 */
    no_cache?: boolean;
}

export interface LatexRenderResult {
    png: Buffer;
    svg: string;
    width: number;
    height: number;
    cached: boolean;
    cache_path?: string;
}

function tex_hash(tex: string, color: string, width: number): string {
    return crypto.createHash('sha1').update(`${tex}\0${color}\0${width}`).digest('hex');
}

/** MathJax → 纯 SVG（不含 mjx-container 外壳）。 */
export function render_latex_svg(tex: string, color = '#000000'): string {
    const node = document.convert(tex, { display: true });
    let svg = adaptor.innerHTML(node);
    if (!svg.startsWith('<svg')) {
        const start = svg.indexOf('<svg');
        if (start < 0) throw new Error('MathJax 未输出 SVG');
        svg = svg.slice(start);
    }
    // MathJax 的 fill="currentColor" 在 Resvg 中会变成黑色；替换为指定颜色。
    return svg.replaceAll('currentColor', color);
}

/** MathJax → SVG → PNG；结果按内容哈希缓存。 */
export function render_latex_png(tex: string, opts: LatexRenderOptions = {}): LatexRenderResult {
    const color = opts.color ?? '#000000';
    const width = Math.max(320, Math.min(2400, opts.width ?? Math.max(640, Math.min(2000, tex.length * 28))));
    const hash = tex_hash(tex, color, width);
    const cache_dir = opts.cache_dir ?? LATEX_CACHE_DIR;
    const cache_path = path.join(cache_dir, `${hash}.png`);

    if (!opts.no_cache) {
        try {
            if (fs.existsSync(cache_path)) {
                const png = fs.readFileSync(cache_path);
                return { png, svg: '', width, height: 0, cached: true, cache_path };
            }
        } catch {
            // 缓存读失败则重新渲染
        }
    }

    const svg = render_latex_svg(tex, color);
    const resvg = new Resvg(svg, {
        fitTo: { mode: 'width', value: width },
        background: 'rgba(255,255,255,0)',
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
            console.warn(`[ne-tui] LaTeX 缓存写入失败: ${String(err)}`);
        }
    }

    return { png, svg, width, height: rendered.height, cached: false, cache_path };
}
