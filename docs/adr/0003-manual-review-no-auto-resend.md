# 发布结果不明进入 manual_review，禁止自动重发

> 术语更新（2026-12-29）：标题保留历史用词；按 [GLOSSARY.md](../../GLOSSARY.md)，当前统一术语为“发布结果未确认（Manual Review）”。

发布提交阶段先持久化；外部调用超时、心跳失败、worker 崩溃或取消时，不自动重发，而是在租约到期后把发布目标转为只读的 `manual_review`，提醒用户到平台核对。发布 mutation activity 只允许一次尝试，避免重复发帖。

## Considered Options

- 自动重试发布：平台可能已接受请求，重试会重复发帖。
- 直接标记失败：平台可能已发布，会把成功误报为失败。

## Consequences

- `manual_review` 计入已用发布额度。
- 用户只能核对后重新发起新的发布目标，不能对未确认目标重提。
