# 积流 V1.2.1 · 私人财富管理与目标助手

用户入口见 [开始使用.md](开始使用.md)。维护约束见 [AGENTS.md](AGENTS.md)。[版本记录](CHANGELOG.md) 与 [最终验收](TEST-RESULTS.md) 随包保存。

积流提供财富、目标、投资、收入分配、GPT 协作和备份功能。手机正式入口采用固定可信 HTTPS。GitHub Pages 只分发公开应用文件和应用更新。投资估值可直读审核过的公开行情或基金净值。财务数据存于浏览器 IndexedDB，金额计算和备份在本机处理。发布、固定入口、防误发和回滚见 [DEPLOY.md](DEPLOY.md)。Windows 回环离线版保留为备用。

## 选型与许可证核实

| 候选 | 用途与核实结果 |
|---|---|
| Actual Budget | MIT。调研其本地优先数据和可选同步设计。积流沿用设备内账本思路，用户的日常入口围绕余额更新和目标推进。[仓库与许可证](https://github.com/actualbudget/actual/blob/master/LICENSE.txt) |
| Firefly III | AGPL-3.0-or-later。调研其区分转账、支出、收入的账务模型。积流保留批量余额工作流，资金流只在有依据时标记。[仓库许可证元数据](https://github.com/firefly-iii/firefly-iii/blob/main/composer.json) |
| Workbox | MIT。适用于复杂 Service Worker 管理。积流只缓存固定外壳和文件指纹，直接使用浏览器接口。[许可证](https://github.com/GoogleChrome/workbox/blob/main/LICENSE) |
| idb | ISC。IndexedDB Promise 封装。积流只有一个账本存储及带修订检查的写入事务，使用原生 IndexedDB。[仓库元数据](https://github.com/jakearchibald/idb/blob/main/package.json) |
| Playwright | Apache-2.0。调研浏览器回归方案。积流随包附带针对系统 Edge 的无第三方依赖脚本。[许可证](https://github.com/microsoft/playwright/blob/main/LICENSE) |

以上项目用于调研和开发测试。运行时使用静态 HTML、ES Modules、原生 IndexedDB 和 Service Worker。手机走可信 HTTPS，Windows 备用包通过 .NET Framework 的回环入口运行。仓库发布工作流只暂存应用公共资产。正常访问时，GitHub Pages 会处理提供网页所需的连接信息，积流没有财务数据上传、遥测、外部字体或付费 API。行情读取限定在经审查的公开接口。[GitHub Pages 访问日志说明](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [PWA 安全上下文](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Tutorials/CycleTracker/Secure_connection)

## 财务与历史口径

- 投资账户可明确改用持仓计价。余额等于本机录入的实际未投资现金与所登记持仓市值之和。留在手填模式的原有账户继续沿用手填总额。价格刷新不作为新增收入。收盘价、披露单位净值、手工估值和折算前保留值分别显示。数据来源与作业边界见 [行情文档](MARKET-DATA.md)。

- 金额使用整数分。净资产 = 各类资产 − 剩余负债。资金用途决定聚合和分配，账户种类用于辨识现金、银行、理财、基金或股票等品类。资产配置占比以资产总额为分母。
- 更新余额时保存全量账户快照。后续标记收入或支出时，只确认明示金额。剩余差额保留为待核对。期初录入和双端账户转移分别统计；偿还贷款本金同时减少现金和负债。已完成转账才使用双端入口。
- 投资区间盈亏 = 期末市值 − 期初市值 − 外部净流入。市值范围包含账户内现金。到账后留在投资账户的分红包含在市值；转出到现金账户时计入投资账户净转出。首页累计盈亏只汇总已核对的区间，剩余项目留待核对。持仓分析采用手工估值，同名投资会合并，基金底层的重叠和外币风险仍需要人工识别。
- 还债目标以创建时全部待偿本金为基准。金额目标一旦设定月推进额，预计到月，按线性推进计算；期限和首次达成另记。首页根据剩余任务、单月推进量、期望日期和优先标识推荐下一步。成就封存达到时的门槛、名称和时间。
- 工资、补发、奖金可分拆，也可整笔录入。计入现金的金额从既有日常现金中扣除再分配，避免同一笔钱既被当作已有余量又被当作收入。已计入部分超出现有现金时差额待确认。同日同额的实际收入也会提示重新核对入账口径。与已保存收入计划逻辑重复时，先核对收款标识。当日独立同额收入要有不同标识。
- 分配优先满足常规生活支出、90 天额外用款和近期最低债务还款，再按可用资金比较应急储备、高成本债务和财富目标。一次性收入仅用其实际部分增加生活缓冲。按照用户填的风险偏好和目标比例测算投资缺口。按场景展示分配金额有差异的方案。关键余额缺核对日期或超过 45 天时，提示先复核。默认 3 个月应急目标和 8% 高成本阈值是可编辑参数。应急与不规律收入设计参考现金流和一次性收入规划原则。[CFPB 应急储备说明](https://www.consumerfinance.gov/an-essential-guide-to-building-an-emergency-fund/) · [SEC 一次性收入问题清单](https://www.investor.gov/additional-resources/spotlight/lump-sum-payouts-questions-1)
- GPT 预览默认使用账户、持仓和目标代号。可选增加历史细节。自由文本、金额及类别依然可能暴露身份或财务信息，由用户核对后复制。账本首次打开为空。演示场景全为虚构，真实财务信息由用户维护。

## 开发、测试和发布

```powershell
node --test tests/*.test.mjs
$env:JILIU_DATA_BROWSER_DIR = '<数据测试临时目录>'
node --test tests/data.test.mjs
node tests/browser.mjs '<端到端测试临时目录>'
node tests/upgrade.mjs '<升级测试临时目录>' '<上一正式版的 app 目录>'
powershell -NoProfile -ExecutionPolicy RemoteSigned -File tools/Build-Launcher.ps1
powershell -NoProfile -ExecutionPolicy RemoteSigned -File tests/phone-certificate.ps1 -Directory '<TLS 测试临时目录>'
node tools/build-shell.mjs 1.2.1
node tools/build-shell.mjs 1.2.1 --check
```

Windows 回环和 Edge 兼容回归在含 Windows 启动器的本地开发包运行。`JILIU_EDGE` 可指定 Edge 位置。C# 启动器和证书源码及其测试属于旧 Windows 和局域网备用入口。正式 iPhone 入口使用公开托管提供的 HTTPS，正式发布请使用 `tools/stage-pages.mjs` 输出的受审查静态目录，保留相对资源路径和标准 JavaScript MIME。更改外壳文件后重建指纹清单，发布前检查文件完整性。

IndexedDB 数据库名称 `jiliu-wealth`、对象存储 `journal`、记录键 `state` 保持不变。账本结构版本为 5，支持读取旧版本 1、2、3、4。通知、账单、分红及生活目标可通过原完整 JSON 备份恢复。读取旧账本时先在内存迁移，首次成功保存时以单笔事务落盘。恢复是显式覆盖，也使用本机修订号检查。浏览器的严格持久化是写入提示，应用可请求浏览器保留存储，并通过用户备份应对清理或回收。[IndexedDB 持久化语义](https://www.w3.org/TR/IndexedDB-3/#dom-idbtransactiondurability-strict) · [WebKit 存储政策](https://webkit.org/blog/14403/updates-to-storage-policy/)

- [iPhone 通知采集与账单导入](通知与账单.md)
