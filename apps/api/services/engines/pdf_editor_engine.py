"""
app/services/engines/pdf_editor_engine.py

Server side of the in-browser PDF editor (apps/web/components/editor/
PdfEditor.tsx). The browser is where people *place* things — text,
shapes, highlights, freehand ink, images, signatures, form values,
redaction boxes — and this engine is where those placements get burned
into a real PDF. Five tools share it:

  pdf_edit      - add/replace text (whiteout + new text over old text),
                  shapes, lines, images
  pdf_annotate  - highlights, shapes, freehand ink, notes
  pdf_sign      - a drawn / typed / uploaded signature image, plus optional
                  date / name text. This is a *visual* electronic
                  signature (what PDFSimpli/Smallpdf's "Sign PDF" does),
                  not a cryptographic certificate signature — that would
                  need real PKI and is not claimed anywhere in the UI.
  pdf_fill_form - fills the PDF's own AcroForm fields (text, checkbox,
                  radio, dropdown), optionally flattening them, plus any
                  extra items placed on top
  pdf_redact    - TRUE redaction: every page that has a redaction is
                  rasterised (poppler `pdftoppm`) with black boxes burned
                  into the pixels, and the page is rebuilt from that image
                  alone. The original text/vector content of that page is
                  gone from the file, not just covered — which is the
                  failure mode the old stub refused to ship. Pages without
                  redactions are left untouched (still vector, still
                  searchable). Search terms are located with
                  `pdftotext -bbox`.

Options contract (all sent by the frontend as JSON in `options`):

  items:  [ {type, page, ...} ]      page is 1-based
  fields: {field_name: value}        pdf_fill_form only
  flatten_form: bool                 pdf_fill_form only, default False
  redact: {boxes: [{page,x,y,w,h}], terms: [str], dpi: int}

Every coordinate is NORMALISED to the page as the person sees it on screen
(0..1, origin top-left, after the page's own /Rotate is applied — exactly
what pdf.js renders). The browser never needs to know about MediaBox
offsets or page rotation; `_view_frame()` below maps that view space onto
PDF user space, and tests/test_pdf_editor_engine.py checks the mapping
pixel-for-pixel against poppler's own rendering for all four rotations.

Item types:
  text      x,y,w,h, text, size(pt), color, font(sans|serif|mono), bold, italic
  rect      x,y,w,h, color(stroke), fill(or null), stroke_width, opacity
  ellipse   same as rect
  highlight x,y,w,h, color, opacity (default 0.35)
  whiteout  x,y,w,h, color (default white)
  line      x1,y1,x2,y2, color, stroke_width, arrow(bool)
  ink       points [[x,y],...], color, stroke_width, opacity
  image     x,y,w,h, data ("data:image/png;base64,...")
"""
from __future__ import annotations

import base64
import binascii
import io
import math
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any, BinaryIO

from PIL import Image, ImageDraw, UnidentifiedImageError
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

from ._util import run, scratch_dir
from .base import Engine, EngineResult

MAX_ITEMS = 2000
MAX_PAGES_TO_RASTERISE = 200


class EditInputError(ValueError):
    """Something wrong with the edits the user sent — never refundable."""


# --------------------------------------------------------------------------
# geometry
# --------------------------------------------------------------------------


def _view_frame(page) -> tuple[float, float, float, float, int]:
    """Return (anchor_x, anchor_y, view_w, view_h, rotation) for a page.

    The anchor is the PDF user-space point that appears at the *bottom-left*
    of the page as displayed. Drawing after `translate(anchor); rotate(r)`
    puts the local origin there with +x pointing right and +y pointing up
    on screen, in points — so any view-normalised (u, v) maps to local
    (u * view_w, (1 - v) * view_h). Uses the CropBox, which is what pdf.js
    and pdftoppm both display.
    """
    box = page.cropbox
    x0, y0, x1, y1 = (float(v) for v in (box.left, box.bottom, box.right, box.top))
    w, h = x1 - x0, y1 - y0
    r = int(page.get("/Rotate", 0) or 0) % 360
    if r == 0:
        return x0, y0, w, h, 0
    if r == 90:
        return x1, y0, h, w, 90
    if r == 180:
        return x1, y1, w, h, 180
    return x0, y1, h, w, 270  # 270


# --------------------------------------------------------------------------
# parsing helpers (all raise EditInputError on bad input)
# --------------------------------------------------------------------------

_HEX = re.compile(r"^#?([0-9a-fA-F]{6})$")


