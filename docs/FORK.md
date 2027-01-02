# schmidttt 维护版

本仓库跟踪 [上游主分支](https://github.com/huangxd-/danmu_api)，版本号沿用上游。各项差异与回退方式见[补丁清单](../DOWNSTREAM_PATCHES.md)。

## 部署与验证

- 请设置独立、随机的用户令牌和管理员令牌。示例地址为 `https://example.org/your-generated-token/api/v2/search/anime?keyword=生万物`。请替换域名和令牌，分享日志时隐藏完整请求地址。
- 主源顺序由 `SOURCE_ORDER` 控制，主源找不到结果时再尝试 `SOURCE_FALLBACK_ORDER`，已查过的源会跳过。用 `none` 关闭兜底。Loon 的已保存配置和显式参数仍然优先。
- 运行 `npm ci` 后用 `npm test` 串行执行上游、下游与搜索回归，避免并发操作共享缓存。另用 `node --test scripts/sync/*.test.mjs` 测试同步流程。
- 配置项顺序与实际运行值由 [配置速查](defaults.env.example)、[部署示例](../config/.env.example) 和回归测试核对。上游通用说明中的默认值如有差异，以本仓库的配置速查为准。

## 搜索可靠性补丁

服务端多源检索及跨季扩展使用 `SEARCH_TIMEOUT_MS` 时间预算，默认 18000 毫秒（可配置范围 1000–60000）。配置兜底源时，主搜索最多使用一半预算，其余时间留给必要的兜底；正常请求仍按原源顺序合并结果，不提前截断已经正常运行的快速搜索。超过预算后取消慢源，保留已完成源；不完整搜索不写入完整搜索缓存，也不能覆盖原收藏。

这不是整个播放器请求的硬性时限：缓存持久化、自动匹配的多次搜索及客户端网络耗时不在该单次检索预算内。Forward 的异步上下文兼容层不支持安全隔离，保留原源调度，仅应用完整 HTTP 响应读取超时修复。诊断证据、适用边界和预览验收见 [搜索可靠性审查](../SEARCH_RELIABILITY.md)。

### v1.21.1 更新兼容说明

完整审查见 [本轮更新记录](../UPSTREAM_REVIEW_v1.21.1.md)。本地弹幕上传、编辑与批量管理用于 Node/Docker 或配置了 Redis 的云端服务；独立 Forward 插件无法直接访问服务器保存的文件，本轮构建保持在线弹幕源可用。未配置 Redis 的云端会跳过本地资源查询。
