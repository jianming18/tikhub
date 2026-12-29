# Issue tracker：本地 Markdown

本仓库的 issue 和 spec 以 markdown 文件形式放在 `.scratch/` 下。

## 约定

- 每个功能一个目录：`.scratch/<feature-slug>/`
- spec 是 `.scratch/<feature-slug>/spec.md`
- 实现 issue 一个 ticket 一个文件：`.scratch/<feature-slug>/issues/<NN>-<slug>.md`，从 `01` 开始编号，不要合并成单个 tickets 文件
- Triage 状态写在每个 issue 文件靠上的 `Status:` 行（角色字符串见 `triage-labels.md`）
- 评论和对话历史追加到文件末尾的 `## Comments` 标题下

## 当技能要求「发布到 issue tracker」时

在 `.scratch/<feature-slug>/` 下新建文件（目录不存在就创建）。

## 当技能要求「获取相关 ticket」时

读取对应路径的文件。用户通常会直接给出路径或 issue 编号。

## Wayfinding 操作

供 `/wayfinder` 使用。**map** 是一个文件，每个 ticket 对应一个 **child** 文件。

- **Map**：`.scratch/<effort>/map.md`（Notes / Decisions-so-far / Fog 正文）。
- **Child ticket**：`.scratch/<effort>/issues/NN-<slug>.md`，从 `01` 开始编号，正文写问题。`Type:` 行记录 ticket 类型（`research`/`prototype`/`grilling`/`task`）；`Status:` 行记录 `claimed`/`resolved`。
- **Blocking**：靠上的 `Blocked by: NN, NN` 行。列出的文件全部 `resolved` 后该 ticket 才算 unblocked。
- **Frontier**：扫描 `.scratch/<effort>/issues/` 中未关闭、无阻塞、未认领的文件；编号最小者优先。
- **Claim**：把 `Status:` 设为 `claimed` 并保存，然后才开始工作。
- **Resolve**：在 `## Answer` 标题下追加答案，把 `Status:` 设为 `resolved`，然后在 `map.md` 的 `## Decisions so far` 标题下加一条上下文指针（要点 + 链接）。
