"""
app/services/engines/document_extra.py

The three document conversions LibreOffice couldn't do (see
document_convert.py's module docstring for what was tried first):

- pdf_to_excel: pdfplumber (MIT, on pdfminer.six MIT + pypdfium2
  Apache-2.0/BSD) finds tables by their ruling lines, falling back to
  text-column alignment, and openpyxl writes one sheet per table.
- pdf_to_ppt: one slide per page, slide size = page size. In the default
  "editable" mode the page is rendered *without its text* (text objects
  stripped from a copy with pikepdf, then rasterised by poppler) as the
  slide background, and the text is put back on top as real, editable
  PowerPoint text boxes at the positions/sizes pdfplumber reports. "image"
  mode is a pixel-exact picture of each page instead. Page text always
  goes into the speaker notes too. python-pptx (MIT) writes the deck.
- epub_to_pdf: an EPUB is a zip of XHTML chapters + an OPF manifest; the
  spine order is read from the OPF, chapters are stitched into one HTML
  document (images and fonts inlined as data: URIs, stylesheets kept),
  and the existing Playwright/Chromium HTML-to-PDF renderer prints it.
"""
from __future__ import annotations

import base64
import io
import mimetypes
import posixpath
import re
import zipfile
from typing import Any, BinaryIO, Callable
from xml.etree import ElementTree as ET

from ._util import run, scratch_dir
from .base import EngineResult

XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation"

MAX_PAGES = 300


class DocInputError(ValueError):
    """Input problem (not refundable)."""


# --------------------------------------------------------------------------
# PDF -> Excel
# --------------------------------------------------------------------------

_NUM = re.compile(r"^-?\(?\d{1,3}(?:[ ,]\d{3})*(?:\.\d+)?\)?$|^-?\d+(?:\.\d+)?$")


def _cell_value(text: str | None) -> Any:
    if text is None:
        return None
    t = " ".join(str(text).split())
    if not t:
        return None
    if _NUM.match(t):
        neg = t.startswith("(") and t.endswith(")")
        core = t.strip("()").replace(",", "").replace(" ", "")
        try:
            num = float(core) if "." in core else int(core)
            return -num if neg else num
        except ValueError:
            return t
    return t


def _layout_rows(page) -> list[list[str]]:
    """Fallback when no table is detected: split each text line into cells
    wherever there's a wide gap (2+ character widths) between words."""
    words = page.extract_words(keep_blank_chars=False, use_text_flow=False)
    if not words:
        return []
    lines: list[list[dict]] = []
    for w in sorted(words, key=lambda w: (round(w["top"]), w["x0"])):
        if lines and abs(lines[-1][0]["top"] - w["top"]) < 3:
            lines[-1].append(w)
        else:
            lines.append([w])
    rows = []
    for line in lines:
        line.sort(key=lambda w: w["x0"])
        cells, current = [], [line[0]]
        for prev, w in zip(line, line[1:]):
            char_w = (prev["x1"] - prev["x0"]) / max(len(prev["text"]), 1)
            if w["x0"] - prev["x1"] > max(char_w * 2, 8):
                cells.append(" ".join(x["text"] for x in current))
                current = []
            current.append(w)
        cells.append(" ".join(x["text"] for x in current))
        rows.append(cells)
    return rows


def pdf_to_excel(input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
    import pdfplumber
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    single = options.get("mode") == "single_sheet"
    wb = Workbook()
    wb.remove(wb.active)
    tables_found = 0
    fallback_pages = 0
    combined = wb.create_sheet("Tables") if single else None

    def write(ws, rows: list[list[Any]], start_row: int) -> int:
        r = start_row
        for i, row in enumerate(rows):
            for j, val in enumerate(row, start=1):
                cell = ws.cell(row=r, column=j, value=_cell_value(val))
                if i == 0 and start_row == r and not single:
                    cell.font = Font(bold=True)
            r += 1
        return r

    with pdfplumber.open(input_data) as pdf:
        if len(pdf.pages) > MAX_PAGES:
            raise DocInputError(f"PDF to Excel handles up to {MAX_PAGES} pages per file")
        next_row = 1
        for pno, page in enumerate(pdf.pages, start=1):
            tables = [t for t in page.extract_tables() if t and any(any(c for c in row) for row in t)]
            if not tables:
                tables = [
                    t for t in page.extract_tables({"vertical_strategy": "text", "horizontal_strategy": "text"})
                    if t and len(t) >= 2 and max(len(r) for r in t) >= 2
                ]
            if not tables:
                rows = _layout_rows(page)
                if rows:
                    tables = [rows]
                    fallback_pages += 1
            for tno, table in enumerate(tables, start=1):
                tables_found += 1
                if single:
                    combined.cell(row=next_row, column=1, value=f"Page {pno} · Table {tno}").font = Font(bold=True, italic=True)
                    next_row = write(combined, table, next_row + 1) + 1
                else:
                    ws = wb.create_sheet(f"Page {pno}" + (f" ({tno})" if len(tables) > 1 else ""))
                    write(ws, table, 1)

    if tables_found == 0:
        raise DocInputError(
            "No text found in this PDF — it looks scanned. Run OCR (Scanned PDF to Searchable) first, then convert."
        )
    for ws in wb.worksheets:
        for col in ws.columns:
            width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
            ws.column_dimensions[get_column_letter(col[0].column)].width = min(max(width + 2, 8), 60)
    buf = io.BytesIO()
    wb.save(buf)
    return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type=XLSX_MIME,
                        meta={"tables": tables_found, "sheets": len(wb.worksheets), "text_fallback_pages": fallback_pages})


