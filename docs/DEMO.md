# Conversion walkthrough  ·  转换演示

[Open the side-by-side demo](demo.html) after extracting the source package. The images come from real runs with fictional inputs. The Word preview is rendered with LibreOffice.

解压后打开 [demo.html](demo.html) 查看扫描页与实际输出对照。下图为虚构测试输入及本地实测结果。Word 预览由 LibreOffice 渲染。

1. Extract tests/synthetic.zip and open table.pdf. The source is a raster image. Use Smart conversion.
2. Open the DOCX in a word processor. Find the table and edit the quantity in the first row. The printed amounts are text, not recalculating formulas.
3. Use visible-only OCR for cover.pdf. Only the visible label should remain. This example does not certify redaction.
4. Try native.pdf and mixed.pdf in Smart conversion. Check the picture and the source of each page.
5. Try mismatch.pdf. The printed total is intentionally inconsistent. Compare the highlighted cell with the original.

1. 解压 tests/synthetic.zip。选取纯图像 table.pdf，使用“智能转换”。
2. 在文字处理软件中打开 DOCX，点击表格第一条明细的数量并修改。金额是原文内容，不会像公式一样重新计算。
3. 用“仅识别可见内容”处理 cover.pdf，核对输出中只保留可见标签。不能据此保证其他文件已经脱敏。
4. 用“智能转换”处理 native.pdf 和 mixed.pdf，核对插图与每页的转换方式。
5. 用 mismatch.pdf 查看有意设置的合计差异。工具应标黄并保留印刷值，供人工判断。

![Successful editable table conversion](images/table.png)

![Fictional input and unedited conversion](images/compare.png)

[Emulated mobile layout](images/mobile.png) · [English visible-only mode](images/visible.png)

The top 490 PDF points are shown on both sides. The first row contains four headers. The last row reads 合计 and 369. Open the DOCX to check individual cells. The images in this guide are static previews. The mobile screenshot uses browser emulation.

左右均取页面顶部 490 磅。第一行有四个表头，最后一行是合计与 369。请打开实际 DOCX 逐格核对。教程中的图片是静态预览，移动端截图来自浏览器模拟。
