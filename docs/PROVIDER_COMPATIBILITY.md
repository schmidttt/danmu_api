# 来源适配与剧集匹配维护指南

基线为 [生产提交 32e8892](https://github.com/schmidttt/danmu_api/commit/32e88922469c50283c874d020e6bae0f4d5a1ecd) 和 [上游 v1.23.0](https://github.com/huangxd-/danmu_api/commit/81c7bb17c7fb27c6f58a8236e7b0a8bd771fc719)。本次沿用原版本号与配置，按提交记录定制修订。

## 为什么这样拆

最近八次合并中，弹弹play 入口、红果和埋堆堆分别涉及五次、四次和三次冲突。逐函数比对后，平台评分、集号分组、跨季索引和年份判断与上游一致。继续让上游维护这些函数。下游独立维护额外的选集规则、来源特有的响应格式和缓存约束。旧入口负责把上下文与标准结果传给调用方。

| 后续改动 | 首先检查 | 需要守住的行为 |
| --- | --- | --- |
| 红果搜索卡片或游标变更 | `sources/hongguo-search.js` 和 `compat/providers/hongguo.js` | 原始页决定是否继续。整页都是合集时仍能翻页。保持首条有效记录、页数与条数上限 |
| 红果详情或缓存变更 | `sources/hongguo.js` 的两个详情解析函数、`compat/providers/hongguo.js` | 保留原集号、网页及 App 标识、未解析占位和五分钟有效期。迟到的残缺或较短目录不能覆盖刚完成的较长目录 |
| 埋堆堆响应字段变更 | `compat/providers/maiduidui.js` | 网页按 resultData、App 按 vodList 取项。类别由单条记录的 vodType 决定。原始空页和过滤后无正片分开处理 |
| 退避与通道变更 | `sources/maiduidui-web.js`、`utils/source-channels.js` | 未配置时仍只用网页。显式配置遵循用户顺序。网页请求相隔 1.5 秒，遇 403 或 429 冷却 90 秒，同渠道共享 |
| 选集与同名作品 | `compat/episode-selection.js`、`compat/episode-policy.js` 以及入口的 `hasRequestedSeries` | 先按平台筛选，同组优先正片，只有附加内容时允许回退。区分缺集、显式偏移、本地稀疏集号与 S00。AI 和普通匹配共用同剧判断 |
| 新的通用来源 | `sources/registry.js`、`compat/source-policy.js`、`compat/source-adapters.js` | 延迟创建，按需覆盖来源工厂。新增来源沿用现有能力校验，默认顺序、直连和合并能力分别核对 |

表中路径相对 `danmu_api/`。源的 HTTP 调用、凭据、请求构造和弹幕格式化仍由原有来源负责。共享工具只处理显式提供的输入与请求取消状态。没有增加运行依赖、存储表、缓存键或环境变量。

## 增加一个分页来源

分页策略由来源选择。数字页、偏移量或服务器返回的游标都可以作为 cursor。用以下形式将该源解析出的候选送入通用收集器。

```js
import { collectSearchPages } from '../compat/providers/search-pages.js';

export function searchCatalog(loadPage) {
  return collectSearchPages({
    first: 0, maxPages: 4, limit: 20,
    keyOf: row => row.id,
    load: async cursor => {
      const page = await loadPage(cursor);
      return {
        items: page.rows.filter(row => row?.id && row.name),
        next: page.hasMore ? page.nextCursor : null,
      };
    },
  });
}
```

- `items` 为当前页已转换的记录。`next` 为下一页游标，结束时填 `null`。游标 0 有效。收集器按首条保留，对读取页数和返回条数分别设限。
- 需要按通道限流时，在模块级创建一个 `createSearchGate({ intervalMs, cooldownMs, isLimited })`，再向它传入发请求的函数。冷却期返回 `null`，普通失败传递给调用方。每个通道单独建队列。限流范围是单个运行实例，多个云实例之间没有分布式锁。
- 保留原来配置项、原始请求格式和对外 ID。仅当上游实现确实需要额外行为时，在工厂替换表中注册适配器。只改网页响应时无需改弹幕下载、播放器或全局调度。
- 先用去除凭据的响应样例测试解析，再通过注册后的真实类检查通道顺序、请求次数、失败与恢复。动态测试不依赖真实 DNS 或第三方账号。

## 同步与验收

在 `scripts/sync/impact.mjs` 中为有下游差异的来源登记匹配路径、对应模块和测试文件。检查报告根据改动和冲突给出复核建议。未登记的来源仍运行完整 CI。建议不会改变合并结论，也不会直接执行上游命令。

```sh
# 从仓库根目录执行。先按项目锁文件安装依赖
npm ci
node --test scripts/sync/*.test.mjs
node --test --test-concurrency=1 danmu_api/tests/compat/*.test.js danmu_api/tests/apis/match-regression.test.js
npm test
npm run build-forward-widget
node --test forward/bundle-smoke.test.js
```

固定种子回归沿用原有 3,000 组预期，检查完整响应以及搜索、详情、AI 和真实网络调用次数。另测整页合集、混合目录缺集、并发乱序、取消后写入、通道冷却隔离和旧版数据形状。保持旧基准，禁止用改动后的输出刷新预期来消除差异。

对于上游主动修改同一业务函数的情况，仍需核对新语义。若上游已提供等价实现，先让同一套测试覆盖原生来源，再撤销工厂替换或对应策略。回退时可整体撤销本次 PR，沿用原数据和配置。
