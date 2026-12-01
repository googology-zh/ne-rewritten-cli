import { parse_hex, type Rgb } from './color.ts';

export interface Theme {
    id: string;
    label: string;
    text: Rgb;
    text_secondary: Rgb;
    text_muted: Rgb;
    primary: Rgb;
    primary_hover: Rgb;
    primary_active: Rgb;
    primary_bg: Rgb;
    category: Rgb;
    category_hover: Rgb;
    category_bg: Rgb;
    accent: Rgb;
    accent_hover: Rgb;
    accent_active: Rgb;
    accent_bg: Rgb;
    danger: Rgb;
    success: Rgb;
    border: Rgb;
    border_light: Rgb;
    border_subtle: Rgb;
    bg: Rgb;
    bg_secondary: Rgb;
    bg_hover: Rgb;
    bg_active: Rgb;
    tree_hover: Rgb;
    tree_analyzed: Rgb;
    tree_analyzed_hover: Rgb;
    selected: Rgb;
}

interface ThemeVars {
    label: string;
    vars: Record<string, string>;
}

const THEME_VARS: Record<string, ThemeVars> = {
    default: {
        label: '默认',
        vars: {
            'text': '#000',
            'text-secondary': '#888',
            'text-muted': '#999',
            'primary': '#90f',
            'primary-hover': '#c8f',
            'primary-active': '#60a',
            'primary-bg': '#daf',
            'category': '#f90',
            'category-hover': '#fd9',
            'category-bg': '#feb',
            'accent': '#06c',
            'accent-hover': '#08e',
            'accent-active': '#048',
            'accent-bg': '#cdf',
            'danger': '#c00',
            'success': '#080',
            'border': '#999',
            'border-light': '#ddd',
            'border-subtle': '#eee',
            'bg': '#fff',
            'bg-secondary': '#f8f8f8',
            'bg-hover': '#e8e8e8',
            'bg-active': '#d0d0d0',
            'tree-hover': '#cff',
            'tree-analyzed': '#eee',
            'tree-analyzed-hover': '#bee',
            'selected': '#cfc',
        },
    },
    dark: {
        label: '暗色',
        vars: {
            'text': '#cdd6f4',
            'text-secondary': '#6c7086',
            'text-muted': '#6c7086',
            'primary': '#c8a0ff',
            'primary-hover': '#b388ff',
            'primary-active': '#b388ff',
            'primary-bg': '#3b2a5e',
            'category': '#ffb347',
            'category-hover': '#ffa01a',
            'category-bg': '#4a3520',
            'accent': '#89b4fa',
            'accent-hover': '#9fc4ff',
            'accent-active': '#6a9fd8',
            'accent-bg': '#2a3a5e',
            'danger': '#f38ba8',
            'success': '#a6e3a1',
            'border': '#585b70',
            'border-light': '#45475a',
            'border-subtle': '#313244',
            'bg': '#1e1e2e',
            'bg-secondary': '#2a2a3d',
            'bg-hover': '#35354a',
            'bg-active': '#404060',
            'tree-hover': '#252540',
            'tree-analyzed': '#272738',
            'tree-analyzed-hover': '#2a3840',
            'selected': '#2a4a2a',
        },
    },
    'high-contrast': {
        label: '高对比',
        vars: {
            'text': '#000',
            'text-secondary': '#555',
            'text-muted': '#666',
            'primary': '#50f',
            'primary-hover': '#70f',
            'primary-active': '#50f',
            'primary-bg': '#d0b0ff',
            'category': '#e65c00',
            'category-hover': '#ff7b00',
            'category-bg': '#ffe0b0',
            'accent': '#06c',
            'accent-hover': '#07e',
            'accent-active': '#035',
            'accent-bg': '#cdf',
            'danger': '#c00',
            'success': '#080',
            'border': '#000',
            'border-light': '#000',
            'border-subtle': '#ccc',
            'bg': '#fff',
            'bg-secondary': '#e8e8e8',
            'bg-hover': '#d0d0d0',
            'bg-active': '#bbb',
            'tree-hover': '#cff',
            'tree-analyzed': '#eee',
            'tree-analyzed-hover': '#bee',
            'selected': '#cfc',
        },
    },
    'high-contrast-dark': {
        label: '高对比暗色',
        vars: {
            'text': '#fff',
            'text-secondary': '#bbb',
            'text-muted': '#888',
            'primary': '#b366ff',
            'primary-hover': '#d499ff',
            'primary-active': '#fff',
            'primary-bg': '#4a0072',
            'category': '#ff8c00',
            'category-hover': '#ffaa33',
            'category-bg': '#5c3300',
            'accent': '#66b3ff',
            'accent-hover': '#88ccff',
            'accent-active': '#4499ee',
            'accent-bg': '#1a3a5e',
            'danger': '#ff4444',
            'success': '#44cc44',
            'border': '#666',
            'border-light': '#555',
            'border-subtle': '#333',
            'bg': '#0d0d0d',
            'bg-secondary': '#1a1a1a',
            'bg-hover': '#2a2a2a',
            'bg-active': '#3a3a3a',
            'tree-hover': '#1a2a3a',
            'tree-analyzed': '#1a1a2a',
            'tree-analyzed-hover': '#1a2a3a',
            'selected': '#1a3a1a',
        },
    },
};

export const THEME_IDS = Object.keys(THEME_VARS);

function build_theme(id: string): Theme {
    const meta = THEME_VARS[id] ?? THEME_VARS.default;
    const get = (key: string) => parse_hex(meta.vars[key]);
    return {
        id: id in THEME_VARS ? id : 'default',
        label: meta.label,
        text: get('text'),
        text_secondary: get('text-secondary'),
        text_muted: get('text-muted'),
        primary: get('primary'),
        primary_hover: get('primary-hover'),
        primary_active: get('primary-active'),
        primary_bg: get('primary-bg'),
        category: get('category'),
        category_hover: get('category-hover'),
        category_bg: get('category-bg'),
        accent: get('accent'),
        accent_hover: get('accent-hover'),
        accent_active: get('accent-active'),
        accent_bg: get('accent-bg'),
        danger: get('danger'),
        success: get('success'),
        border: get('border'),
        border_light: get('border-light'),
        border_subtle: get('border-subtle'),
        bg: get('bg'),
        bg_secondary: get('bg-secondary'),
        bg_hover: get('bg-hover'),
        bg_active: get('bg-active'),
        tree_hover: get('tree-hover'),
        tree_analyzed: get('tree-analyzed'),
        tree_analyzed_hover: get('tree-analyzed-hover'),
        selected: get('selected'),
    };
}

export function get_theme(id: string | undefined): Theme {
    return build_theme(id ?? 'default');
}

/** 暗色主题下 LaTeX 使用浅色，避免黑字透明底在深色终端上不可见。 */
export function latex_color(theme: Theme): string {
    const light_bg = theme.bg.r + theme.bg.g + theme.bg.b > 384;
    return light_bg ? '#000000' : '#e6e6e6';
}
