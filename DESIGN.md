# Tikhub 设计规范

**本文是设计红线的唯一来源。** [apps/web/AGENTS.md](apps/web/AGENTS.md) 只保留 Web 实现约定并指向本文；根 [AGENTS.md](AGENTS.md) 管跨应用规则与验收。具体色值、圆角、阴影和控件变体以代码为唯一真理：

- Tailwind v4 浅色主题变量与基础样式：[globals.css](apps/web/src/app/globals.css)。
- 布局与共用控件：`apps/web/src/components/layout/`、`apps/web/src/components/shadcn/`。图表用 `recharts`，图标用 `@tabler/icons-react`。

## 1. 视觉方向与主题变量

- **浅色主题与语义色**：全站已放开「固定灰度」限制，统一使用 [globals.css](apps/web/src/app/globals.css) 定义的浅色暖白底色、主色与图表/涨跌语义色变量（不跟随系统深色模式，暂不提供深色切换）。禁止在页面里硬编码十六进制或具名主题色，统一引用主题变量（主色底上的文字使用 `text-primary-foreground`）。视频、封面、头像保留原色。
- **信息层级**：沿用 Linear 导航层级与 Midday 留白。每个操作区只突出 1 个主按钮（高对比实底），同一标题或主按钮只出现一次。
- **状态表达**：不能只靠颜色区分状态，必须同时搭配文字或图标。发布状态为发布结果未确认时必须指向 `manual_review` 只读状态，禁止提供直接重发按钮。
- **数字与排版**：字体走 `system-ui, "Noto Sans SC", sans-serif`，数字、容量、时长与时间戳使用 `tabular-nums`；图标统一使用 `@tabler/icons-react`。

## 2. 卡片与交互原则

- **单功能单卡、不折叠**：每个功能与设置单独成卡，不合并多功能到同一张卡，不做卡片折叠或页内分区子跳转；克制嵌套（外层面板带 1px 细框与轻阴影 → 内层圆角子行无阴影）。
- **精简文案**：不加无用说明文字（如卡片标题下方的用途小字、重复小标题、只读常数提示、底部操作解释），只保留字段标签、必要占位提示和实际状态/错误反馈。
- **四态清晰**：首次加载用同形骨架（避免先闪空态或零值）；空态给可执行入口；筛选无结果保留条件并支持一键清除；部分失败只重试失败区块，指标不可用标「—」而真实零值显示 `0`。
- **表单与保存**：标签、输入、说明、错误依次排列，提交失败聚焦首个无效字段；校验复用 `packages/shared` Schema，错误按稳定 `code` 翻译；危险操作弹确认框写明对象与后果，默认焦点放取消。
- **浮层与焦点**：打开弹窗/抽屉时焦点移入当前层，按 `Esc` 逐层退出并返回触发控件。

### 工具栏与控件统一规范

- **下拉 / 筛选框宽度（3 档语义宽度）**：工具栏中的 `ChoiceField` / `SelectField` 只使用 `width` 档位（`compact` = `w-40` / 160px 用于平台、状态、排序、比例、星期等短选项；`default` = `w-52` / 208px 用于账号、分组、标签等中长/可搜索项；`wide` = `w-72` / 288px 用于日期范围）。表单与弹窗内不传 `width`，默认铺满列宽。禁止手写像素宽、`style={{ width }}` 或在宽屏下强制平分拉伸。
- **工具栏同高**：与下拉框、搜索框并排的工具栏操作按钮（管理账号分组、管理文件夹/标签、对比、日历翻周、导出 CSV 等）统一使用默认高度 `h-9`（36px），禁止混用 `size="sm"`（32px）。
- **图标与文字对齐**：工具栏下拉框与操作按钮不加装饰图标（仅保留搜索放大镜、警示、密码切换、翻页/下拉/关闭等功能图标）。纯操作按钮文字居中对齐（`justify-center`，删图标时同步移除多余左边距），下拉框文字左对齐。
- **业务弹窗两档宽度**：`OverlayPanel` 统一使用 `md`（`w-[min(32rem,90vw)]` / 512px）和 `lg`（`w-[min(48rem,90vw)]` / 768px）。

## 3. 参考与组件

- 交互与信息架构参考（**非项目依赖**）：[前端参考](docs/references/frontend.md)、[后端参考](docs/references/backend.md)。
- 复用[表单控件](apps/web/src/components/shadcn/editor-fields.tsx)、[工作台字段](apps/web/src/components/shadcn/workspace-fields.tsx)、[表单操作区](apps/web/src/components/shadcn/form-actions.tsx)和[工作台组件](apps/web/src/components/workspace/workspace-ui.tsx)。

## 4. 桌面布局与可访问性

- **基准视口**：全站仅适配桌面端 **1920 × 1080**（不做移动端/多断点），容器使用弹性宽度避免写死 `1920px`。只允许表格、标签等具名区域局部横滚，页面本身不得横滚。
- **键盘与对比度**：`Tab` / `Shift+Tab` 顺序可达，方向键切换标签；焦点环清晰可见（2px 实线环、2px 间隙）。正文对比度 ≥ 4.5∶1，控件边界与焦点环 ≥ 3∶1。
- **语言**：现阶段仅维护**简体中文**（保留 `next-intl` 底座与稳定错误码，暂停维护英文及语言切换入口；上线英文前再统一补译）。
- **验收入口**：样式与交互实现约定见[前端规范](apps/web/AGENTS.md)，验收口径见[验收口径](docs/verification/acceptance.md)，回归脚本见[测试与验收入口](docs/verification/overview.md)。
