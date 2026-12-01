# NE-TUI：NE-rewritten 的终端前端

复用 `src/core` 与 `src/notations` 的第二个前端：不重写 62k 行核心逻辑，只把仪表盘搬进字符终端。
公式不做字符降级，而是 MathJax → PNG → 终端图形协议（Kitty / iTerm2 / Sixel）。

## 快速开始

```bash
cd ne-rewritten
npm install

# 打包并启动交互 TUI
npm run tui

# 指定记号
npm run tui -- --notation bm4

# 开发模式（tsx 直跑，冷启动约 25s）
npm run tui:dev

# 类型检查
npm run tui:typecheck
```

`npm run tui` 先用 esbuild 打包到 `dist-tui/ne-tui.cjs`，再运行；冷启动约 8 秒（155 个记号全部注册）。

## 静态帧与 LaTeX 测试

```bash
# 120×40 的一帧 ANSI，便于录屏/CI/转图片
npm run tui -- --snapshot --width 120 --height 40 --expand 4

# 只验证公式管线：PNG + 协议转义
npm run tui -- --latex-test \
  --tex '\psi(\Omega_\omega)' \
  --protocol kitty \
  --out /tmp/ne-tui-latex.png \
  --escape-out /tmp/ne-tui-kitty.esc
```

`--protocol` 可取 `auto|kitty|iterm|sixel|none`；`auto` 依据 `KITTY_WINDOW_ID`、`TERM_PROGRAM=iTerm.app`、`TERM/COLORTERM` 等环境变量探测。Sixel 需要系统安装 `img2sixel`。

## 键位

| 区域 | 键 | 行为 |
|:---|:---|:---|
| 全局 | `q` / `Ctrl+C` | 退出 |
| 全局 | `?` | 帮助 |
| 全局 | `s` | 设置 |
| 全局 | `t` | 切主题 |
| 全局 | `L` | LaTeX 图形预览 |
| 全局 | `d` | 图表预览（有 `draw_diagram` 的记号） |
| 全局 | `Tab` | 导航 / 树 / 检查器（窄终端为覆盖层） |
| 导航 | `↑↓` | 换层 |
| 导航 | `←→` | 选条目 |
| 导航 | `Enter` | 进入分类 / 选择记号 |
| 树 | `↑↓` / `j k` | 移动 |
| 树 | `PgUp/PgDn` | 翻页 |
| 树 | `Enter` | 按 `tier` 展开 |
| 树 | `Shift+Enter` | 展开 tier 1 |
| 树 | `Space` / `Ctrl+H` | 折叠/展开 |
| 树 | `←` / `→` | 折叠 / 展开 |
| 树 | `i` | 编辑分析（`Shift+Enter` 换行） |
| 树 | `e` | 切等价表示 |
| 树 | `v` | 切基本列变体 |
| 树 | `/` | 跳转记号 |
| 树 | `:` | 命令（`:theme dark`、`:notation bm4`、`:protocol kitty`、`:export`、`:import`） |
| 树 | `g` / `G` | 顶部 / 底部 |

## 设置与持久化

- 设置：`~/.config/ne-tui/settings.json`（`NE_TUI_CONFIG_DIR` 可覆盖）；设置面板含主题、语言、记号名、导航模式、tier、基本列预览上限、LaTeX 协议、颜色模式、显示说明、重置当前树、关闭。
- 分析/折叠：`~/.local/share/ne-tui/<notation>.json`（`NE_TUI_DATA_DIR` 可覆盖）。
- LaTeX PNG 缓存：`~/.cache/ne-tui/latex/<sha1>.png`（`NE_TUI_CACHE_DIR` 可覆盖）。
- 图表 PNG 缓存：`~/.cache/ne-tui/diagram/<sha1>.png`。
- 树状态导出/导入（JSON，含分析/折叠）：`:export [file]` / `:import <file>`；默认导出到当前目录 `ne-tui-<notation>-state.json`。
- 迁移 Web 版 `localStorage['ne-settings']`：

```bash
npm run tui -- --web-settings /path/to/ne-settings.json
```

## 结构

```text
src-tui/
├── main.ts                 CLI / 交互入口 / snapshot / latex-test
├── app.ts                  布局、导航、树、检查器、设置、键位、模态框
├── register_all.ts         从 src/main.ts 抽取的 155 记号注册表
├── render/cell.ts          自研 cell buffer + ANSI 输出
├── render/color.ts         truecolor / 256 / 16 色降级
├── render/theme.ts         4 套 Web 主题的终端映射
├── text/width.ts           string-width 封装、截断、换行
├── store/tree.ts           visible / fold / analysis / expand
├── store/settings.ts       XDG 设置、Web 设置迁移、原子写
├── latex/render.ts         MathJax → SVG → Resvg PNG + 缓存
├── latex/protocol.ts       协议探测、Kitty/iTerm2/Sixel 转义
├── diagram/render.ts       Diagram → SVG → Resvg PNG + 缓存
└── store/state_io.ts       状态 JSON 导出/导入
```

## 设计要点

- **不用 Ink**：自研 cell buffer，全帧重绘。这样可以在固定矩形里叠加 Kitty/iTerm2 图片，不会和 Ink 的 diff 机制冲突。
- **core 零改动**：只 import `registry` / `tree` / `expander` / `fs_variants` / `analysis` 与各记号定义；`xlsx_io.ts`、`deployment.ts` 这类带 DOM/`import.meta.env` 的模块不进入 TUI 依赖图。
- **树表达式只用 `plain`**：`resolve_display(spec).plain(expr)`。`html` 里的 `<span>`、`<sub>`、11242 的内联 SVG 不进终端。
- **公式用图形协议**：`resolve_display(spec).latex(expr)` → MathJax → Resvg PNG → 协议转义。协议不可用时显示 LaTeX 源码，不伪装成已排版。
- **注册时序**：先 `set_generator_state(settings.generator_state)`、`set_variant_state(settings.variant_state)`，再 `register_all()`；否则 generator 分类会警告并丢持久化进度。

## 已知限制

- 图表：对声明了 `draw_diagram` 的记号，`d` 会走 Diagram→SVG→PNG 图形协议；盲文画布、HTML 山脉表格尚未实现。
- 窄终端（<110 列）：`Tab` 聚焦检查器时用覆盖层显示；不是 Web 的浮动面板。
- Web 的 xlsx 分析导入导出未实现；当前是 NE-TUI 状态 JSON。
- Sixel 依赖外部 `img2sixel`；未安装时 LaTeX/图表模态显示错误。
- Kitty 图片在部分终端需要允许图片协议；iTerm2 图片关闭后由终端自行处理，不能像 Kitty 一样显式删除。
- `npm run tui:dev` 的 tsx 冷启动明显慢于 esbuild 打包版本；日常使用建议 `npm run tui`。

## 验证

```bash
npm run tui:typecheck          # tsc -p tsconfig.tui.json --noEmit
npm run typecheck              # Web 侧 vue-tsc；根 tsconfig 已排除 src-tui
node dist-tui/ne-tui.cjs --list
# notations: 155 / categories: 40 / root items: 12
```

LaTeX 管线已验证：

```text
tex: \psi(\Omega_\omega)
PNG: 1200×449 RGBA
Kitty: 39,590 bytes，首块 a=T,f=100,t=d,c=80,r=24,q=2,C=1（--latex-test 固定 80×24；App 内按 PNG 宽高比和可用屏幕计算）
图表: bm4 `(0)(1)` 的 Diagram 60×60 → 1400×1400 PNG；App 内 Kitty 首块 c=70,r=35（不拉伸）
```
