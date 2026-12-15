"""Extra regression for restoring illustrations on a page with hidden content."""
from pathlib import Path
from hashlib import sha256
from io import BytesIO
from zipfile import ZipFile

from docx import Document
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
PDF = ROOT / "covered-image.pdf"


def main():
    assert sha256(PDF.read_bytes()).hexdigest() == "5d61dac7d026f67cf342fd46b99f6a1db22c75973f56dd25713ecb1363d9d58f"
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(offline=True, accept_downloads=True)
        page.goto((ROOT.parent / "dist/Local-PDF-to-Word.html").as_uri())
        assert page.locator("[value=editable]").is_checked()
        page.locator("#pdf-file").set_input_files(PDF)
        with page.expect_download(timeout=150000) as download:
            page.locator("#convert").click()
        docx = download.value.path()
        assert "可疑文字层" in page.locator("#status").inner_text()
        assert "public" in "".join(Document(docx).element.xpath("//w:t/text()")).lower()
        with ZipFile(docx) as archive:
            images = []
            for name in archive.namelist():
                data = archive.read(name)
                for marker in ("METAPROBE", "PRIVATEPART"):
                    assert all(marker.encode(enc) not in data for enc in ("utf-8", "utf-16le"))
                if name.startswith("word/media/") and data:
                    images.append(data)
        assert len(images) == 1
        with Image.open(BytesIO(images[0])) as picture:
            assert not picture.getexif()
            rgb = picture.convert("RGB")
            w, h = rgb.size
            # The fixture has a green frame around a blacked-out text label.
            assert abs(w / h - 2.75) < .03
            assert rgb.getpixel((w // 30, h // 2))[1] > 90
            mask = rgb.crop((w // 10, h * 22 // 80, w * 9 // 10, h * 56 // 80))
            assert max(channel[1] for channel in mask.getextrema()) < 12
        browser.close()


if __name__ == "__main__":
    main()
