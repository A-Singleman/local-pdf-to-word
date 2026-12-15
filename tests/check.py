"""Isolated acceptance suite. Only uses the pinned fictional PDFs shipped here."""
import argparse
import hashlib
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from threading import Thread
import time
import zipfile

from docx import Document
from playwright.sync_api import sync_playwright

BASE = Path(__file__).resolve().parent
DIST = BASE.parent / "dist"
SECRETS = ["COVERED EXAMPLE", "Invalid text layer", "UNSEEN-45", "MASKED-124", "ALPHA-789"]
EXTRA = ["grayfield", "fakemap", "offpage", "clip", "whiteink", "layeroff", "micro", "stroke", "samecolor", "translucent", "stamp", "footer"]
SECRETS.extend(["PRIVATEPART927", "METAPROBE472"])
RISK = EXTRA + ["cover", "white", "layer", "short", "invisible"]


def require(value, detail):
    if not value:
        raise AssertionError(detail)


def fixtures(folder):
    checks = json.loads((BASE / "synthetic.json").read_text())
    with zipfile.ZipFile(BASE / "synthetic.zip") as archive:
        require(sorted(archive.namelist()) == sorted(checks), "fixture list")
        for name, digest in checks.items():
            require(re.fullmatch("[a-z]+[.]pdf", name), name)
            data = archive.read(name)
            require(hashlib.sha256(data).hexdigest() == digest, name)
            (folder / name).write_bytes(data)


def inspect(dest, mode, case, status, row):
    doc = Document(dest)
    with zipfile.ZipFile(dest) as z:
        require(z.testzip() is None, "DOCX CRC")
        parts = z.namelist()
        require(not any("vbaProject" in n for n in parts), "macro")
        for part in parts:
            data = z.read(part)
            require(not any(key.encode() in data or key.encode("utf-16le") in data
                            for key in SECRETS + ["confidential-765", "test-only"]), "package content")
            require(not part.startswith(("word/embeddings/", "word/activeX/")), "unexpected object")
            if part.endswith((".xml", ".rels")):
                content = z.read(part).decode()
                require('TargetMode="External"' not in content, "external link")
                require(not any(key in content for key in SECRETS + ["confidential-765", "test-only"]), "private string")
    text = "".join(doc.element.xpath("//w:t/text()"))
    compact = re.sub(r"\s+", "", text)
    require(not any(re.sub(r"\s+", "", x) in compact for x in SECRETS), "hidden content")
    require(doc.core_properties.title == "Converted document", "title")
    images = len(doc.element.xpath("//wp:anchor|//wp:inline"))
    tables = [[len(t.rows), len(t.columns)] for t in doc.tables]
    pages = 2 if case in ("duplex", "mixed", "footer") else 1
    row.update(text=text[:380], images=images, tables=tables, sections=len(doc.sections),
               highlights=doc.element.xpath("//w:r[w:rPr/w:highlight]/w:t/text()"),
               sha256=hashlib.sha256(dest.read_bytes()).hexdigest())
    require(len(doc.sections) == pages, "sections")
    if mode == "appearance":
        require(images == pages and not text, "appearance structure")
        return
    if case in RISK:
        if mode == "editable":
            require("可疑文字层" in status, "automatic guard")
        require(text.strip() and not images, "no editable OCR text")
        expected = dict(cover="public", white="visible", layer="369", short="public", invisible="schedule")
        require(expected.get(case,"publicschedule") in compact.lower(), "visible text missing")
    if mode == "editable" and case in ("native","locked","vector","mixed"):
        require("第 1 页采用原生图文" in status, "native route")
    if mode == "editable" and case == "mixed":
        require("第 2 页已识别" in status, "scan route")
    if case == "blank":
        require(images == 1 and "图片" in status, "image fallback")
    if case in ("locked", "native", "mixed") and mode == "editable":
        require("原生中文订单测试" in text and "<demo>" in text and images == 1, "native")
    if case in ("native", "mixed", "locked") and mode == "editable":
        require(doc.element.xpath('//w:p[.//wp:inline]/w:pPr/w:spacing/@w:lineRule') == ["atLeast"],
                "a fixed line height can clip inline pictures")
    if case == "scan":
        paragraphs = [p.text for p in doc.paragraphs]
        index = next(i for i, text in enumerate(paragraphs) if "项目名称" in text)
        require("Total amount" in paragraphs[index + 1], "merged two labeled lines")
    if case == "locked":
        require("未加密" in status, "unencrypted warning")
    if case == "vector":
        require(tables == [[4, 3]] and "150" in text, "vector table")
    if case in ("scan", "table", "tilt", "mixed", "duplex", "layer"):
        require("采购订单" in compact and "PURCHASEORDER" in compact, "bilingual title")
    if case in ("scan", "duplex"):
        require("pleasereview" in compact.lower() and "369.00" in compact and not images, "scan")
    if case == "duplex":
        require(all("Page" in "".join(s.footer._element.xpath(".//w:t/text()")) for s in doc.sections), "footer")
    if case == "english":
        require("quarterlyreview" in compact.lower() and "189.50" in compact and not images, "English")
    if case in ("table", "tilt", "mixed", "mismatch"):
        require(tables == [[5, 4]], "table shape")
        rows = [[c.text.strip() for c in r.cells] for r in doc.tables[0].rows]
        require([r[3] for r in rows[1:4]] == ["240", "90", "39"], "amounts")
        if case == "mismatch":
            require(rows[-1][3] == "400" and doc.tables[0].cell(4, 3)._tc.xpath('.//w:shd[@w:fill="FFF1B8"]'), "incorrect total must be flagged")
        else:
            require(rows[-1][3] == "369" and "合计" in rows[-1][0], "summary")
            require(re.search("签收人.*日期.*2026年_+月_+日", compact), "signature/date")
    if case == "mixed":
        require(doc.sections[0].page_width > doc.sections[0].page_height and
                doc.sections[1].page_width < doc.sections[1].page_height, "orientation")


