import fs from 'node:fs';
import path from 'node:path';
import type { NotationState } from './settings.ts';

export interface StateFile {
    format: 'ne-tui-state';
    version: 1;
    notation_id: string;
    saved_at: string;
    state: NotationState;
}

function resolve_file(file: string): string {
    return path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
}

function atomic_write(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
}

/** 导出当前记号的折叠/分析状态；返回实际写入的绝对路径。 */
export function export_state_file(file: string, notation_id: string, state: NotationState): string {
    const target = resolve_file(file);
    const data: StateFile = {
        format: 'ne-tui-state',
        version: 1,
        notation_id,
        saved_at: new Date().toISOString(),
        state,
    };
    atomic_write(target, JSON.stringify(data, null, 2) + '\n');
    return target;
}

/** 读取并校验状态文件；格式不合法时抛出可读错误。 */
export function import_state_file(file: string): StateFile {
    const target = resolve_file(file);
    let parsed: unknown;
    try {
        parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
    } catch (err) {
        throw new Error(`读取失败: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('不是对象');
    const obj = parsed as Partial<StateFile>;
    if (obj.format !== 'ne-tui-state' || obj.version !== 1) throw new Error('不是 NE-TUI 状态文件');
    if (typeof obj.notation_id !== 'string' || !obj.notation_id) throw new Error('缺少 notation_id');
    if (!obj.state || typeof obj.state !== 'object') throw new Error('缺少 state');
    const state = obj.state as Partial<NotationState>;
    if (!state.analysis || typeof state.analysis !== 'object') throw new Error('state.analysis 无效');
    if (!state.folds || typeof state.folds !== 'object') throw new Error('state.folds 无效');
    return {
        format: 'ne-tui-state',
        version: 1,
        notation_id: obj.notation_id,
        saved_at: typeof obj.saved_at === 'string' ? obj.saved_at : '',
        state: {
            analysis: state.analysis,
            folds: state.folds,
        },
    };
}

export function default_state_file(notation_id: string): string {
    const safe = notation_id.replace(/[^A-Za-z0-9_.-]/g, '_');
    return resolve_file(`ne-tui-${safe}-state.json`);
}
