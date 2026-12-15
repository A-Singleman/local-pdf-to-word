# Local PDF to Word v0.1.0-beta.1

**First beta · A_Singleman · A-Singleman/local-pdf-to-word**

Convert PDF files to DOCX in your browser. The standalone edition contains the PDF renderer and both OCR models. No account, API key or document upload is needed.

## Getting started

Download **Local-PDF-to-Word.html**, check its SHA-256 against the release checksum file and open it in a recent desktop browser. You can disconnect before selecting a document. Choose a PDF, select a mode and click **Convert & download Word**.

- **Smart conversion** keeps supported native text, pictures and simple tables. Scans and suspicious pages use Simplified Chinese and English OCR.
- **Visible content only** recognizes rendered pages and ignores the original text layer. Choose it for sensitive documents.
- **Preserve page appearance** saves each page as an image. Text in that image is not editable.

The Word 2019 follow-up confirmed three cases involving a clipped image, separate scan labels and an illustration beside embedded fonts. The first illustration still moved down by about 5.5 mm. See `docs/VALIDATION.md` for test boundaries and `docs/DEMO.md` for the fictional scanned order.

## Before sharing a conversion

Smart mode can miss hidden text. Conversion cannot guarantee redaction. The DOCX has no password protection. Check names, totals, dates, reading order and images, including fields without highlights. OCR can misread text, omit pictures or fall back to page images. Table values do not recalculate. Large inputs can exceed browser memory.

Original program code is licensed under Apache-2.0. Keep the license and notices with redistributions. Third-party materials retain their own licenses. See `RIGHTS.md` for exclusions, including brand and logo rights.

---

## 简体中文 · 首个测试版

下载 **Local-PDF-to-Word.html**，对照发布清单核验 SHA-256，用新版桌面浏览器打开。可先断网再选择文件。工具内置 PDF 渲染器和中英文 OCR，无需注册、API 密钥或上传文件。选好模式后点击**转换并下载 Word**。

- **智能转换**尽量保留原生文字、插图、简单表格，扫描页和可疑页使用简体中文与英文 OCR。
- **仅识别可见内容**忽略原文字层，仅识别渲染画面。敏感文件建议使用此模式。
- **保留页面外观**将每页保存为图片，图片中的文字不可直接编辑。

Word 2019 第二轮复验通过图片裁切、扫描字段分段和内嵌字体页面插图三项。第一张插图仍下移约 5.5 毫米。详见仓库 `docs/VALIDATION.md` 和 `docs/DEMO.md`。

智能模式可能漏检隐藏文字，转换不能保证脱敏。DOCX 不继承密码。请复核姓名、合计、日期、阅读顺序和插图，包括未标黄的内容。OCR 可能误读、漏图或回退为页面图片。表格数值不会自动重算。大文件可能耗尽内存。

原创程序代码采用 Apache-2.0，分发时请保留许可证和声明。第三方材料沿用各自许可。品牌、Logo 等授权边界见 `RIGHTS.md`。