def interface(page, inputs, downloads):
    page.locator('[data-language="en"]').click()
    require("PDF to Word" in page.title(), "English")
    page.locator('[data-language="zh"]').click()
    file = page.locator("#pdf-file")
    old = page.locator("#download").get_attribute("href")
    require(old and old.startswith("blob:"), "missing repeat download")
    file.set_input_files(inputs/"vector.pdf")
    require(page.locator("#download").is_hidden() and not page.locator("#download").get_attribute("href"), "replacement")
    require(page.evaluate("url => fetch(url).then(()=>false,()=>true)", old), "old blob not revoked")
    file.set_input_files(dict(name="empty.pdf", mimeType="application/pdf", buffer=b""))
    require(page.locator("#download").is_hidden() and page.locator("#convert").is_disabled(), "stale download")
    file.set_input_files(inputs / "bad.pdf")
    page.locator("#convert").click()
    page.locator("#convert:enabled").wait_for()
    require("无法读取" in page.locator("#status").inner_text(), "invalid")
    file.set_input_files(inputs / "locked.pdf")
    page.locator("#convert").click()
    page.locator("#pdf-password").fill("temporary")
    page.locator("#cancel-password").click()
    page.locator("#convert:enabled").wait_for()
    require(page.locator("#pdf-password").input_value() == "", "password retained")
    file.set_input_files(inputs / "duplex.pdf")
    before = len(downloads)
    page.locator("#convert").click()
    page.locator("#status").filter(has_text="正在识别").wait_for(timeout=35000)
    page.locator("#stop").click()
    page.locator("#convert:enabled").wait_for(timeout=10000)
    page.wait_for_timeout(400)
    require(len(downloads) == before and "取消" in page.locator("#status").inner_text(), "cancel")
    page.locator("#clear-file").click()
    require(page.locator("#convert").is_disabled() and page.locator("#filename").inner_text() == "", "clear")
    require(page.locator("#pdf-file").evaluate("el=>!el.files.length"), "file input retained")


def run(page, edition, inputs, folder, quick):
    rows, errors, urls, downloads = [], [], [], []
    ctx = page.context
    page.set_default_timeout(15000)
    ctx.on("request", lambda r: urls.append(r.url.split(":")[0]) if r.url.startswith(("http:", "https:")) else None)
    page.on("pageerror", lambda e: errors.append(str(e)[:160]))
    page.on("download", lambda d: downloads.append(d))
    def save():
        data = dict(edition=edition, browser=ctx.browser.version, requests=urls, errors=errors, cases=rows)
        (folder / "results.json").write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    cases = ["native", "cover", "layer", "table", "tilt", "locked", "vector", "scan", "blank",
             "duplex", "mixed", "english", "white", "short", "invisible", "mismatch"] + EXTRA
    plan = {"editable": cases, "visible": RISK + ["table"], "appearance": ["duplex", "mixed", "cover"] + EXTRA}
    if quick:
        plan = {"editable": cases[:6], "visible": ["cover", "layer"], "appearance": ["mixed"]}
    require(page.locator('[value="editable"]').is_checked(), "initial privacy mode")
    page.screenshot(path=folder / "home.png", full_page=True)
    for mode, names in plan.items():
        page.locator('[value="'+mode+'"]').check()
        for case in names:
            row = {"mode":mode, "sample":case}
            rows.append(row)
            try:
                pdf = inputs / (case+".pdf")
                if case == "native":
                    page.locator("#pdf-file").set_input_files(dict(name="confidential-765.pdf", mimeType="application/pdf", buffer=pdf.read_bytes()))
                else:
                    page.locator("#pdf-file").set_input_files(pdf)
                dest = folder / (mode+"-"+case+".docx")
                started = time.monotonic()
                with page.expect_download(timeout=180000) as event:
                    page.locator("#convert").click()
                    if case == "locked":
                        require("密码保护" in page.locator(".password-note").inner_text(), "protection notice")
                        for key in ["wrong", "test-only"]:
                            page.locator("#pdf-password").fill(key)
                            page.locator('#password-form [type="submit"]').click()
                            if key == "wrong":
                                page.locator("#password-label").filter(has_text="不正确").wait_for()
                event.value.save_as(dest)
                page.locator("#convert:enabled").wait_for()
                require(event.value.suggested_filename == "converted-"+mode+".docx", "download name")
                row.update(seconds=round(time.monotonic()-started,2),status=page.locator("#status").inner_text())
                inspect(dest,mode,case,row["status"],row)
                if case == "locked":
                    require(not page.locator("#pdf-password").input_value(),"password remained")
                if case == "table" and mode == "editable":
                    page.screenshot(path=folder/"table.png",full_page=True)
                if case == "cover" and mode == "visible":
                    page.locator('[data-language="en"]').click()
                    page.screenshot(path=folder/"visible.png",full_page=True)
                    page.locator('[data-language="zh"]').click()
            except Exception as exc:
                row["failure"] = str(exc)[:300]
            print(edition,mode,case,row.get("failure","ok"),flush=True)
            save()
            if case == "native":
                interface(page,inputs,downloads)
                row["interaction"] = "language, invalid, wrong password cancel, OCR abort, clear"
                save()
    page.set_viewport_size({"width":375,"height":812})
    page.locator("#clear-file").click()
    page.screenshot(path=folder/"mobile.png",full_page=True)
    require(page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "mobile overflow")
    page.locator("#pdf-file").set_input_files(inputs/"locked.pdf")
    page.locator('[value="visible"]').check()
    page.locator("#convert").click()
    page.locator("#pdf-password").fill("discard-on-navigation")
    if edition == "web":
        # The loopback server has already stopped. Exercise pagehide directly.
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
    else:
        page.reload()
    require(not page.locator("#pdf-password").input_value() and not page.locator("#filename").inner_text()
            and page.locator("#download").is_hidden() and page.locator('[value="editable"]').is_checked(),
            "reload retained form data")
    save()
    require(not urls and not errors, str((urls,errors)))
    require(all("failure" not in r for r in rows), "failed conversions")


