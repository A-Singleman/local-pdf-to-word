# Validation · v0.1.0-beta.1

## What the checks establish

The standalone file was opened with browser networking disabled. The web edition was served on loopback and disconnected after load. In these monitored conversions the app made no HTTP(S) requests. This observation does not cover compromised pages, browser services or extensions.

| Check | Results and boundaries |
| --- | --- |
| [Fictional suite](../tests/README.md) | 29 inputs, including invalid and password cases. Each edition produced 28 Smart, 18 visible-only and 15 appearance DOCX files. All 122 opened and rendered to 136 pages in LibreOfficeDev 26.8 alpha on Linux. |
| Hidden content | 17 suspicious examples per edition triggered the Smart warning. Checks included text, metadata, relationship files, media and known markers. A separate [illustration fixture](../tests/covered-image.pdf) checked masked pixels in a retained illustration. Passing these examples cannot prove safe redaction. |
| Additional local regression | 56 conversions and 72 rendered pages from two owner-held sets, two modes and two editions. Text, tables, media, footer parts and page renderings matched the R2 baseline. Private inputs and outputs are excluded. |
| R2 samples | Eight fictional documents converted in both editions matched the earlier outputs after normalizing creation/modification times and drawing IDs. Open XML SDK checks used the Office 2019 schema. Schema checks cannot establish how Word displays a file. |
| Linux Chromium 151.0.7922.34 | Automated conversion, cancellation, password handling, replacement, invalid input, link revocation and page lifecycle checks. |
| Linux Chrome 159.0.8154.58 and Edge 159.0.4402.55 | Headless smoke checks of five downloads in each edition per browser. Chrome touch emulation also covered five downloads and widths from 320 to 430 CSS pixels. |
| Firefox and other platforms | Stock Firefox automation failed to establish a usable session here. Windows browsers, other Office versions and physical Android/iOS devices were not validated by these checks. |

The automated assertions cover selected content, structure, rendered pages and regressions. They do not establish a general OCR accuracy rate. The hosted CI workflow can rerun the fictional checks. Vendor browser and private comparisons are separate local checks.

## Microsoft Word 2019 on Windows

The project owner supplied a second-round desktop Word export review for three targeted R2 examples. All three retained page count and orientation. This evidence concerns those samples only. The final packaging run reused the R2 conversion engine.

- **02 · Inline image.** The visible height of a 220 pt picture improved from 206.46 to 219.94 pt. The complete subject was visible. The picture still moved down about 5.5 mm.
- **05 · Scanned labels.** The project and total appeared in separate editable paragraphs. The reference and amount were retained.
- **08 · Embedded font and illustration.** The illustration returned alongside two editable lines on a page routed through OCR.

The five remaining examples were not re-exported in that round. Interactive edit, save and reopen checks across the full suite remain unverified. For reader-specific testing, keep protections enabled, record fonts and build number, inspect print layout and warnings, then edit a paragraph and a cell on a trusted duplicate, save and reopen it. Appearance output intentionally contains pictures.

## 简体中文摘要

离线版断网打开，网页版在本机加载后断网。虚构测试生成 122 份 DOCX，另有 56 份私有回归输出。两版转换期间未记录到 HTTP(S) 请求。17 类存疑样本均触发智能模式警告，不能推断任何遮挡都能检出。Linux Chromium、Chrome 和 Edge 的自动化结果不能代替 Windows 浏览器或移动真机。Firefox 尚未验证通过。

Windows Word 2019 的证据来自项目方第二轮实机导出。02 插图可见高度恢复至 219.94 磅，位置仍下移约 5.5 毫米。05 项目与合计正确分段。08 插图与可编辑文字同时保留。其余五组本轮未重新在 Word 导出，完整的人工编辑、保存与重开流程也未验证。仓库不包含私有原件和验收报告。
