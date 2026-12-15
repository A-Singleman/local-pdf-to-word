# Dependency and rights inventory

The build uses an exact npm lock, local package paths, sorted resource names and
a checked-in digest list for imported notices. Package installation scripts are
disabled. A build failure on a new version is intentional if the Worker module
set changes or a required notice disappears. No global JSZip, XML parser or other
optional global package is added to the application.

- PDF.js 5.4.624 supplies the module, PDF Worker, 168 Adobe CMaps, ten PDFium
  Foxit Type 1 fonts, four Liberation Sans files (SIL OFL 1.1), and jbig2,
  OpenJPEG and qcms WASM. The distribution includes all license files from
  those folders. Only installed system font names are referenced by DOCX.
- docx 9.16.0 prebundles fflate and nanoid. The matching notices from the
  locked dependencies are included even though esbuild sees docx as one input.
  pako is the gzip fallback. The MIT notice and Zlib source notice are included.
- Tesseract.js 7.0.0 Worker modules were enumerated from its source map.
  Their upstream versions and tarball integrity values in licenses/worker.json
  are from the [tagged lock](https://github.com/naptha/tesseract.js/blob/v7.0.0/package-lock.json).
  This includes buffer, ieee754, base64-js, is-url, bmp-js, idb-keyval, zlibjs,
  wasm-feature-detect, regenerator-runtime and webpack runtime. is-url ships its
  MIT text without an explicit named author. Original texts are retained.
- [Core 7.0.0](https://github.com/naptha/tesseract.js-core/tree/v7.0.0)
  supplies tesseract-core-lstm.wasm.js. The nine pinned submodules in
  licenses/core.json correspond to the URLs in core-origins.txt. The notices
  use each pinned revision, including the IJG README, TIFF COPYRIGHT,
  Leptonica license, libpng LICENSE, libwebp COPYING, GIFLIB COPYING,
  zlib README, OpenLibm LICENSE.md and Tesseract LICENSE. The upstream
  build-with-docker.sh identifies Emscripten 4.0.15. Its notices are included.
  OpenLibm describes LGPL terms for specific test files. Those tests are not
  distributed as application inputs. This inventory covers upstream build inputs
  conservatively, not a symbol-level reconstruction of the precompiled binary.
- Only the two integerized LSTM models are extracted from the 1.0.0 English and
  Simplified Chinese data packages. See the [model source](https://github.com/naptha/tessdata/tree/gh-pages)
  and [tessdata_best](https://github.com/tesseract-ocr/tessdata_best).
  Package metadata and model terms are recorded separately. Both shipped GZip files
  matched the corresponding upstream 4.0.0_best_int downloads byte for byte at review.
  The supplied Apache text includes the application appendix in addition to the
  model repository's terms. The exact upstream training snapshot is unverified.
- The app uses CSS and a plain text author credit. Historic PNGs, production
  IDs and hosting bindings are absent. The test PDFs use fictional material,
  rasterized printed text and PDF font references. No proprietary font installer,
  office suite or browser binary is redistributed. Python dependencies are test-only.

The generated CycloneDX 1.5 file covers the npm lock (including optional build
platforms), Worker, upstream core inputs, and embedded resources. File checksums
refer to decoded embedded bytes. resources.json distinguishes any compressed
payload from the original. The HTML contains the same notices as the text file.
See [rights and attribution](../RIGHTS.md) for the scope of Apache-2.0.
