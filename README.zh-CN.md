# Local PDF to Word

[English](README.md) · [转换演示](docs/DEMO.md) · [验证范围](docs/VALIDATION.md) · [发布说明](docs/RELEASE.md)

在自己的电脑上把 PDF 转成可编辑 DOCX。用浏览器打开单个 HTML 文件，断网也能处理原生 PDF 和印刷扫描件。工具内置**简体中文和英文 OCR**，转换无需上传文件、注册账号、配置 API 密钥或启动服务器。

**[下载离线版 · HTML，13.9 MB](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/Local-PDF-to-Word.html)** · [SHA-256 校验清单](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/SHA256SUMS.txt) · [全部测试版文件](https://github.com/A-Singleman/local-pdf-to-word/releases/tag/v0.1.0-beta.1)

保存 HTML 文件后用浏览器打开即可。仓库根目录的 `index.html` 是构建模板。

**v0.1.0-beta.1** · A_Singleman · 维护者 A-Singleman

![中文界面，默认选中智能转换](docs/images/home.png)

## 快速开始

1. 下载 [Local-PDF-to-Word.html](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/Local-PDF-to-Word.html)，或按下方步骤自行构建。核对 SHA-256 后，用支持 JavaScript、WebAssembly 和文件下载的新版桌面浏览器打开。
2. 选择或拖入一份 PDF。页面初始选中**智能转换**，更换文件会保留当前模式。
3. 点击**转换并下载 Word**。遇到加密 PDF，只有获得授权后才输入打开密码。输出的 **DOCX 不继承密码保护**。
4. 查看逐页转换提示，核对黄色标记、姓名、日期、金额、插图和分页。未标黄的内容也可能出错。

**处理敏感文件时，请先选择“仅识别可见内容”。** 智能转换可能漏检隐藏文字，转换无法保证脱敏。分享前请使用专门工具安全移除机密信息。

| 模式 | 适用文档 | 输出及取舍 |
| --- | --- | --- |
| 智能转换 | 日常 PDF、原生与扫描混排文件 | 尽可能保留原生文字、支持的图片与简单有框表格。扫描页和存疑页自动 OCR，内嵌字体也可能触发识别。 |
| 仅识别可见内容 | 有遮挡、异常文字层或敏感信息的文件 | 只识别渲染画面，不从原文字层回填。较慢，可能误识别或遗漏插图。 |
| 保留页面外观 | 需要对照原版面 | 每页保存为图片，页内文字不可直接编辑。大页面可能缩放。 |

## 从扫描件到可编辑表格

左边是虚构采购单的扫描图，右边是 LibreOffice 渲染的实际 DOCX。智能转换生成了 **1 张 5 行 4 列的 Word 表格**，合计 369。金额按原值写入，修改数量不会自动重算。黄色标记提示需要复核的字段。

![扫描原件与实际转换表格对照](docs/images/compare.png)

可用随附的虚构样本[复现演示](docs/DEMO.md)。工具适合印刷文字、轻微歪斜的扫描件和简单网格表。手写、印章、低对比度、特殊字体、合并单元格、双栏和复杂版面容易出错。文字识别不足时可能保留页面图片，引擎出错时可能中止。长文档可能超出浏览器内存。

## 本地处理的边界

PDF 解析、画面渲染、OCR 和 DOCX 生成均在浏览器中进行。离线文件内置模型和工作线程。访问托管页面可能留下访问日志，浏览器扩展、本地历史、下载目录云同步及设备安全也会影响隐私。工具可能保存界面语言偏好。**取消转换**会保留选中文件以便重试，**清空**会释放选择并撤销旧下载链接，无法删除已下载文件或保证彻底擦除内存。详见[安全说明](SECURITY.md)。

## 从源码构建

使用 Node.js 24.22.3 和 npm 11.19.1，在解压后的项目根目录执行以下命令。首次安装需访问依赖仓库或使用完整缓存。`.npmrc` 已禁用安装脚本。

```sh
npm ci
npm run build
npm run verify
```

直接打开 `dist/Local-PDF-to-Word.html`。根目录 `index.html` 是构建模板。若要验证网页版，可用 Python 3 在本机启动服务。

```sh
python -m http.server 8765 --bind 127.0.0.1 --directory dist/site
```

访问 `http://127.0.0.1:8765/tools/pdf-to-word/`。网页产物只覆盖这个子目录，更新时请保留网站其他内容。两版共用转换引擎。构建还会生成校验清单、CycloneDX 物料清单、资源摘要和许可声明。

## 兼容性与参与

自动化检查使用 Linux Chromium 和 LibreOffice。Windows Word 2019 第二轮实机导出仅覆盖三个重点案例。其他 Office 版本和移动真机需单独验证。参阅[验证范围](docs/VALIDATION.md)、[测试步骤](tests/README.md)、[贡献指南](CONTRIBUTING.md)及[变更记录](CHANGELOG.md)。

## 许可证

原创程序代码采用 [Apache-2.0](LICENSE)。详见 [NOTICE](NOTICE)、[第三方许可](THIRD-PARTY-NOTICES.txt)、[依赖说明](docs/DEPENDENCIES.md)和[授权范围](RIGHTS.md)。品牌和 Logo、文档及示例内容、其他项目与私有资料不在本次授权内。
