"""
PDFEditorEngine — pdf_edit / pdf_annotate / pdf_sign / pdf_fill_form /
pdf_redact. Everything here runs real PDFs through the real engine and
checks the *output* (rendered pixels via poppler, extracted text via
pypdf/pdftotext, form values) — not just "produced a file".
"""
import base64
import io
import os
import shutil
import subprocess
import sys
import tempfile

import pytest
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject, NumberObject, RectangleObject
from reportlab.pdfgen import canvas

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from services.engines import PDFEditorEngine  # noqa: E402

needs_poppler = pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="poppler-utils not installed")

ENGINE = PDFEditorEngine()


def _run(tool, pdf_bytes, **options):
    return ENGINE.process(io.BytesIO(pdf_bytes), {"tool_name": tool, **options})


def _make_pdf(pages=1, size=(400, 600), rotate=0, cropbox=None, texts=None):
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=size)
    for i in range(pages):
        c.setFont("Helvetica", 20)
        for x, y, t in (texts or {}).get(i, []):
            c.drawString(x, y, t)
        c.showPage()
    c.save()
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(buf.getvalue())))
    for p in w.pages:
        if rotate:
            p[NameObject("/Rotate")] = NumberObject(rotate)
        if cropbox:
            p.cropbox = RectangleObject(cropbox)
    out = io.BytesIO()
    w.write(out)
    return out.getvalue()


def _render(pdf_bytes, page=1, dpi=72) -> Image.Image:
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "a.pdf")
        with open(src, "wb") as f:
            f.write(pdf_bytes)
        subprocess.run(
            ["pdftoppm", "-cropbox", "-r", str(dpi), "-f", str(page), "-l", str(page), "-png", "-singlefile",
             src, os.path.join(d, "o")],
            check=True,
        )
        return Image.open(os.path.join(d, "o.png")).convert("L").copy()