def _color(value: Any, default: str = "#000000") -> tuple[float, float, float]:
    raw = value if isinstance(value, str) and value else default
    m = _HEX.match(raw.strip())
    if not m:
        raise EditInputError(f"Invalid colour {raw!r} — use #RRGGBB")
    hexv = m.group(1)
    return tuple(int(hexv[i : i + 2], 16) / 255 for i in (0, 2, 4))  # type: ignore[return-value]


def _num(item: dict, key: str, default: float | None = None, lo: float | None = None, hi: float | None = None) -> float:
    val = item.get(key, default)
    if val is None:
        raise EditInputError(f"'{item.get('type')}' item is missing '{key}'")
    try:
        f = float(val)
    except (TypeError, ValueError) as exc:
        raise EditInputError(f"'{key}' must be a number") from exc
    if math.isnan(f) or math.isinf(f):
        raise EditInputError(f"'{key}' must be a finite number")
    if lo is not None:
        f = max(lo, f)
    if hi is not None:
        f = min(hi, f)
    return f


def _box(item: dict) -> tuple[float, float, float, float]:
    x = _num(item, "x", lo=-0.5, hi=1.5)
    y = _num(item, "y", lo=-0.5, hi=1.5)
    w = _num(item, "w", lo=0.0, hi=2.0)
    h = _num(item, "h", lo=0.0, hi=2.0)
    return x, y, w, h


def _page_no(item: dict, page_count: int) -> int:
    try:
        p = int(item.get("page", 1))
    except (TypeError, ValueError) as exc:
        raise EditInputError("'page' must be a whole number") from exc
    if not 1 <= p <= page_count:
        raise EditInputError(f"Page {p} doesn't exist — this PDF has {page_count} page(s)")
    return p


def _decode_image(data: Any) -> Image.Image:
    if not isinstance(data, str) or not data:
        raise EditInputError("Image item has no image data")
    payload = data.split(",", 1)[1] if data.startswith("data:") else data
    try:
        raw = base64.b64decode(payload, validate=False)
        img = Image.open(io.BytesIO(raw))
        img.load()
    except (binascii.Error, UnidentifiedImageError, OSError) as exc:
        raise EditInputError("Couldn't read the image you added — try a PNG or JPG") from exc
    if img.width * img.height > 40_000_000:
        raise EditInputError("Image is too large")
    return img


# --------------------------------------------------------------------------
# fonts
# --------------------------------------------------------------------------

_STD_FONTS = {
    ("sans", False, False): "Helvetica",
    ("sans", True, False): "Helvetica-Bold",
    ("sans", False, True): "Helvetica-Oblique",
    ("sans", True, True): "Helvetica-BoldOblique",
    ("serif", False, False): "Times-Roman",
    ("serif", True, False): "Times-Bold",
    ("serif", False, True): "Times-Italic",
    ("serif", True, True): "Times-BoldItalic",
    ("mono", False, False): "Courier",
    ("mono", True, False): "Courier-Bold",
    ("mono", False, True): "Courier-Oblique",
    ("mono", True, True): "Courier-BoldOblique",
}

# fonts-dejavu-core (installed in Dockerfile.api) — used only when the text
# has characters outside Latin-1, which the 14 standard PDF fonts can't show.
_UNICODE_FONT_FILES = {
    ("sans", False): "DejaVuSans.ttf",
    ("sans", True): "DejaVuSans-Bold.ttf",
    ("serif", False): "DejaVuSerif.ttf",
    ("serif", True): "DejaVuSerif-Bold.ttf",
    ("mono", False): "DejaVuSansMono.ttf",
    ("mono", True): "DejaVuSansMono-Bold.ttf",
}
_FONT_DIRS = [Path("/usr/share/fonts/truetype/dejavu"), Path("/usr/share/fonts/dejavu")]
_registered: dict[str, str | None] = {}


def _unicode_font(family: str, bold: bool) -> str | None:
    fname = _UNICODE_FONT_FILES.get((family, bold)) or _UNICODE_FONT_FILES[("sans", bold)]
    if fname in _registered:
        return _registered[fname]
    name = None
    for d in _FONT_DIRS:
        path = d / fname
        if path.exists():
            name = "TH-" + fname.removesuffix(".ttf")
            pdfmetrics.registerFont(TTFont(name, str(path)))
            break
    _registered[fname] = name
    return name