# --------------------------------------------------------------------------
# PDF -> PowerPoint
# --------------------------------------------------------------------------


def _strip_text(pdf_bytes: bytes) -> bytes:
    """Copy of the PDF with every BT…ET text object removed from page and
    form-XObject content streams — rendered as the slide background so the
    real text can sit on top as editable text boxes without doubling."""
    import pikepdf

    def strip(owner) -> bytes:
        out, depth = [], 0
        for operands, op in pikepdf.parse_content_stream(owner):
            name = str(op)
            if name == "BT":
                depth += 1
                continue
            if name == "ET":
                depth = max(0, depth - 1)
                continue
            if depth == 0:
                out.append((operands, op))
        return pikepdf.unparse_content_stream(out)

    with pikepdf.open(io.BytesIO(pdf_bytes)) as pdf:
        seen = set()
        for page in pdf.pages:
            page.contents_coalesce()
            page.obj.Contents.write(strip(page))
            res = page.obj.get("/Resources")
            for _, x in ((res.get("/XObject") or {}).items() if res is not None else []):
                if x.get("/Subtype") == "/Form" and x.objgen not in seen:
                    seen.add(x.objgen)
                    try:
                        x.write(strip(x))
                    except Exception:  # noqa: BLE001 — leave that XObject as-is
                        pass
        buf = io.BytesIO()
        pdf.save(buf)
        return buf.getvalue()


def _text_lines(page) -> list[dict]:
    """Group pdfplumber words into visual lines with position, size, colour."""
    words = page.extract_words(extra_attrs=["size", "fontname", "non_stroking_color"], keep_blank_chars=False)
    lines: list[dict] = []
    for w in sorted(words, key=lambda w: (round(w["top"], 0), w["x0"])):
        last = lines[-1] if lines else None
        if (
            last
            and abs(last["top"] - w["top"]) < max(2.0, w["size"] * 0.3)
            and abs(last["size"] - w["size"]) < 0.6
            and w["x0"] - last["x1"] < w["size"] * 0.6
        ):
            last["text"] += " " + w["text"]
            last["x1"] = w["x1"]
            last["bottom"] = max(last["bottom"], w["bottom"])
        else:
            lines.append({
                "text": w["text"], "x0": w["x0"], "x1": w["x1"], "top": w["top"], "bottom": w["bottom"],
                "size": w["size"], "bold": "bold" in (w.get("fontname") or "").lower(),
                "color": w.get("non_stroking_color"),
            })
    return lines


def _rgb(color) -> tuple[int, int, int] | None:
    if not isinstance(color, (list, tuple)):
        return None
    try:
        vals = [float(c) for c in color]
    except (TypeError, ValueError):
        return None
    if len(vals) == 1:
        g = round(vals[0] * 255)
        return g, g, g
    if len(vals) == 3:
        return tuple(round(v * 255) for v in vals)  # type: ignore[return-value]
    if len(vals) == 4:
        c, m, y, k = vals
        return tuple(round(255 * (1 - v) * (1 - k)) for v in (c, m, y))  # type: ignore[return-value]
    return None