def _png_data_url(color=(20, 40, 200, 255), size=(60, 20)) -> str:
    img = Image.new("RGBA", size, color)
    buf = io.BytesIO()
    img.save(buf, "PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


BOX = {"type": "rect", "page": 1, "x": 0.1, "y": 0.2, "w": 0.3, "h": 0.1, "fill": "#000000", "color": "#000000"}


# -- geometry: view-normalised coordinates land where the user put them -------


@needs_poppler
@pytest.mark.parametrize("rotate", [0, 90, 180, 270])
@pytest.mark.parametrize("cropbox", [None, (50, 100, 350, 550)])
def test_box_lands_where_placed_for_every_rotation_and_cropbox(rotate, cropbox):
    result = _run("pdf_edit", _make_pdf(rotate=rotate, cropbox=cropbox), items=[BOX])
    assert result.ok, result.error
    img = _render(result.output_bytes)
    w, h = img.size
    assert img.getpixel((int(0.25 * w), int(0.25 * h))) < 50  # inside the box: black
    assert img.getpixel((int(0.05 * w), int(0.25 * h))) > 200  # left of it: white
    assert img.getpixel((int(0.25 * w), int(0.35 * h))) > 200  # below it: white


@needs_poppler
def test_line_ink_ellipse_highlight_and_whiteout_draw():
    pdf = _make_pdf(texts={0: [(50, 500, "Cover me")]})
    items = [
        {"type": "whiteout", "page": 1, "x": 0.1, "y": 0.13, "w": 0.4, "h": 0.06},
        {"type": "line", "page": 1, "x1": 0.1, "y1": 0.5, "x2": 0.9, "y2": 0.5, "color": "#000000", "stroke_width": 4,
         "arrow": True},
        {"type": "ink", "page": 1, "points": [[0.1, 0.7], [0.5, 0.7], [0.9, 0.7]], "color": "#000000",
         "stroke_width": 4},
        {"type": "ellipse", "page": 1, "x": 0.6, "y": 0.8, "w": 0.2, "h": 0.1, "fill": "#000000"},
        {"type": "highlight", "page": 1, "x": 0.1, "y": 0.85, "w": 0.3, "h": 0.05, "color": "#ffff00"},
    ]
    result = _run("pdf_annotate", pdf, items=items)
    assert result.ok, result.error
    assert result.meta["items_applied"] == 5
    img = _render(result.output_bytes)
    w, h = img.size
    assert img.getpixel((int(0.5 * w), int(0.5 * h))) < 80   # line
    assert img.getpixel((int(0.5 * w), int(0.7 * h))) < 80   # ink
    assert img.getpixel((int(0.7 * w), int(0.85 * h))) < 80  # ellipse centre
    hl = img.getpixel((int(0.2 * w), int(0.875 * h)))
    assert 150 < hl < 255  # translucent yellow: lighter than black, darker than white
    # The whiteout hides the original text visually.
    region = img.crop((int(0.1 * w) + 2, int(0.13 * h) + 2, int(0.5 * w) - 2, int(0.19 * h) - 2))
    assert region.getextrema()[0] > 240


def test_text_item_is_real_extractable_text_and_supports_unicode():
    items = [
        {"type": "text", "page": 1, "x": 0.1, "y": 0.1, "w": 0.6, "h": 0.1, "text": "Hello TweakHub\nLine two",
         "size": 14, "bold": True},
        {"type": "text", "page": 1, "x": 0.1, "y": 0.4, "w": 0.6, "h": 0.1, "text": "Ŋwedi ẽ Zürich €", "size": 12},
    ]
    result = _run("pdf_edit", _make_pdf(), items=items)
    assert result.ok, result.error
    text = PdfReader(io.BytesIO(result.output_bytes)).pages[0].extract_text()
    assert "Hello TweakHub" in text and "Line two" in text
    assert "Zürich" in text


def test_edit_keeps_other_pages_and_existing_content():
    pdf = _make_pdf(pages=3, texts={0: [(50, 500, "First")], 2: [(50, 500, "Third")]})
    result = _run("pdf_edit", pdf, items=[{**BOX, "page": 2}])
    assert result.ok, result.error
    reader = PdfReader(io.BytesIO(result.output_bytes))
    assert len(reader.pages) == 3
    assert "First" in reader.pages[0].extract_text()
    assert "Third" in reader.pages[2].extract_text()


@needs_poppler
def test_sign_places_signature_image():
    sig = {"type": "image", "page": 1, "x": 0.5, "y": 0.8, "w": 0.3, "h": 0.1, "data": _png_data_url()}
    result = _run("pdf_sign", _make_pdf(), items=[sig])
    assert result.ok, result.error
    img = _render(result.output_bytes)
    w, h = img.size
    assert img.getpixel((int(0.65 * w), int(0.85 * h))) < 120  # the blue signature block
    assert img.getpixel((int(0.2 * w), int(0.85 * h))) > 240


def test_sign_requires_a_signature():
    result = _run("pdf_sign", _make_pdf(), items=[{**BOX, "type": "text", "text": "date"}])
    assert result.ok is False and result.refundable is False
    assert "signature" in result.error.lower()


@pytest.mark.parametrize("bad_items, message", [
    ([], "at least one"),
    ([{**BOX, "page": 9}], "doesn't exist"),
    ([{**BOX, "type": "laser"}], "Unknown item type"),
    ([{**BOX, "color": "red"}], "Invalid colour"),
    ([{"type": "image", "page": 1, "x": 0, "y": 0, "w": 0.1, "h": 0.1, "data": "data:image/png;base64,AAAA"}],
     "Couldn't read the image"),
    ([{"type": "ink", "page": 1, "points": [[0.1, 0.1]]}], "two points"),
])
def test_bad_edits_are_clean_non_refundable_errors(bad_items, message):
    result = _run("pdf_edit", _make_pdf(), items=bad_items)
    assert result.ok is False
    assert result.refundable is False
    assert message in result.error


def test_encrypted_pdf_is_rejected_cleanly():
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(_make_pdf())))
    w.encrypt("secret")
    buf = io.BytesIO()
    w.write(buf)
    result = _run("pdf_edit", buf.getvalue(), items=[BOX])
    assert result.ok is False and result.refundable is False
    assert "password" in result.error.lower()


# -- forms ---------------------------------------------------------------------


def _form_pdf() -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=(400, 600))
    form = c.acroForm
    c.drawString(30, 540, "Name:")
    form.textfield(name="full_name", x=80, y=530, width=200, height=20)
    form.checkbox(name="agree", x=80, y=480, size=16)
    form.radio(name="size", value="small", x=80, y=440, selected=False)
    form.radio(name="size", value="large", x=120, y=440, selected=False)
    form.choice(name="country", value="ZA", options=["ZA", "KE", "NG"], x=80, y=400, width=100, height=20)
    c.showPage()
    c.save()
    return buf.getvalue()


FORM_VALUES = {"full_name": "Lerato Madisa", "agree": True, "size": "large", "country": "KE"}