def _pick_font(text: str, family: str, bold: bool, italic: bool) -> str:
    family = family if family in ("sans", "serif", "mono") else "sans"
    try:
        text.encode("latin-1")
        return _STD_FONTS[(family, bold, italic)]
    except UnicodeEncodeError:
        return _unicode_font(family, bold) or _STD_FONTS[(family, bold, italic)]


# --------------------------------------------------------------------------
# drawing
# --------------------------------------------------------------------------


def _draw_item(c: canvas.Canvas, item: dict, vw: float, vh: float) -> None:
    """Draw one item in view-local coordinates (origin bottom-left, pts)."""
    kind = item.get("type")

    def to_local(u: float, v: float) -> tuple[float, float]:
        return u * vw, (1 - v) * vh

    c.saveState()
    try:
        if kind in ("rect", "ellipse", "highlight", "whiteout"):
            x, y, w, h = _box(item)
            lx, ly = to_local(x, y + h)
            pw, ph = w * vw, h * vh
            if kind == "highlight":
                c.setFillColorRGB(*_color(item.get("color"), "#ffe14d"))
                c.setFillAlpha(_num(item, "opacity", 0.35, 0.05, 1))
                c.rect(lx, ly, pw, ph, stroke=0, fill=1)
            elif kind == "whiteout":
                c.setFillColorRGB(*_color(item.get("color"), "#ffffff"))
                c.rect(lx, ly, pw, ph, stroke=0, fill=1)
            else:
                stroke_w = _num(item, "stroke_width", 2, 0, 50)
                alpha = _num(item, "opacity", 1, 0.05, 1)
                fill = item.get("fill")
                do_fill = bool(fill)
                if do_fill:
                    c.setFillColorRGB(*_color(fill))
                    c.setFillAlpha(alpha)
                c.setStrokeColorRGB(*_color(item.get("color"), "#e53935"))
                c.setStrokeAlpha(alpha)
                c.setLineWidth(stroke_w)
                do_stroke = stroke_w > 0
                if kind == "rect":
                    c.rect(lx, ly, pw, ph, stroke=int(do_stroke), fill=int(do_fill))
                else:
                    c.ellipse(lx, ly, lx + pw, ly + ph, stroke=int(do_stroke), fill=int(do_fill))

        elif kind == "line":
            x1, y1 = _num(item, "x1"), _num(item, "y1")
            x2, y2 = _num(item, "x2"), _num(item, "y2")
            (ax, ay), (bx, by) = to_local(x1, y1), to_local(x2, y2)
            width = _num(item, "stroke_width", 2, 0.25, 50)
            c.setStrokeColorRGB(*_color(item.get("color"), "#e53935"))
            c.setFillColorRGB(*_color(item.get("color"), "#e53935"))
            c.setStrokeAlpha(_num(item, "opacity", 1, 0.05, 1))
            c.setLineWidth(width)
            c.setLineCap(1)
            c.line(ax, ay, bx, by)
            if item.get("arrow"):
                ang = math.atan2(by - ay, bx - ax)
                size = max(6.0, width * 4)
                p = c.beginPath()
                p.moveTo(bx, by)
                p.lineTo(bx - size * math.cos(ang - 0.45), by - size * math.sin(ang - 0.45))
                p.lineTo(bx - size * math.cos(ang + 0.45), by - size * math.sin(ang + 0.45))
                p.close()
                c.drawPath(p, stroke=0, fill=1)

        elif kind == "ink":
            pts = item.get("points")
            if not isinstance(pts, list) or len(pts) < 2:
                raise EditInputError("Freehand drawing needs at least two points")
            if len(pts) > 20_000:
                raise EditInputError("Freehand drawing has too many points")
            c.setStrokeColorRGB(*_color(item.get("color"), "#1e40af"))
            c.setStrokeAlpha(_num(item, "opacity", 1, 0.05, 1))
            c.setLineWidth(_num(item, "stroke_width", 2, 0.25, 50))
            c.setLineCap(1)
            c.setLineJoin(1)
            path = c.beginPath()
            for i, pt in enumerate(pts):
                if not isinstance(pt, (list, tuple)) or len(pt) != 2:
                    raise EditInputError("Freehand points must be [x, y] pairs")
                lx, ly = to_local(_num({"v": pt[0]}, "v"), _num({"v": pt[1]}, "v"))
                path.moveTo(lx, ly) if i == 0 else path.lineTo(lx, ly)
            c.drawPath(path, stroke=1, fill=0)

        elif kind == "text":
            text = str(item.get("text") or "")
            if not text.strip():
                return
            if len(text) > 20_000:
                raise EditInputError("Text item is too long")
            x, y, w, h = _box(item)
            size = _num(item, "size", 12, 2, 400)
            font = _pick_font(text, str(item.get("font") or "sans"), bool(item.get("bold")), bool(item.get("italic")))
            c.setFillColorRGB(*_color(item.get("color"), "#111111"))
            c.setFont(font, size)
            left, top = to_local(x, y)
            align = item.get("align", "left")
            box_w = w * vw
            # Matches the editor's CSS (line-height: 1.2) closely enough that
            # what you see in the browser is where it lands in the PDF.
            for i, line in enumerate(text.split("\n")):
                baseline = top - size * 0.93 - i * size * 1.2
                if align == "center" and box_w:
                    c.drawCentredString(left + box_w / 2, baseline, line)
                elif align == "right" and box_w:
                    c.drawRightString(left + box_w, baseline, line)
                else:
                    c.drawString(left, baseline, line)

        elif kind == "image":
            x, y, w, h = _box(item)
            img = _decode_image(item.get("data"))
            if img.mode not in ("RGB", "RGBA", "L", "LA"):
                img = img.convert("RGBA")
            lx, ly = to_local(x, y + h)
            c.drawImage(ImageReader(img), lx, ly, w * vw, h * vh, mask="auto")

        else:
            raise EditInputError(f"Unknown item type {kind!r}")
    finally:
        c.restoreState()


