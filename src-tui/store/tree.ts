import type { NotationDefinition } from '@/notation-definition.ts';
import { init_dataset, type TreeNode } from '@/core/tree.ts';
import { expand_item } from '@/core/expander.ts';
import { active_FS_variant } from '@/core/fs_variants.ts';
import type { Settings } from '@/core/settings.ts';
import type { NotationState } from '../store/settings.ts';

export interface VisibleNode {
    node: TreeNode<unknown>;
    depth: number;
}

function extra(node: TreeNode<unknown>): Record<string, unknown> {
    return (node.extraData ??= {});
}

/** 一棵已注册记号的树 + 折叠/分析状态的读写。 */
export class TreeStore {
    root: TreeNode<unknown>;
    private folds = new Map<string, boolean>();
    private analysis = new Map<string, string[]>();

    constructor(
        readonly notation: NotationDefinition<unknown>,
        private readonly settings: Settings,
        state: NotationState,
        private readonly on_change?: () => void,
    ) {
        for (const [path, hidden] of Object.entries(state.folds)) this.folds.set(path, !!hidden);
        for (const [path, lines] of Object.entries(state.analysis)) {
            if (Array.isArray(lines)) this.analysis.set(path, lines.map(String));
        }
        this.root = init_dataset(notation);
        for (const child of this.root.children) this.apply_state(child);
    }

    private apply_state(node: TreeNode<unknown>): void {
        const path = node.path;
        if (!path) return;
        const hidden = this.folds.get(path);
        if (hidden !== undefined) extra(node).hide_child = hidden;
        const analysis = this.analysis.get(path);
        if (analysis && analysis.length > 0) extra(node).analysis = analysis.slice();
        for (const child of node.children) this.apply_state(child);
    }

    snapshot_state(): NotationState {
        return {
            analysis: Object.fromEntries(this.analysis),
            folds: Object.fromEntries(this.folds),
        };
    }

    private changed(): void {
        this.on_change?.();
    }

    visible(): VisibleNode[] {
        const out: VisibleNode[] = [];
        const walk = (node: TreeNode<unknown>, depth: number) => {
            for (const child of node.children) {
                out.push({ node: child, depth });
                if (!extra(child).hide_child) walk(child, depth + 1);
            }
        };
        walk(this.root, 0);
        return out;
    }

    find(path: string): TreeNode<unknown> | undefined {
        if (!path) return this.root;
        const indexes = path.split(',').map((x) => Number(x));
        let node: TreeNode<unknown> = this.root;
        for (const index of indexes) {
            const next = node.children.find((c) => c.index === index);
            if (!next) return undefined;
            node = next;
        }
        return node;
    }

    is_folded(node: TreeNode<unknown>): boolean {
        return !!extra(node).hide_child;
    }

    set_folded(node: TreeNode<unknown>, folded: boolean): void {
        const path = node.path;
        if (!path) return;
        extra(node).hide_child = folded;
        if (folded) this.folds.set(path, true);
        else this.folds.delete(path);
        this.changed();
    }

    toggle_folded(node: TreeNode<unknown>): void {
        this.set_folded(node, !this.is_folded(node));
    }

    analysis_of(node: TreeNode<unknown>): string {
        const a = extra(node).analysis;
        return Array.isArray(a) ? a.join('\n') : '';
    }

    set_analysis(node: TreeNode<unknown>, text: string): void {
        const path = node.path;
        if (!path) return;
        const lines = text.split('\n');
        while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
        if (lines.length === 0 || (lines.length === 1 && lines[0] === '')) {
            delete extra(node).analysis;
            this.analysis.delete(path);
        } else {
            extra(node).analysis = lines;
            this.analysis.set(path, lines);
        }
        this.changed();
    }

    has_analysis(node: TreeNode<unknown>): boolean {
        const a = extra(node).analysis;
        return Array.isArray(a) && a.some((x) => x !== undefined && x !== '');
    }

    /** 展开一个节点；返回首个新节点。tier 语义同 Web。 */
    expand(node: TreeNode<unknown>, tier: number): TreeNode<unknown> | undefined {
        const variant = active_FS_variant(this.settings, this.notation);
        const created = expand_item(node, this.notation, variant, tier);
        if (created) {
            extra(node).hide_child = false;
            if (node.path) this.folds.delete(node.path);
            this.apply_state(created);
            this.changed();
        }
        return created;
    }

    /** 把路径上的祖先全部展开（不改变折叠标记以外的可见性）。 */
    reveal(node: TreeNode<unknown>): void {
        let cur = node.parent;
        while (cur && cur !== this.root) {
            if (cur.path) this.folds.delete(cur.path);
            extra(cur).hide_child = false;
            cur = cur.parent;
        }
    }
}