def test_fill_form_sets_every_field_type_and_stays_fillable():
    result = _run("pdf_fill_form", _form_pdf(), fields=FORM_VALUES)
    assert result.ok, result.error
    assert result.meta["fields_filled"] == 4
    fields = PdfReader(io.BytesIO(result.output_bytes)).get_fields()
    assert fields["full_name"]["/V"] == "Lerato Madisa"
    assert fields["agree"]["/V"] == "/Yes"
    assert fields["size"]["/V"] == "/large"
    assert fields["country"]["/V"] == "KE"


def test_fill_form_flatten_bakes_values_into_page():
    result = _run("pdf_fill_form", _form_pdf(), fields=FORM_VALUES, flatten_form=True)
    assert result.ok, result.error
    reader = PdfReader(io.BytesIO(result.output_bytes))
    assert not reader.get_fields()  # no longer interactive
    assert "Lerato Madisa" in reader.pages[0].extract_text()


def test_fill_form_rejects_unknown_fields_and_non_forms():
    bad = _run("pdf_fill_form", _form_pdf(), fields={"nope": "x"})
    assert bad.ok is False and bad.refundable is False and "nope" in bad.error
    no_form = _run("pdf_fill_form", _make_pdf(), fields={"a": "b"})
    assert no_form.ok is False and no_form.refundable is False and "no fillable" in no_form.error


def test_fill_form_with_only_placed_text_works_on_flat_forms():
    # A "form" that's just a printed page: people type onto it instead.
    items = [{"type": "text", "page": 1, "x": 0.2, "y": 0.1, "w": 0.5, "h": 0.05, "text": "Typed on top"}]
    result = _run("pdf_fill_form", _make_pdf(), items=items)
    assert result.ok, result.error
    assert "Typed on top" in PdfReader(io.BytesIO(result.output_bytes)).pages[0].extract_text()


# -- redaction -----------------------------------------------------------------


def _pdftotext(pdf_bytes) -> str:
    with tempfile.TemporaryDirectory() as d:
        src = os.path.join(d, "a.pdf")
        with open(src, "wb") as f:
            f.write(pdf_bytes)
        return subprocess.run(["pdftotext", src, "-"], capture_output=True, text=True, check=True).stdout


@needs_poppler
@pytest.mark.parametrize("rotate", [0, 90])
def test_redact_term_removes_the_text_from_the_file_not_just_covers_it(rotate):
    pdf = _make_pdf(pages=2, rotate=rotate, texts={0: [(50, 500, "Account 99887766"), (50, 300, "Public words")],
                                                  1: [(50, 500, "Untouched page")]})
    assert "99887766" in _pdftotext(pdf)
    result = _run("pdf_redact", pdf, redact={"terms": ["99887766"]})
    assert result.ok, result.error
    assert result.meta == {"pages_redacted": 1, "boxes_applied": 1}
    out_text = _pdftotext(result.output_bytes)
    assert "99887766" not in out_text
    assert "Account" not in out_text  # the whole redacted page is now pixels only
    assert "Untouched page" in out_text  # other pages stay real text
    raw = result.output_bytes
    assert b"99887766" not in raw

    # The black box is over the term and the rest of the page is still visible.
    before, after = _render(pdf), _render(result.output_bytes)
    assert before.size == after.size  # rotation/size preserved
    from PIL import ImageChops

    changed = ImageChops.difference(before, after).point(lambda p: 255 if p > 128 else 0).getbbox()
    assert changed is not None


@needs_poppler
def test_redact_manual_boxes():
    pdf = _make_pdf(texts={0: [(50, 500, "Secret")]})
    result = _run("pdf_redact", pdf, redact={"boxes": [{"page": 1, "x": 0.1, "y": 0.1, "w": 0.4, "h": 0.1}]})
    assert result.ok, result.error
    img = _render(result.output_bytes)
    w, h = img.size
    assert img.getpixel((int(0.3 * w), int(0.15 * h))) < 20
    assert "Secret" not in _pdftotext(result.output_bytes)


@needs_poppler
def test_redact_errors_are_user_errors():
    pdf = _make_pdf(texts={0: [(50, 500, "Hello")]})
    nothing = _run("pdf_redact", pdf, redact={})
    assert nothing.ok is False and nothing.refundable is False
    not_found = _run("pdf_redact", pdf, redact={"terms": ["zebra"]})
    assert not_found.ok is False and not_found.refundable is False
    assert "none of your search terms" in not_found.error.lower()