def _overlay_items(writer: PdfWriter, items: list[dict]) -> int:
    """Burn `items` into the writer's pages. Returns how many were drawn."""
    if not items:
        return 0
    if len(items) > MAX_ITEMS:
        raise EditInputError(f"Too many edits (max {MAX_ITEMS})")
    page_count = len(writer.pages)
    by_page: dict[int, list[dict]] = {}
    for item in items:
        if not isinstance(item, dict):
            raise EditInputError("Each edit must be an object")
        by_page.setdefault(_page_no(item, page_count), []).append(item)

    drawn = 0
    for page_no, page_items in sorted(by_page.items()):
        page = writer.pages[page_no - 1]
        ax, ay, vw, vh, rot = _view_frame(page)
        box = page.mediabox
        size = (max(float(box.right), 1.0) + 10, max(float(box.top), 1.0) + 10)
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=size)
        c.translate(ax, ay)
        c.rotate(rot)
        for it in page_items:
            _draw_item(c, it, vw, vh)
            drawn += 1
        c.showPage()
        c.save()
        overlay = PdfReader(io.BytesIO(buf.getvalue())).pages[0]
        page.merge_page(overlay, over=True)
    return drawn


# --------------------------------------------------------------------------
# forms
# --------------------------------------------------------------------------


def _fill_form(writer: PdfWriter, fields: dict[str, Any], flatten: bool) -> int:
    existing = writer.get_fields() or {}
    if not existing:
        raise EditInputError("This PDF has no fillable form fields")
    unknown = [k for k in fields if k not in existing]
    if unknown:
        raise EditInputError(f"Unknown form field(s): {', '.join(unknown[:5])}")

    values: dict[str, Any] = {}
    for name, value in fields.items():
        ftype = existing[name].get("/FT")
        if ftype == "/Btn":
            states = existing[name].get("/_States_", []) or []
            on = next((s for s in states if s != "/Off"), "/Yes")
            if isinstance(value, bool):
                values[name] = on if value else "/Off"
            else:
                sval = str(value)
                values[name] = sval if sval.startswith("/") else f"/{sval}"
        elif isinstance(value, list):
            values[name] = [str(v) for v in value]
        else:
            values[name] = "" if value is None else str(value)

    writer.set_need_appearances_writer(True)
    for page in writer.pages:
        if page.get("/Annots"):
            writer.update_page_form_field_values(page, values, auto_regenerate=False, flatten=flatten)
    if flatten:
        _drop_form_widgets(writer)
    return len(values)


def _drop_form_widgets(writer: PdfWriter) -> None:
    """After pypdf has drawn field appearances into page content, remove the
    now-redundant interactive widgets so the result can't be re-edited."""
    from pypdf.generic import ArrayObject, NameObject

    for page in writer.pages:
        annots = page.get("/Annots")
        if not annots:
            continue
        keep = ArrayObject(a for a in annots if a.get_object().get("/Subtype") != "/Widget")
        if keep:
            page[NameObject("/Annots")] = keep
        else:
            del page["/Annots"]
    root = writer._root_object
    if "/AcroForm" in root:
        del root["/AcroForm"]


