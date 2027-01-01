# 积流发布和回滚

## 正式入口登记

| 项目 | 正式配置 |
| --- | --- |
| GitHub Free 专用组织 | `jiliu-ledger` |
| 唯一公开源代码仓库 | `jiliu-ledger/jiliu-ledger.github.io` |
| 唯一正式访问地址 | `https://jiliu-ledger.github.io/` |
| 正式部署环境 | `github-pages` |
| `JILIU_CANONICAL_URL` | `https://jiliu-ledger.github.io/` |
| V1.0.1 首次成功部署 | `84ef005ea16ce3ae8379d1307a30c1b7d33c70e4` |
| V1.0.2 升级基线 | `70c7e0514d99fa87256b0db44afb43cfe7e5d141` |

首次公开发布已授权并完成，见 [首发部署记录](https://github.com/jiliu-ledger/jiliu-ledger.github.io/actions/runs/47774943726)。主机只托管积流。浏览器按协议、主机和端口隔离数据，共享主机上的不同路径会共享 IndexedDB，因此禁止在同一个正式来源放其他项目。[GitHub Pages 站点地址规则](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages) · [IndexedDB 同源范围](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API/Basic_Terminology)

## 首次发布，由维护者执行

1. 用已连接的 GitHub 账户创建专用 GitHub Free 组织与公开仓库。配置 Pages 的发布源为 **GitHub Actions**，检查正式 URL 后再写入仓库变量 `JILIU_CANONICAL_URL`，启用 HTTPS。仅将通过审核的发布源代码提交到 `main`。源代码仓库和静态站点都是公开的。仓库包含公开应用文件、测试、发布工具与文档，完全排除本机 Windows 程序、财务备份、浏览器配置、密钥和证书。[GitHub Actions 发布源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub Pages HTTPS](https://docs.github.com/en/pages/getting-started-with-github-pages/securing-your-github-pages-site-with-https)
2. 验证 Actions 测试、构建和 `github-pages` 环境部署成功。验证线上 HTTPS 根路径、清单、Service Worker、资源 MIME、离线重开和更新检查，使用独立档案和虚构记录。配置 `main` 的保护规则，要求 CI 绿灯后合并。登记准确固定网址并保留第一份已验证发布标签 `v1.0.1`。
3. 只把已可访问的正式网址和 [三步手机说明](开始使用.md) 交给用户。若旧入口有数据，明确旧账本仍在原入口，需用 JSON 转移到新来源一次。

## 后续发布

维护者在同仓库修改源码。检查变更、构建指纹并提交。GitHub Actions 对 PR 和 `main` 自动测试，以最近一次正式部署的完整源码提交作为实际升级基线。仅 `main` 的通过版本部署到原地址。网页更新只切换应用外壳，继续读同一个账本。线上文件校验成功后记录部署提交、工作流和简短版本说明，使用发布标签标记该提交。

## 需要回滚程序时

使用最近一个运行稳定的标签。创建修复分支，从该标签还原需要回滚的应用逻辑，保留当前账本读取、写入、校验、迁移及相关兼容代码。指定比当前线上更高的新维护版本号，重建应用指纹，在旧账本和当前正式账本结构上通过测试后合并和部署。以修复版的正常更新通知交付，保持同一网址和图标。这种方式允许回滚界面或业务行为，并保留新版本已经写入的账本数据。若旧业务与新数据结构不兼容，先做最小适配或前向修复再发布。

持续固定依赖该组织、仓库和托管配置。Windows 离线备用包单独保留。行情直读与静态应用发布相互独立，见 [行情文档](MARKET-DATA.md)。网站恢复、重新部署或程序回滚都不应提示用户清站点数据。月度或换机独立备份由用户在本机保存。

## 从 V1.3 开始准备同源识图资源

在干净检出目录、离线备用版打包和未来使用此版本作为升级基线时，先运行以下命令。锁定的 npm 包仅在构建时读取，运行时使用同源文件，不访问包仓库。发布清单对每个资源做字节校验。

```sh
npm ci --prefix tools/ocr --ignore-scripts --no-audit --no-fund
node tools/ocr/prepare.mjs
node tools/build-shell.mjs 1.3.0 --check
```

更改版本时同步工作流中的校验版本。安装简体中文字体后可将 JILIU_OCR_CJK_TEST 设为 1，在浏览器回归中用离线生成的虚构截图覆盖实际识图路径。
