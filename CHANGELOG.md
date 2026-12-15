# Changelog

## v0.1.0-beta.1 · First beta

### Conversion
- Standalone and web builds share browser-local PDF parsing, rendering, Simplified Chinese and English OCR and DOCX packaging.
- Smart conversion chooses native content or OCR by page. Visible content only bypasses native text. Preserve page appearance writes page images.
- Supported native content includes basic styles, pictures and simple tables. Scanned forms can produce editable cells, with review flags for uncertain fields.

### Fixes verified during preparation
- Inline pictures use expandable paragraph height, addressing top clipping in the Word 2019 illustration case.
- Separate scan labels stay in distinct paragraphs in the project and amount example.
- Smart OCR can retain isolated illustrations from the rendered page when embedded font mappings are uncertain. The guarded illustration test checks that an overlay remains intact.

### Distribution
- Original code is licensed under Apache-2.0. Both editions embed the license and notices. The repository includes a locked build, fictional regression fixtures, bilingual instructions and a comparison made from real output.

See [validation](docs/VALIDATION.md) for exact scope and [security](SECURITY.md) for privacy boundaries.