def pdf_to_ppt(input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
    import pdfplumber
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.text import MSO_AUTO_SIZE
    from pptx.util import Emu, Pt

    mode = options.get("mode", "editable")
    if mode not in ("editable", "image"):
        raise DocInputError("mode must be 'editable' or 'image'")
    raw = input_data.read()
    emu_per_pt = 12700

    with scratch_dir() as d, pdfplumber.open(io.BytesIO(raw)) as plumber:
        n = len(plumber.pages)
        if n == 0:
            raise DocInputError("This PDF has no pages")
        if n > MAX_PAGES:
            raise DocInputError(f"PDF to PowerPoint handles up to {MAX_PAGES} pages per file")
        bg_pdf = d / "bg.pdf"
        bg_pdf.write_bytes(_strip_text(raw) if mode == "editable" else raw)
        run(["pdftoppm", "-cropbox", "-r", "150", "-png", str(bg_pdf), str(d / "p")], timeout=300)
        images = sorted(d.glob("p-*.png"), key=lambda p: int(p.stem.split("-")[-1]))
        if len(images) != n:
            raise RuntimeError(f"Rendered {len(images)} of {n} pages")

        first = plumber.pages[0]
        prs = Presentation()
        prs.slide_width = Emu(int(first.width * emu_per_pt))
        prs.slide_height = Emu(int(first.height * emu_per_pt))
        blank = prs.slide_layouts[6]
        text_boxes = 0

        for page, img in zip(plumber.pages, images):
            slide = prs.slides.add_slide(blank)
            sx = prs.slide_width / (page.width * emu_per_pt)
            sy = prs.slide_height / (page.height * emu_per_pt)
            slide.shapes.add_picture(str(img), 0, 0, prs.slide_width, prs.slide_height)
            rotated = int(page.page_obj.attrs.get("Rotate", 0) or 0) % 360 != 0 if hasattr(page, "page_obj") else False
            lines = _text_lines(page)
            if mode == "editable" and not rotated:
                for ln in lines:
                    left = Emu(int(ln["x0"] * emu_per_pt * sx))
                    top = Emu(int((ln["top"] - ln["size"] * 0.12) * emu_per_pt * sy))
                    width = Emu(int(max(ln["x1"] - ln["x0"], 4) * emu_per_pt * sx * 1.08))
                    height = Emu(int(max(ln["bottom"] - ln["top"], ln["size"]) * 1.25 * emu_per_pt * sy))
                    tb = slide.shapes.add_textbox(left, top, width, height)
                    tf = tb.text_frame
                    tf.word_wrap = False
                    tf.auto_size = MSO_AUTO_SIZE.NONE
                    for side in ("margin_left", "margin_right", "margin_top", "margin_bottom"):
                        setattr(tf, side, 0)
                    run_ = tf.paragraphs[0].add_run()
                    run_.text = ln["text"]
                    run_.font.size = Pt(max(1.0, round(ln["size"] * sy, 1)))
                    run_.font.bold = ln["bold"]
                    rgb = _rgb(ln["color"])
                    if rgb:
                        run_.font.color.rgb = RGBColor(*rgb)
                    text_boxes += 1
            notes = "\n".join(ln["text"] for ln in lines)
            if notes:
                slide.notes_slide.notes_text_frame.text = notes[:20000]

        buf = io.BytesIO()
        prs.save(buf)
    return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type=PPTX_MIME,
                        meta={"slides": n, "mode": mode, "text_boxes": text_boxes})


# --------------------------------------------------------------------------
# EPUB -> PDF
# --------------------------------------------------------------------------

_OPF_NS = {"opf": "http://www.idpf.org/2007/opf", "dc": "http://purl.org/dc/elements/1.1/"}
_CONTAINER_NS = {"c": "urn:oasis:names:tc:opendocument:xmlns:container"}
MAX_EPUB_UNCOMPRESSED = 300 * 1024 * 1024


def _data_uri(zf: zipfile.ZipFile, path: str) -> str | None:
    try:
        data = zf.read(path)
    except KeyError:
        return None
    mime = mimetypes.guess_type(path)[0] or "application/octet-stream"
    return f"data:{mime};base64,{base64.b64encode(data).decode()}"


def _resolve(base: str, ref: str) -> str:
    ref = ref.split("#", 1)[0].split("?", 1)[0]
    from urllib.parse import unquote

    return posixpath.normpath(posixpath.join(posixpath.dirname(base), unquote(ref)))


