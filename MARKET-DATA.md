# 公开行情来源与计价

积流使用公开 HTTPS GET 接口从用户设备直接读取。QuantSource 的公开接口文档允许浏览器或其他 HTTP 客户端调用，无需平台 API Key。使用限于读取和个人本地估值。仓库、部署产物及 Actions 日志没有打包行情数据或用户组合。没有发现允许积流公共再分发这些行情数据的许可。[公开接口说明](https://quantsource.cc/docs/getting-started/quickstart.html) · [调用常见问题](https://quantsource.cc/docs/guides/faq.html)

| 用途 | 获准使用的 QuantSource 公开接口 | 产品口径 |
| --- | --- | --- |
| 场内行情 | `stock_cn_a_history` | 人民币市场已结束交易日的未复权收盘价。供应方只给交易日便显示该日期。 |
| 沪深股票名称 | `stock_cn_info_sh_name_code`、`stock_cn_info_sz_name_code` | 固定公开交易所目录，在本机检索代码和名称。 |
| 人民币场外公募及 QDII | `fund_open_fund_info` | 仅请求 `unit_nav` 指标，转引披露单位净值，按净值日期展示。 |
| 场外基金名称 | `fund_rating_all` | 固定公开名录在本机检索，QDII 仍需确认属于人民币份额。 |

场内 ETF 以成交收盘价计价。几个常用品种的搜索名称来自交易所和管理人公开产品资料，价格仍向上表查询。份额折算后沿用先前总估值并标注，直至输入新手工价格或收到较折算日期更新的有效报价。基金的累计净值、盘中估值、每万份收益和外币净值均不用于人民币持仓市值。[股票接口字段](https://quantsource.cc/docs/data/stock_cn/stock_cn.html) · [基金接口字段](https://quantsource.cc/docs/data/fund/fund.html) · [上交所 510300 资料](https://www.sse.com.cn/assortment/fund/list/etfinfo/basic/index.shtml?FUNDID=510300) · [上交所 510880 资料](https://www.sse.com.cn/assortment/fund/list/etfinfo/basic/index.shtml?FUNDID=510880) · [嘉实基金公告](https://www.jsfund.cn/main/a/20260126/484070.shtml) · [国泰 513100](https://e.gtfund.com/etrade/Jijin/view/id/513100) · [博时 513500](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-06-26/513500_20260626_PDT5.pdf)

## 隐私与失败策略

浏览器只向行情源发送查询需要的公开证券代码、日期筛选或固定目录参数，供应方仍会看到正常网络连接信息。应用省略 Cookie、认证和来源页面。所有份额、成本、账户余额、交易、目标和备份保留在本机。只允许指定的接口路径和 GET，拒绝重定向。测试和上线检查使用公开测试代码和虚构账本。

联网打开或回到应用时检查更新。同一次刷新内相同公开代码只查询一次。只有通过校验的有效新值才替换本地估值。空值、错误币种、供应方失败、旧日期或超时不清掉最近有效数据。首次无行情时可手工录入；有未估值持仓的账户无法开启自动合计。免费来源通常会出现延迟、超时或覆盖缺口。手机离线时仍可录入价格和交易。货币基金每万份收益、外币份额和缺少可靠报价的品种保留手工估值。

## 选型和实测

AKShare 用于研究上游接口和字段差异。开源软件的许可不能替代原始数据授权。BaoStock 的程序接口、QuantSonar 免费版权限与跨域响应、Alpha Vantage 个人免费接口，以及交易所数据分发限制均已审阅。QuantSonar 浏览器跨域请求在固定入口未通过。Alpha Vantage 官方示例实际返回 A 股日终价格，但常规使用要个人 API Key。V1.1 选择已核验的无密钥直接读取方案。[AKShare 源码与许可](https://github.com/akfamily/akshare) · [QuantSonar 条款](https://quantsonar.com/terms) · [Alpha Vantage 正式文档](https://www.alphavantage.co/documentation/) · [交易所行情相关规定](https://www.sse.com.cn/lawandrules/regulations/csrcorder/c/10116605/files/0eaaf101f7054fac812123c9db064b85.pdf#page=15)

以正式入口发起真实公开查询，验证沪股、北交所 A 股、深圳 ETF、人民币场外基金与 QDII 返回的实际日期和字段。部分沪市 ETF、深市股票目录、场外基金目录样本会超时或返回上游错误，留有手工退路。重复查询和异常路径使用虚构数据测试，未存储任何真实个人持仓。

前期量化项目的重复取数与多来源核对显示，相同字段可能来源不一，网络成功也不代表内容有效。积流复用这些验证原则：标的、数据类型、交易日、币种和完整性均通过才入账，冲突或缺失不拼接，不回填成零。

## V1.2 目录、备用报价和公告

- 证券代码匹配可以独立于行情。场外公开基金目录中的可确认交易所 ETF 按场内组显示。已核实常见 ETF 名称保留离线匹配能力，515450 的全称与场内简称来自南方基金公告。目录可能限流或缺品种，保留按代码录入。[515450 产品资料](https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-11-27/515450_20261127_N6H9.pdf)
- 备用仅允许 `https://api.ashareapi.com/v1/quote` 通过单只公开代码直接查询。免费匿名端点支持直接读取，条款允许用于自己的应用和研究。使用响应中最近一条有日期的成交快照，拒绝降级、过期及无效数据。该端点不提供分钟级时间戳。前复权 K 线不用于估值。结果留在本机，公共网站只托管代码。[接口文档](https://ashareapi.com/en/endpoints/) · [服务条款](https://ashareapi.com/terms/)
- `stock_cn_history_dividend_detail` 提供可核验的股票公告日、登记日和除息日。派息实际到账和基准口径需核对公告及对账单，年度参考金额由用户录入已核对的每股或每份数据。已实测 600900 及 601991 的公告日期。场外基金和 ETF 自动派息覆盖未达到可靠上线条件。[个股分红接口](https://quantsource.cc/docs/data/stock_cn/stock_cn.html)
