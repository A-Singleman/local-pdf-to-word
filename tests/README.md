# Running the checks

Use Node 24 and Python 3.12 in a clean environment with LibreOffice Writer, suitable
CJK fonts (Noto Sans CJK recommended) and Latin fallback fonts. From the project root:

~~~sh
npm ci
npm run build
npm run verify
python -m venv .venv
# Activate .venv (on Linux or macOS run "source .venv/bin/activate").
python -m pip install -r tests/requirements.txt
python -m playwright install chromium --only-shell
npm run test:regression -- --out tests/results-01
~~~

Use a new output directory for each run. For just the browser tests, run
`npm test -- --out tests/results-02`. A faster subset is
`npm test -- --quick --edition offline --out tests/results-03`. On a Windows
machine with desktop Microsoft Word installed, use
`npm run test:regression -- --renderer word --out tests/results-word`.
The PowerShell script only opens generated DOCX files, disables macros, exports
to PDF and closes the application. Start with a clean folder.

## Corpus and expectations

synthetic.zip has 29 fictional inputs. The separate JSON manifest pins each file.
All samples were created for testing from artificial text, shapes, system-rendered
print and synthetic scans. It contains no business originals. The two test-only
passwords for locked.pdf are "test-only" for reading and "test-only-2" for ownership.
No production credentials are required.

| Files | Behavior |
|---|---|
| native, vector | Native CJK and English, special characters, one picture and a 4 by 3 table |
| scan, english | Editable OCR, not a full-page image |
| table, tilt | The same fictional form, upright and rotated 0.9 degrees. Check cells, total, heading, signature and date |
| mismatch | The printed total differs from the line items. Flag it without replacing the value |
| duplex, mixed | Two repeated scan pages with the same printed footer, and a landscape native page followed by a portrait scan |
| layer, short, invisible | Erroneous long and short hidden layers, with and without an underlying page scan |
| cover, white | Dark and white overlays above fictional text |
| clip, whiteink, layeroff, micro, stroke, samecolor, translucent, stamp, footer | Clipping, white text, optional layers, tiny text, thick strokes, matching color, alpha, image overlay and a two-page footer. Check hidden markers and input metadata in all modes |
| grayfield, fakemap, offpage | Text hidden on a matching gray background painted first, a deceptive Unicode mapping, and text beyond the page |
| blank, bad, locked | Fallback, invalid input, password retry and cancellation |

In test logs and filenames, editable means Smart conversion, visible means Visible content only and appearance means Preserve page appearance.

The complete run produces 61 DOCX per edition (28 smart, 18 visible-only,
15 appearance). Additional interactions test the startup default, Blob revocation on replacement,
password input reset, reload of the local file, a simulated web pagehide event, invalid
files and cancellation. The tests read the DOCX package, inspect text, table data,
images, relationship files, highlights, metadata and section count. They open
the offline artifact directly with networking disabled, and disconnect the web
edition after loading from loopback. Page errors and HTTP(S) requests during
conversion fail the test. A zero count is evidence for those runs only.

Rendering checks page count, size, orientation, and placement of full-page images.
The browser also captures actual screenshots. Rendering may differ across fonts
and readers. Check the output manually for reading order and subtle OCR mistakes.
The separate owner-only regression corpus is never required here.

## Guarded illustrations

After building, run `python tests/check_figure.py`. This separate fictional
fixture contains invisible text and a green raster graphic with a white label
covered by a black rectangle. The smart output must retain editable public text,
the green frame and the black mask together. Check that the mask contains no
light pixels or source label. The existing scan and native fixtures also check
separate label paragraphs and growing line height on inline pictures.
