# 平台接入与验收边界

[平台适配器](#平台适配器)供 API 和 Worker 共用。API 处理授权、提交校验和平台回调，Worker 负责发布与同步及媒体探测。投递与幂等按 Temporal 任务验收矩阵检查。

平台审核、真实授权、配额和部署须[单独验收](../verification/overview.md)。缺少平台要求的交互或用户明确同意时，服务端不得代选、代确认或提交发布。

## 平台适配器

[平台包](../../packages/platforms/package.json)使用 fetch 和 Google SDK。[统一入口](../../packages/platforms/src/index.ts)已导出授权适配器、发布和作品指标方法。按[包依赖边界](overview.md)在包内按平台拆分协议实现，供 API 和 Worker 复用。

| 职责       | TikTok                                                                                                              | YouTube                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 客户端     | [官方 REST API](https://developers.tiktok.com/docs/en/display-api-get-started)、原生 fetch 和 Zod，不引入非官方 SDK | [Google 官方 Node.js SDK](https://github.com/googleapis/google-api-nodejs-client) 的 `googleapis`，仅服务端加载，精确锁版并更新锁文件 |
| 授权与数据 | 普通授权、账号、公开作品                                                                                            | Data API v3 和 Analytics API v2，分别处理频道作品和分析报表                                                                           |
| 发布与回调 | Direct Post、发布状态，发布事件验签                                                                                 | 视频上传、状态查询与封面设置，频道推送与续订                                                                                          |

客户端统一设置请求超时与取消，校验响应，把限流、授权失效和协议错误映射为共享错误码。仅对能安全重复的请求做有界退避，避免 SDK 和任务层叠加重试。平台分片推送保持单一实现，验证流式传输、内存上限、超时及发布结果未确认时的只读处理。请求统计见调用量与配额。

平台包只处理协议和参数映射。API 与 Worker 负责账号归属、加密凭据读写、并发刷新协调、事务和任务幂等。SDK 不另管令牌存储。OpenAI 和 S3 沿用现有官方 SDK，不新增微服务、独立监控系统或第二套队列。

## FFmpeg 和 ffprobe

[Worker 镜像](../../deploy/Dockerfile)固定安装 [FFmpeg](https://ffmpeg.org/ffmpeg.html) 与 ffprobe。ffprobe 检测时长、分辨率和编码信息，FFmpeg 为素材提取封面帧，也可按 YouTube 发布目标指定的时间提取 JPEG。保留浏览器即时预览，实际写入条件见封面记账。不扩展为视频转码、压缩、剪辑、修复或独立损坏检测。

[媒体工具](../../apps/worker/src/video-tools.ts)通过随机本机地址按 Range 读取对象。每次探测或取帧设置 25 秒超时，限制协议、封装、单次内存分配、线程数和输出大小。单次分配限制不等同进程总内存限制。待验证发行包许可证、生产镜像、尾部索引 MP4、旋转、异常输入及大素材峰值内存。

## 账号与历史作品

```mermaid
flowchart TD
    A[确认申请权限] --> B[发起平台 OAuth]
    B --> C{回调与当前会话匹配}
    C -->|否| D[拒绝绑定]
    C -->|是| E[交换凭据并读取平台身份]
    E --> F{首次绑定或重新授权}
    F -->|首次绑定| G[检查账号归属与连接限额]
    F -->|重新授权| H{与原平台账号一致}
    H -->|否| D
    H -->|是| I[更新凭据并保留启停状态]
    G -->|通过| J[保存新账号与授权]
    J --> K[检查同步条件]
    I --> K
```

按账号与平台分析接入 TikTok 普通授权与 YouTube 频道和报表。真实平台的部分授权、撤权时效和历史覆盖按最小联调样本核对。

[平台状态摘要](../../apps/web/src/components/overview/dashboard-panels.tsx)按[账号授权状态](../../apps/api/src/modules/overview/dashboard.ts)显示已授权且启用的平台数；绑定成功不能证明平台此刻在线。

## 发布权限与封面

**上线验收条件**　上线前核验 TikTok Direct Post、YouTube 上传所需的应用权限和频道资格。运行时按授权、目标平台账号可用选项和具体作品状态处理。缺少必要条件时明确阻断对应动作，不静默降级。按发布状态机区分平台接受、处理完成和公开，发布结果未确认时进入只读状态。

[未审核 TikTok 客户端](https://developers.tiktok.com/docs/en/content-posting-api-get-started)只用于允许的测试。[YouTube 更新记录](https://developers.google.com/youtube/data/revision_history)用于核对 `videos.insert` 的项目限制。上线前对照当期官方要求逐项核验真实获批应用的授权记录、用户操作、请求映射、结果回查和撤权路径。测试上传成功不能证明正式公开可用。

**TikTok 表单。** [Direct Post 指南](https://developers.tiktok.com/docs/en/content-sharing-guidelines)要求面向广泛用户，纯内部代发工具不符合该用途。[当前适配器](../../packages/platforms/src/publishing.ts)仅支持视频直发（不接入收件箱草稿模式及图文/Business API 扩展字段），在发布前和执行时读取 creator_info。发布页渲染及切换目标时通过后端按归属读取最新信息，展示昵称，检查能否发帖和视频时长。与本地 Postiz 对齐，新建表单默认公开、允许评论默认开启，合拍、拼接、AI 声明、商业披露、自有品牌与付费合作默认关闭（后端未指定 `is_aigc`、`brand_organic_toggle`、`brand_content_toggle` 时明确传 `false`，文案与话题拼接为空时省略 `title`）。选中账号后复核权限，平台禁用项不可选；缺少可见性或不在账号允许范围内时阻断并提示，禁止静默回退公开或重新发送。

- TikTok 根据[创作者信息](https://developers.tiktok.com/docs/en/content-posting-api-reference-query-creator-info)逐目标校验。商业披露默认关闭，打开后须选自有品牌或第三方品牌，可多选。第三方品牌只允许公开或互关好友。勾选品牌或合作后展示官方音乐使用确认及适用的品牌内容政策链接（无单独必勾框）。不得叠加推广水印。提示处理可能延迟，提供状态查询。
- YouTube 按[最低功能要求](https://developers.google.com/youtube/terms/required-minimum-functionality)允许独立选择或取消平台、编辑标题和描述、选择公开、私密或不公开列出。校验标题最多 100 字符、描述最多 5000 个 UTF-8 字节及禁用字符。按[视频资源字段](https://developers.google.com/youtube/v3/docs/videos)核对儿童受众、合成内容等适用声明，保留用户最终选择。仅对用户选中的频道执行。默认公开、面向儿童默认否、通知订阅者与允许嵌入默认开、AI 合成声明默认关，分类、付费推广和语言默认留空；`videos.insert` 省略未指定的可选字段及空标签，`containsSyntheticMedia` 仅在勾选时传 `true`。
- 两平台单条、跨平台双发（同一素材单次发布每平台最多选 1 个平台账号，禁止同平台多选）与排期发布均校验用户确认的目标、内容版本、可见性及声明。提交后变更须重新确认。验收包括拒绝授权、权限缩减、过期、平台拒绝、已接受但未公开及重复通知。按发布完成与公开确认核对回执丢失和公开作品 ID 延迟返回。

[封面预览组件](../../apps/web/src/components/publish/cover-picker.tsx)只在本地文件预览时取单个预览帧作海报、已有素材用缩略图作海报；[cover-upload.ts](../../apps/web/src/components/publish/cover-upload.ts) 的 `applyCover` 只在清空或更换素材时重置封面参数。当前 Web 没有选帧或封面上传前端入口；封面上传接口（`POST /api/publish/covers/presign` 与 `/complete`，见 [PublishCoversController](../../apps/api/src/modules/media/publish-covers.controller.ts)）与 [Worker 封面任务](../../apps/worker/src/youtube-cover.ts)已实现，由 API 集成与代理验证覆盖，与[测试与验收入口](../verification/overview.md)批次 3 的已知边界一致。[素材自动缩略图](../../packages/shared/src/workspace.ts)限制长边 640、体积 256 KiB，可能为 WebP。缩略图与发布封面各自保留，发布封面按目标另存。

| 目标         | 参数与数据流                                                                                                                                                                                                                                                                                                        | 失败处理                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TikTok 素材  | 选帧时间以毫秒写入目标平台参数（当前 Web 无选帧入口，提交校验与任务处理已支持）。提交时校验素材关联、整数范围和已知时长。在[素材初始化](../../packages/platforms/src/publishing.ts)传 [video_cover_timestamp_ms](https://developers.tiktok.com/docs/en/content-posting-api-reference-direct-post)。无显式选择时省略 | 素材 Direct Post 此参数仅指定帧。独立图片不提供提交选项。换素材清空旧选帧，预览图与实际关键帧可能不同                                                             |
| YouTube 素材 | Worker 按目标选帧时间从原素材重新生成 JPEG，或使用自定义 JPEG/PNG 封面（当前 Web 无选帧或上传入口，API 与 Worker 已实现）。拿到稳定作品 ID 后独立执行 [thumbnails.set](https://developers.google.com/youtube/data/reference/rest/v3/thumbnails/set)，现有 youtube.upload 在允许范围内                               | 先验证[频道资格与作品类型](https://support.google.com/youtube/answer/72431?hl=en)，普通作品与 Shorts 分测。失败保留作品状态，仅重试同一封面版本，禁止重新上传素材 |

YouTube 自定义封面限制为 2 MiB，便于控制内存和覆盖受限类别；Worker 仅对该有界封面整文件读入内存，其他素材保持流式读取（见 [apps/worker/AGENTS.md](../../apps/worker/AGENTS.md)）。预签名直传前校验单文件和总容量，确认时校验大小、文件签名与尺寸。通过存储池独立分配存储节点、预占用量并回收。每次替换生成新封面 ID。多个发布目标共享同一对象只计一次，解除最后一个活跃引用后按清理规则回收。上传未完成、封面被替换、用户删除和任务并发必须覆盖测试。

## 总览与数据分析

按指标口径分别展示账号快照、作品累计值和区间报表。最新平台资料随账号切换，核对时使用账号列表响应，不用历史快照。按页面规则核对空状态、账号排行与作品导出。

| 项目         | 数据来源                                                                                                                   | 边界与验收                                                                                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 作品发布时间 | 在[作品摘要](../../apps/api/src/modules/overview/videos.ts)区分平台发布时间和本站确认公开时间，排行、详情和 CSV 均标注来源 | 缺值留空，站外作品不生成本站确认时间。排行继续按区间内采集的作品筛选，发布时间不改变入榜条件 |

总览首页保留顶部平台状态摘要与无账号引导（`platformService` 仅返回 `configured` 与 `active`）；原「平台授权与同步」卡片与站内用量展示已移除。

## 联调与放行

按浏览器清单复测主题配色、简体中文、桌面布局、键盘和失败恢复。核对跨用户访问、权限不足、真实零值、部分指标不可用、UTC 跨日、太平洋夏令时、重复投递和过期清理。

记录获批范围、脱敏响应字段、样本日期、平台核对结果和失败回退。没有实测证据的能力保持关闭或明确提示。停止新采集时保持基本发布、轮询和清理可运行。已被平台接受的任务不得因关闭扩展功能而重发。
