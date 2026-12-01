import fs from 'node:fs';
import process from 'node:process';
import { set_generator_state, set_variant_state, get_notation, get_root_items, get_category_children, list_notations } from '@/core/registry.ts';
import { set_max_find_fs } from '@/core/expander.ts';
import { App } from './app.ts';
import { register_all } from './register_all.ts';
import { load_settings, migrate_web_settings, save_settings, DEFAULT_TUI_SETTINGS } from './store/settings.ts';
import { render_latex_png } from './latex/render.ts';
import { detect_protocol, protocol_sequence, type ProtocolChoice } from './latex/protocol.ts';

interface CliOptions {
    snapshot: boolean;
    latex_test: boolean;
    list: boolean;
    help: boolean;
    width?: number;
    height?: number;
    notation?: string;
    expand: number;
    protocol?: ProtocolChoice;
    tex: string;
    out: string;
    escape_out?: string;
    web_settings?: string;
}

function parse_args(argv: string[]): CliOptions {
    const opts: CliOptions = {
        snapshot: false,
        latex_test: false,
        list: false,
        help: false,
        expand: 0,
        tex: '\\psi(\\Omega_\\omega)',
        out: '/tmp/ne-tui-latex.png',
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => {
            const v = argv[++i];
            if (v === undefined) throw new Error(`参数 ${a} 缺少值`);
            return v;
        };
        if (a === '--snapshot') opts.snapshot = true;
        else if (a === '--latex-test') opts.latex_test = true;
        else if (a === '--list') opts.list = true;
        else if (a === '--help' || a === '-h') opts.help = true;
        else if (a === '--width') opts.width = Number(next());
        else if (a === '--height') opts.height = Number(next());
        else if (a === '--notation' || a === '-n') opts.notation = next();
        else if (a === '--expand') opts.expand = Number(next());
        else if (a === '--protocol') opts.protocol = next() as ProtocolChoice;
        else if (a === '--tex') opts.tex = next();
        else if (a === '--out') opts.out = next();
        else if (a === '--escape-out') opts.escape_out = next();
        else if (a === '--web-settings') opts.web_settings = next();
        else if (a === '--version' || a === '-v') {
            console.log('ne-tui 0.1.0');
            process.exit(0);
        } else {
            throw new Error(`未知参数: ${a}`);
        }
    }
    return opts;
}

function usage(): void {
    console.log(`NE-rewritten 终端前端

用法:
  npm run tui                         交互式 TUI
  npm run tui -- --notation bm4       指定记号
  npm run tui -- --snapshot --width 120 --height 40 --expand 3
                                      输出静态 ANSI 帧（用于录屏/测试）
  npm run tui -- --latex-test --tex '\\psi(\\Omega_\\omega)' --protocol kitty --out /tmp/x.png

参数:
  --snapshot              不进入交互，打印一帧 ANSI 后退出
  --width/--height        快照尺寸（默认 120×40）
  --notation/-n <id>      初始记号（默认读取设置，回退 bm4）
  --expand <n>            启动时对首个节点展开 n 次（快照演示用）
  --protocol <p>          auto|kitty|iterm|sixel|none
  --latex-test            只测试 LaTeX→PNG + 协议转义
  --tex <latex>           LaTeX 源码（latex-test）
  --out <png>             PNG 输出路径
  --escape-out <file>     把协议转义写到文件（latex-test）
  --web-settings <json>   迁移 Web 版 localStorage 的 ne-settings JSON
  --list                  打印注册数量后退出

环境变量:
  NE_TUI_CONFIG_DIR / NE_TUI_DATA_DIR / NE_TUI_CACHE_DIR  覆盖 XDG 路径
`);
}

function count_categories(): number {
    let n = 0;
    const walk = (items: { kind: string; id: string }[]) => {
        for (const item of items) {
            if (item.kind === 'category') {
                n++;
                walk(get_category_children(item.id));
            }
        }
    };
    walk(get_root_items());
    return n;
}

function init_registry(settings: ReturnType<typeof load_settings>): void {
    set_generator_state(settings.generator_state ?? {});
    set_variant_state(settings.variant_state ?? {});
    register_all();
    set_max_find_fs(settings.max_find_fs);
}

async function main(): Promise<number> {
    const opts = parse_args(process.argv.slice(2));
    if (opts.help) {
        usage();
        return 0;
    }

    let settings = load_settings();
    if (opts.web_settings) {
        const raw = fs.readFileSync(opts.web_settings, 'utf8');
        const migrated = migrate_web_settings(raw);
        settings = migrated.settings;
        save_settings(settings);
        for (const w of migrated.warnings) console.warn(`[ne-tui] ${w}`);
    }

    if (opts.latex_test) {
        const protocol = detect_protocol(opts.protocol ?? settings.latex_protocol);
        const res = render_latex_png(opts.tex, { color: '#000000', width: 1200, no_cache: true });
        fs.writeFileSync(opts.out, res.png);
        console.log(`PNG: ${opts.out} (${res.width}×${res.height}, ${res.png.length} bytes)`);
        console.log(`protocol: ${protocol.protocol} (${protocol.reason})`);
        if (opts.escape_out) {
            try {
                const seq = protocol_sequence(protocol.protocol, res.png, 80, 24);
                fs.writeFileSync(opts.escape_out, seq, 'utf8');
                console.log(`escape: ${opts.escape_out} (${seq.length} bytes)`);
            } catch (err) {
                console.error(`协议 ${protocol.protocol} 输出失败: ${err instanceof Error ? err.message : String(err)}`);
                console.error('Sixel 需要安装 img2sixel；或改用 --protocol kitty/iterm。');
                return 2;
            }
        }
        return 0;
    }

    init_registry(settings);

    if (opts.list) {
        console.log(`notations: ${list_notations().length}`);
        console.log(`categories: ${count_categories()}`);
        console.log(`root items: ${get_root_items().length}`);
        return 0;
    }

    if (!get_notation(settings.current_notation_id) && !opts.notation) {
        settings.current_notation_id = 'bm4';
    }

    const app = new App({
        settings,
        notation: opts.notation,
        expand: opts.expand,
        protocol: opts.protocol,
        width: opts.width,
        height: opts.height,
        snapshot: opts.snapshot,
    });

    if (opts.snapshot) {
        const frame = app.render_frame() + '\n';
        await new Promise<void>((resolve) => process.stdout.write(frame, () => resolve()));
        return 0;
    }

    console.log(`设置: ${app.info.settings_path}`);
    console.log(`分析缓存: ${app.info.analysis_dir}`);
    return await app.run();
}

main()
    .then((code) => {
        process.exitCode = code;
    })
    .catch((err) => {
        console.error(`[ne-tui] ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
        process.exitCode = 1;
    });