def epub_to_pdf(input_data: BinaryIO, options: dict[str, Any], render_html: Callable[[str], bytes]) -> EngineResult:
    try:
        zf = zipfile.ZipFile(io.BytesIO(input_data.read()))
    except zipfile.BadZipFile as exc:
        raise DocInputError("That doesn't look like an EPUB file (it isn't a valid zip archive)") from exc
    with zf:
        if sum(i.file_size for i in zf.infolist()) > MAX_EPUB_UNCOMPRESSED:
            raise DocInputError("This EPUB is too large to convert")
        try:
            container = ET.fromstring(zf.read("META-INF/container.xml"))
            opf_path = container.find(".//c:rootfile", _CONTAINER_NS).get("full-path")
            opf = ET.fromstring(zf.read(opf_path))
        except (KeyError, AttributeError, ET.ParseError) as exc:
            raise DocInputError("This EPUB is missing its table of contents (META-INF/container.xml / OPF)") from exc

        manifest = {
            item.get("id"): (_resolve(opf_path, item.get("href", "")), item.get("media-type", ""))
            for item in opf.findall(".//opf:manifest/opf:item", _OPF_NS)
        }
        spine = [manifest[i.get("idref")] for i in opf.findall(".//opf:spine/opf:itemref", _OPF_NS)
                 if i.get("idref") in manifest and i.get("linear", "yes") != "no"]
        if not spine:
            raise DocInputError("This EPUB has no readable chapters")
        title_el = opf.find(".//dc:title", _OPF_NS)
        author_el = opf.find(".//dc:creator", _OPF_NS)
        title = (title_el.text or "").strip() if title_el is not None else ""
        author = (author_el.text or "").strip() if author_el is not None else ""

        css_chunks: list[str] = []
        css_seen: set[str] = set()
        chapters: list[str] = []
        chapter_ids = {path: f"ch{n}" for n, (path, _) in enumerate(spine)}

        def inline_css(css: str, css_path: str) -> str:
            def url(m: re.Match) -> str:
                ref = m.group(2)
                if ref.startswith(("data:", "http:", "https:")):
                    return m.group(0)
                uri = _data_uri(zf, _resolve(css_path, ref))
                return f"url({uri})" if uri else "none"

            return re.sub(r"url\((['\"]?)([^'\")]+)\1\)", url, css)

        for path, media in spine:
            if "html" not in media and not path.endswith((".xhtml", ".html", ".htm")):
                continue
            try:
                doc = zf.read(path).decode("utf-8", errors="replace")
            except KeyError:
                continue
            for href in re.findall(r"<link[^>]+href=[\"']([^\"']+\.css)[\"']", doc, flags=re.I):
                css_path = _resolve(path, href)
                if css_path not in css_seen:
                    css_seen.add(css_path)
                    try:
                        css_chunks.append(inline_css(zf.read(css_path).decode("utf-8", errors="replace"), css_path))
                    except KeyError:
                        pass
            for style in re.findall(r"<style[^>]*>(.*?)</style>", doc, flags=re.I | re.S):
                css_chunks.append(inline_css(style, path))
            m = re.search(r"<body[^>]*>(.*)</body>", doc, flags=re.I | re.S)
            body = m.group(1) if m else doc

            def attr(m: re.Match) -> str:
                name, quote, ref = m.group(1), m.group(2), m.group(3)
                if ref.startswith(("data:", "http:", "https:", "mailto:")):
                    return m.group(0)
                if name.lower() == "href" and not re.search(r"\.(png|jpe?g|gif|svg|webp)$", ref.split("#")[0], re.I):
                    target, _, frag = ref.partition("#")
                    if not target:
                        return m.group(0)
                    resolved = _resolve(path, target)
                    anchor = frag or chapter_ids.get(resolved, "")
                    return f'{name}={quote}#{anchor}{quote}' if anchor else m.group(0)
                uri = _data_uri(zf, _resolve(path, ref))
                return f"{name}={quote}{uri}{quote}" if uri else m.group(0)

            body = re.sub(r"\b(src|xlink:href|href)=([\"'])([^\"']+)\2", attr, body)
            body = re.sub(r"<script\b.*?</script>", "", body, flags=re.I | re.S)
            chapters.append(f'<section class="th-chapter" id="{chapter_ids[path]}">{body}</section>')

        if not chapters:
            raise DocInputError("This EPUB has no readable chapters")
        cover = ""
        if title and options.get("title_page", True):
            cover = (f'<section class="th-cover"><h1>{_esc(title)}</h1>'
                     + (f"<p>{_esc(author)}</p>" if author else "") + "</section>")
        html = f"""<!doctype html><html><head><meta charset="utf-8"><title>{_esc(title)}</title>
<style>
  body {{ font-family: Georgia, 'DejaVu Serif', serif; line-height: 1.5; font-size: 12pt; }}
  img, svg {{ max-width: 100%; height: auto; }}
  .th-chapter {{ break-before: page; }}
  .th-cover {{ display: flex; flex-direction: column; justify-content: center; align-items: center;
               height: 9in; text-align: center; }}
  .th-cover h1 {{ font-size: 32pt; margin: 0 0 12pt; }}
</style>
<style>{"".join(css_chunks)}</style></head><body>{cover}{"".join(chapters)}</body></html>"""
        pdf = render_html(html)
    return EngineResult(ok=True, output_bytes=pdf, content_type="application/pdf",
                        meta={"chapters": len(chapters), "title": title})


def _esc(s: str) -> str:
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