# --------------------------------------------------------------------------
# redaction
# --------------------------------------------------------------------------


def _find_terms(pdf_path: Path, terms: list[str]) -> list[dict]:
    """Locate each search term with `pdftotext -bbox` (poppler). Returns
    view-normalised boxes like the frontend sends."""
    out = pdf_path.with_suffix(".bbox.html")
    run(["pdftotext", "-cropbox", "-bbox", str(pdf_path), str(out)], timeout=120)
    xml = out.read_text(encoding="utf-8", errors="replace")
    xml = re.sub(r"<!DOCTYPE[^>]*>", "", xml)
    xml = re.sub(r'\sxmlns="[^"]+"', "", xml, count=1)
    root = ET.fromstring(xml)

    wanted = [[t.casefold() for t in term.split()] for term in terms if term.split()]
    boxes: list[dict] = []
    for page_no, page_el in enumerate(root.iter("page"), start=1):
        pw, ph = float(page_el.get("width", 1)), float(page_el.get("height", 1))
        words = [
            (
                (w.text or "").casefold(),
                float(w.get("xMin")), float(w.get("yMin")), float(w.get("xMax")), float(w.get("yMax")),
            )
            for w in page_el.iter("word")
        ]
        norm = [re.sub(r"^\W+|\W+$", "", wd[0]) for wd in words]
        for tokens in wanted:
            n = len(tokens)
            for i in range(len(words) - n + 1):
                window = norm[i : i + n]
                if n == 1:
                    hit = tokens[0] in words[i][0]
                else:
                    hit = window == [re.sub(r"^\W+|\W+$", "", t) for t in tokens]
                if not hit:
                    continue
                span = words[i : i + n]
                x0 = min(s[1] for s in span)
                y0 = min(s[2] for s in span)
                x1 = max(s[3] for s in span)
                y1 = max(s[4] for s in span)
                pad = 1.0
                boxes.append({
                    "page": page_no,
                    "x": (x0 - pad) / pw, "y": (y0 - pad) / ph,
                    "w": (x1 - x0 + 2 * pad) / pw, "h": (y1 - y0 + 2 * pad) / ph,
                })
    return boxes


def _redact(writer: PdfWriter, src_pdf: Path, redact: dict) -> tuple[int, int]:
    """Rasterise every page that has a redaction, burn black boxes into the
    pixels, and rebuild that page from the image alone. Returns
    (pages_redacted, boxes_applied)."""
    page_count = len(writer.pages)
    boxes = list(redact.get("boxes") or [])
    terms = [str(t) for t in (redact.get("terms") or []) if str(t).strip()]
    if len(terms) > 100:
        raise EditInputError("Too many search terms (max 100)")
    if terms:
        boxes += _find_terms(src_pdf, terms)
    if not boxes:
        if terms:
            raise EditInputError("None of your search terms were found in this PDF")
        raise EditInputError("Mark at least one area or enter a word to redact")

    dpi = int(_num(redact, "dpi", 150, 72, 300))
    by_page: dict[int, list[tuple[float, float, float, float]]] = {}
    for b in boxes:
        if not isinstance(b, dict):
            raise EditInputError("Each redaction box must be an object")
        by_page.setdefault(_page_no(b, page_count), []).append(_box(b))
    if len(by_page) > MAX_PAGES_TO_RASTERISE:
        raise EditInputError(f"Redaction is limited to {MAX_PAGES_TO_RASTERISE} pages per file")

    d = src_pdf.parent
    for page_no, page_boxes in by_page.items():
        prefix = d / f"r{page_no}"
        run(["pdftoppm", "-cropbox", "-r", str(dpi), "-f", str(page_no), "-l", str(page_no), "-png", "-singlefile",
             str(src_pdf), str(prefix)], timeout=120)
        img = Image.open(f"{prefix}.png").convert("RGB")
        draw = ImageDraw.Draw(img)
        for x, y, w, h in page_boxes:
            draw.rectangle(
                [math.floor(x * img.width), math.floor(y * img.height),
                 math.ceil((x + w) * img.width), math.ceil((y + h) * img.height)],
                fill=(0, 0, 0),
            )
        _, _, vw, vh, _ = _view_frame(writer.pages[page_no - 1])
        buf = io.BytesIO()
        c = canvas.Canvas(buf, pagesize=(vw, vh))
        jpg = io.BytesIO()
        img.save(jpg, format="PNG", optimize=True)
        c.drawImage(ImageReader(io.BytesIO(jpg.getvalue())), 0, 0, vw, vh)
        c.showPage()
        c.save()
        new_page = PdfReader(io.BytesIO(buf.getvalue())).pages[0]
        _replace_page(writer, page_no - 1, new_page)

    return len(by_page), sum(len(v) for v in by_page.values())


