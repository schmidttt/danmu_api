# v1.22.2 上游更新审查

2026-12-06（北京时间）。从正式基线 v1.22.1（`61dba82`）合入 `188fbbb..bf5e8d1` 的 20 个上游提交，涉及 47 个路径。

## 同步失败与合并结果

[Fork Sync 运行](https://github.com/schmidttt/danmu_api/actions/runs/47597527104) 在 README、示例配置、弹幕接口、源注册表及其测试、HTTP 工具共六处冲突时停止。候选分支解决这些冲突，保留同步流程的冲突保护。

- 匹配采用有证据支持的绝对集号换算，并探测同集其他来源是否有弹幕。保留剧集过滤、分年分季缓存、收藏兼容、搜索预算和不完整搜索的写入保护。
- 弹幕缓存按偏移配置区分。恢复匹配读取相同的缓存键，诊断中的 URL 在显示前遮蔽凭据。保留 10 ms 去重、原生颜色和红果合集。
- Lanerc 和 5dm 支持手动配置、分片和多源合并，沿用惰性源注册表。主源顺序和兜底默认值维持下游设定。
- AI 连通性检查在后台合并同配置的请求，并限制失败重试。HTTP 探测保留下游取消信号和响应读取时限。
- ASS 输出使用上游兼容补丁，补齐下游 npm 锁文件。B 站 XML 回归覆盖整秒及带小数的合法时间戳。部署配置、管理接口权限和本地弹幕存储沿用现有设置。

## 验证与回滚

验证完整 Node 回归、独立 Forward 构建、Rex JavaScriptCore 离线运行、原生 amd64 和 arm64 Docker 与实际 Vercel 预览。发布后核对生产版本、配置、匿名访问边界、公开 Raw 文件及 Fork Sync。

回滚点为 v1.22.1 的 [Vercel 部署](https://vercel.com/genn3/danmu-api/6GxiSHz13XmSdF7WX8j1Qsaet34Y)，对应 GitHub deployment `8155816087`。需要回滚时先恢复该部署，再通过 revert PR 回退代码。

## 同版后续补丁

发布后 Fork Sync 检测到上游 [`c1c8f4d`](https://github.com/huangxd-/danmu_api/commit/c1c8f4d55f3f2148f4cb9e31f844eed82f419039)。同版本补丁加入 S00 特别篇、Emby 文件名、收藏及本地特别篇兼容，涉及 23 个上游路径。合并保留按剧名、年份和季集约束的 AI 匹配，以及仅记录作品标识与集数的兜底日志。回滚到补丁前的 v1.22.2 [Vercel 部署](https://vercel.com/genn3/danmu-api/GidXdgKg28QJhbgGYGCdSy6mvuS2) 可单独撤回这笔补丁。