def render(folder,renderer):
    import pdfplumber
    rendered=folder/"rendered"
    rendered.mkdir(exist_ok=True)
    if renderer == "word":
        subprocess.run(["powershell.exe","-NoProfile","-File",str(BASE/"render-word.ps1"),str(folder),str(rendered)],check=True)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            subprocess.run([shutil.which("soffice") or "libreoffice","-env:UserInstallation="+Path(tmp).as_uri(),
                            "--headless","--convert-to","pdf","--outdir",str(rendered),*map(str,folder.glob("*.docx"))],check=True,timeout=200)
    results={}
    for file in sorted(folder.glob("*.docx")):
        mode,case=file.stem.split("-")
        with pdfplumber.open(rendered/(file.stem+".pdf")) as doc:
            sizes=[]
            results[file.stem]=sizes
            require(len(doc.pages)==(2 if case in ("mixed","duplex","footer") else 1),file.name+" pagination")
            for index,pg in enumerate(doc.pages):
                landscape = case in ("native","locked") or (case=="mixed" and index==0)
                w,h=(842,595) if landscape else (595,842)
                if case in EXTRA:
                    w,h=440,290
                require(abs(pg.width-w)<.5 and abs(pg.height-h)<.5,"paper "+file.name)
                sizes.append([float(pg.width),float(pg.height)])
                if mode=="appearance":
                    require(len(pg.images)==1,"image count")
                    im=pg.images[0]
                    require(im["x0"]>=0 and im["top"]>=0 and im["x1"]<=pg.width and im["bottom"]<=pg.height
                            and im["width"]>=.98*w and im["height"]>=.98*h and abs(im["width"]/im["height"]-w/h)<.003,"image clipping")
    (folder/"render.json").write_text(json.dumps(results,indent=2))


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--edition",choices=["offline","web","both"],default="both")
    parser.add_argument("--render",action="store_true")
    parser.add_argument("--renderer",choices=["word","libreoffice"],default="libreoffice")
    parser.add_argument("--quick",action="store_true")
    parser.add_argument("--out",type=Path,default=BASE/"results")
    args=parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        inputs=Path(tmp)
        fixtures(inputs)
        browser=pw.chromium.launch()
        for edition in (["offline","web"] if args.edition=="both" else [args.edition]):
            out=args.out.resolve()/edition
            out.mkdir(parents=True,exist_ok=True)
            require(not list(out.glob("*.docx")),"Use a fresh --out directory")
            ctx=browser.new_context(offline=edition=="offline",accept_downloads=True,viewport={"width":1280,"height":800})
            p=ctx.new_page()
            if edition=="offline":
                p.goto((DIST/"Local-PDF-to-Word.html").as_uri())
            else:
                http=ThreadingHTTPServer(("127.0.0.1",0),partial(SimpleHTTPRequestHandler,directory=str(DIST/"site")))
                Thread(target=http.serve_forever,daemon=True).start()
                p.goto("http://127.0.0.1:"+str(http.server_port)+"/tools/pdf-to-word/")
                ctx.set_offline(True)
                http.shutdown()
            require(p.locator('meta[name=edition]').get_attribute("content")==edition,"wrong edition")
            run(p,edition,inputs,out,args.quick)
            ctx.close()
            if args.render:
                render(out,args.renderer)
        browser.close()


if __name__=="__main__":
    main()