def _replace_page(writer: PdfWriter, index: int, new_page) -> None:
    writer.insert_page(new_page, index)
    writer.remove_page(index + 1)


# --------------------------------------------------------------------------
# engine
# --------------------------------------------------------------------------


class PDFEditorEngine(Engine):
    name = "pdf_editor"

    def __init__(self) -> None:
        self._handlers = {
            "pdf_edit": self._edit,
            "pdf_annotate": self._edit,
            "pdf_sign": self._sign,
            "pdf_fill_form": self._fill,
            "pdf_redact": self._redact,
        }

    def process(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        tool_name = options.get("tool_name")
        handler = self._handlers.get(tool_name)
        if handler is None:
            return EngineResult(ok=False, error=f"PDFEditorEngine has no handler for '{tool_name}'")
        try:
            raw = input_data.read()
            reader = PdfReader(io.BytesIO(raw))
            if reader.is_encrypted:
                return EngineResult(
                    ok=False, refundable=False,
                    error="This PDF is password-protected — remove the password first (Remove PDF Password tool).",
                )
            return handler(raw, reader, options)
        except EditInputError as exc:
            return EngineResult(ok=False, error=str(exc), refundable=False)
        except PyPdfError as exc:
            return EngineResult(ok=False, error=f"{tool_name} failed: couldn't read this PDF ({exc})", refundable=False)
        except Exception as exc:  # noqa: BLE001
            return EngineResult(ok=False, error=f"{tool_name} failed: {exc}")

    # -- helpers --------------------------------------------------------------

    @staticmethod
    def _items(options: dict[str, Any]) -> list[dict]:
        items = options.get("items") or []
        if not isinstance(items, list):
            raise EditInputError("'items' must be a list")
        return items

    @staticmethod
    def _done(writer: PdfWriter, **meta: Any) -> EngineResult:
        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf", meta=meta)

    # -- handlers -------------------------------------------------------------

    def _edit(self, raw: bytes, reader: PdfReader, options: dict[str, Any]) -> EngineResult:
        items = self._items(options)
        if not items:
            raise EditInputError("Add at least one edit before saving")
        writer = PdfWriter(clone_from=reader)
        drawn = _overlay_items(writer, items)
        return self._done(writer, items_applied=drawn)

    def _sign(self, raw: bytes, reader: PdfReader, options: dict[str, Any]) -> EngineResult:
        items = self._items(options)
        if not any(isinstance(i, dict) and i.get("type") == "image" for i in items):
            raise EditInputError("Add your signature to the page first")
        writer = PdfWriter(clone_from=reader)
        drawn = _overlay_items(writer, items)
        return self._done(writer, items_applied=drawn)

    def _fill(self, raw: bytes, reader: PdfReader, options: dict[str, Any]) -> EngineResult:
        fields = options.get("fields") or {}
        if not isinstance(fields, dict):
            raise EditInputError("'fields' must be an object of {field name: value}")
        items = self._items(options)
        if not fields and not items:
            raise EditInputError("Fill in at least one field before saving")
        writer = PdfWriter(clone_from=reader)
        filled = _fill_form(writer, fields, bool(options.get("flatten_form"))) if fields else 0
        drawn = _overlay_items(writer, items)
        return self._done(writer, fields_filled=filled, items_applied=drawn)

    def _redact(self, raw: bytes, reader: PdfReader, options: dict[str, Any]) -> EngineResult:
        redact = options.get("redact") or {}
        if not isinstance(redact, dict):
            raise EditInputError("'redact' must be an object")
        writer = PdfWriter(clone_from=reader)
        with scratch_dir() as d:
            src = d / "in.pdf"
            src.write_bytes(raw)
            pages, boxes = _redact(writer, src, redact)
        # Document info can repeat redacted text (titles, subjects) — clear it.
        kept = {k: v for k, v in (writer.metadata or {}).items() if k not in ("/Title", "/Subject", "/Keywords", "/Author")}
        writer.metadata = None
        writer.add_metadata({**kept, "/Producer": "TweakHub"})
        return self._done(writer, pages_redacted=pages, boxes_applied=boxes)
