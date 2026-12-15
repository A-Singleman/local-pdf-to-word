# Security and privacy

## Reporting a vulnerability

For v0.1.0-beta.1, use **Security → Report a vulnerability** on the repository if available. If it is unavailable, use an established private channel with A-Singleman. If you have no private channel, request one in an issue without publishing any vulnerability details. Never post private documents, passwords, access links, browser profiles or exploit files. Include the version, edition, operating system, browser, mode, a fictional reproduction and the affected DOCX part where safe. Allow time for private reproduction and a coordinated fix. There is no guaranteed response time.

## Handling documents

- Prefer a trusted copy of the standalone file. Check its SHA-256 against a trusted release, use an updated browser and disconnect before opening sensitive inputs. Hosting, external links, browser extensions and synced folders are outside the converter's control.
- Smart conversion checks drawing operations, mappings and rendered differences. A risky or inconclusive page can trigger OCR. These heuristics can miss concealed text. Malicious fonts and differences between PDF viewers are particularly difficult.
- In guarded Smart OCR, geometry can identify isolated illustrations. Crops use the final rendered composite, leaving visible overlays in place. The guarded path does not use suspect source text for corrections. **Visible content only** skips native extraction and the optional illustration step. Appearance mode exports page images. Neither rendering path guarantees redaction.
- Use a dedicated redaction tool before distribution. Inspect paragraphs, tables, headers, footers, images, metadata, filenames and any cloud backups. **Word output is unencrypted**. Only process files you are authorized to open and convert.
- Changing files keeps the current mode. Cancel retains the selection. Clear revokes the download URL and releases the selection. Close the tab after use. The app may store a language preference. Browser history, memory, swap and local copies can remain.
- Large or malformed PDFs can stall a tab or exhaust memory. Stop conversion or close the tab. Do not weaken browser protections to run the app.

## 发现安全问题

请通过仓库启用的私密漏洞报告功能或已有私密联系渠道告知 A-Singleman。如需在 Issue 申请联系渠道，请勿披露漏洞细节或上传真实文件。仅使用虚构材料复现。智能模式有漏检风险，敏感材料请选择“仅识别可见内容”。转换不能替代安全脱敏，输出文件没有密码保护。
