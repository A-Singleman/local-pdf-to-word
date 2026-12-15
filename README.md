# Local PDF to Word

[简体中文](README.zh-CN.md) · [Walkthrough](docs/DEMO.md) · [Test results](docs/VALIDATION.md) · [Release notes](docs/RELEASE.md)

Turn a PDF into an editable DOCX on your own computer. Open a single HTML file in a browser, disconnect from the network and convert native pages or printed scans. Both **Simplified Chinese and English OCR** are included. Conversion needs no account, upload, API key or server.

**[Download the offline converter · HTML, 13.9 MB](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/Local-PDF-to-Word.html)** · [SHA-256](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/SHA256SUMS.txt) · [All beta files](https://github.com/A-Singleman/local-pdf-to-word/releases/tag/v0.1.0-beta.1)

Save the HTML file and open it locally. The repository’s `index.html` is a build template.

**v0.1.0-beta.1** · A_Singleman · Maintained by A-Singleman

![Local PDF to Word open in English with Smart conversion selected](docs/images/start.png)

## Try it in a minute

1. Save [Local-PDF-to-Word.html](https://github.com/A-Singleman/local-pdf-to-word/releases/download/v0.1.0-beta.1/Local-PDF-to-Word.html) or [build it locally](#build-from-source). Verify the SHA-256 checksum. Open the file in a recent desktop browser with JavaScript, WebAssembly and downloads enabled.
2. Select or drop one PDF. Choose a mode. The page starts in **Smart conversion** and keeps your choice when you replace a file.
3. Click **Convert & download Word**. If prompted, enter the PDF opening password only if authorized. The downloaded DOCX is **unencrypted**, even when the input was protected.
4. Review the page summary, highlighted fields, names, dates, amounts, pictures and page breaks. An unmarked value can also be wrong.

**Handling sensitive files?** Select **Visible content only** before converting. Smart conversion can miss concealed text. Conversion cannot guarantee redaction. Remove confidential information securely before sharing.

| Mode | Choose it for | Output and trade-offs |
| --- | --- | --- |
| Smart conversion | Everyday PDFs and mixed documents | Keeps native text, supported images and simple ruled tables where possible. Uses OCR on scans and uncertain pages. Embedded fonts can trigger OCR. |
| Visible content only | Overlays, suspect text layers or sensitive documents | Recognizes the rendered page without copying the PDF text layer back. Slower, with possible text errors and missing illustrations. |
| Preserve page appearance | A layout reference | Places each page as an image in Word. The page text is not editable. Large pages may be scaled. |

## From a scan to editable cells

The left panel shows a fictional scanned order. The right panel shows the actual DOCX rendered in LibreOffice. Smart conversion produced **one 5 × 4 Word table**. The total is 369. Amounts are literal values and do not recalculate. Yellow highlights flag fields to check.

![Scanned order and converted Word table with review highlights](docs/images/compare.png)

[Reproduce this example](docs/DEMO.md) with the included fictional files. Printed text, light skew and straightforward grids work best. Handwriting, stamps, low contrast, unusual fonts, merged cells, columns and exact layout can cause errors. OCR may fall back to a page image or stop on an engine error. Long documents can exhaust browser memory.

## What stays on the device

PDF parsing, rendering, OCR and DOCX creation run in the browser. The standalone file includes the models and workers. A hosted page can leave access logs. Browser extensions, local history, cloud-synced downloads and a compromised host remain separate risks. The app may save the UI language locally. **Cancel conversion** retains the selected input for retry. **Clear** releases it and revokes the previous link. It cannot erase downloaded files or guarantee memory erasure. [Read the security notes](SECURITY.md).

## Build from source

Use Node.js 24.22.3 and npm 11.19.1 in the extracted repository root. Initial installation requires registry access or a populated cache. Installation scripts are disabled in `.npmrc`.

```sh
npm ci
npm run build
npm run verify
```

Open `dist/Local-PDF-to-Word.html` directly. The root `index.html` is a template. For the web build, serve the generated site on loopback with Python 3.

```sh
python -m http.server 8765 --bind 127.0.0.1 --directory dist/site
```

Visit `http://127.0.0.1:8765/tools/pdf-to-word/`. The web output covers only this subdirectory. Keep the rest of your site intact. Both editions share one conversion engine. The build also produces checksums, a CycloneDX SBOM, resource hashes and notices.

## Compatibility and contribution

Automated checks use Linux Chromium and LibreOffice. Windows Word 2019 export checks covered three targeted cases in round two. Other Office versions and physical mobile devices need separate testing. See [validation scope](docs/VALIDATION.md), [reproduction steps](tests/README.md), [contributing](CONTRIBUTING.md) and [changes](CHANGELOG.md).

## License

Original program code is licensed under [Apache-2.0](LICENSE). See [NOTICE](NOTICE), [third-party licenses](THIRD-PARTY-NOTICES.txt), [dependency inventory](docs/DEPENDENCIES.md) and [rights by material](RIGHTS.md). The grant excludes brand and logo rights, editorial and sample content, other projects and private materials.
