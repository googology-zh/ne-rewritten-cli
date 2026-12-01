# NER CLI

`ne-rewritten` 的终端前端（NE-TUI）。实验性项目，可能不稳定。

## 特性

- 155 个记号、40 个分类、12 个根条目的终端树浏览
- 纯文本树渲染，支持宽字符、主题和窄终端覆盖层
- LaTeX 走 Kitty / iTerm2 / Sixel 图片协议，终端不支持时降级为源码
- 图表预览（`d` 键）复用 `draw_diagram`，输出 PNG 后走图片协议
- 分析输入支持多行编辑，分析/折叠状态可导入导出

## 开发

需要 Node.js 22+。

```bash
npm install
npm run tui:dev
```

构建并运行：

```bash
npm run tui
```

只构建：

```bash
npm run tui:build
```

## 使用

```bash
node dist-tui/ne-tui.cjs --notation bm4
node dist-tui/ne-tui.cjs --snapshot --width 120 --height 40 --expand 3
node dist-tui/ne-tui.cjs --list
```

LaTeX 测试：

```bash
node dist-tui/ne-tui.cjs --latex-test --tex "\psi(\Omega_\omega)" --protocol kitty --out latex.png
```

`--protocol` 可选 `auto|kitty|iterm|sixel|none`。Sixel 需要系统安装 `img2sixel`。

## 说明

- 记号树只使用 `resolve_display(spec).plain(expr)`，不进入 Web DOM / SVG。
- LaTeX 使用 `resolve_display(spec).latex(expr)`，MathJax → SVG → Resvg PNG。
- 设置、分析状态和图片缓存分别位于 `~/.config/ne-tui`、`~/.local/share/ne-tui`、`~/.cache/ne-tui`，可用 `NE_TUI_CONFIG_DIR`、`NE_TUI_DATA_DIR`、`NE_TUI_CACHE_DIR` 覆盖。
