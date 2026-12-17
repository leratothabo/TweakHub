"""
pdf_to_excel, pdf_to_ppt, epub_to_pdf (services/engines/document_extra.py),
run through DocumentConvertEngine with real generated files and the
output's content checked.
"""
import io
import os
import shutil
import sys
import zipfile

import pytest
from openpyxl import load_workbook
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE
from pypdf import PdfReader
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.pdfgen import canvas
from reportlab.platypus import Paragraph, SimpleDocTemplate, Table, TableStyle

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from services.engines import DocumentConvertEngine  # noqa: E402
from services.engines.document_convert import _find_chromium  # noqa: E402

ENGINE = DocumentConvertEngine()
needs_poppler = pytest.mark.skipif(shutil.which("pdftoppm") is None, reason="poppler-utils not installed")


def _run(tool, data, **opts):
    return ENGINE.process(io.BytesIO(data), {"tool_name": tool, **opts})


@pytest.fixture(scope="module")
def table_pdf() -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=letter)
    t = Table([["Item", "Qty", "Price"], ["Apples", "3", "1,250.50"], ["Pears", "10", "(20)"]])
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.black)]))
    doc.build([Paragraph("Quarterly report", getSampleStyleSheet()["Title"]), t])
    return buf.getvalue()


# -- PDF to Excel -------------------------------------------------------------


def test_pdf_to_excel_extracts_ruled_table_with_numbers(table_pdf):
    result = _run("pdf_to_excel", table_pdf)
    assert result.ok, result.error
    assert result.meta["tables"] == 1
    ws = load_workbook(io.BytesIO(result.output_bytes)).active
    rows = list(ws.values)
    assert rows[0] == ("Item", "Qty", "Price")
    assert rows[1] == ("Apples", 3, 1250.5)  # thousands separator parsed
    assert rows[2] == ("Pears", 10, -20)  # accounting negative parsed
    assert ws["A1"].font.bold


def test_pdf_to_excel_falls_back_to_column_layout_without_ruling_lines():
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for i, (a, b) in enumerate([("Name", "Amount"), ("Rent", "8000"), ("Food", "2500")]):
        c.drawString(72, 700 - i * 20, a)
        c.drawString(300, 700 - i * 20, b)
    c.showPage()
    c.save()
    result = _run("pdf_to_excel", buf.getvalue())
    assert result.ok, result.error
    values = [v for row in load_workbook(io.BytesIO(result.output_bytes)).active.values for v in row if v is not None]
    assert "Rent" in values and 8000 in values and 2500 in values


def test_pdf_to_excel_single_sheet_mode(table_pdf):
    result = _run("pdf_to_excel", table_pdf, mode="single_sheet")
    assert result.ok, result.error
    wb = load_workbook(io.BytesIO(result.output_bytes))
    assert wb.sheetnames == ["Tables"]
    assert wb.active["A1"].value == "Page 1 · Table 1"


def test_pdf_to_excel_scanned_or_garbage_input_is_user_error():
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.rect(100, 100, 200, 200, fill=1)  # an "image-only" page: no text at all
    c.showPage()
    c.save()
    blank = _run("pdf_to_excel", buf.getvalue())
    assert blank.ok is False and blank.refundable is False and "OCR" in blank.error
    garbage = _run("pdf_to_excel", b"not a pdf")
    assert garbage.ok is False and garbage.refundable is False


# -- PDF to PowerPoint --------------------------------------------------------


@needs_poppler
def test_pdf_to_ppt_editable_mode_has_real_text_boxes(table_pdf):
    result = _run("pdf_to_ppt", table_pdf)
    assert result.ok, result.error
    prs = Presentation(io.BytesIO(result.output_bytes))
    assert len(prs.slides) == 1
    # Slide matches the page's aspect ratio (US Letter, portrait).
    assert abs(prs.slide_width / prs.slide_height - 612 / 792) < 0.01
    slide = prs.slides[0]
    kinds = [s.shape_type for s in slide.shapes]
    assert kinds[0] == MSO_SHAPE_TYPE.PICTURE  # background
    texts = [s.text_frame.text for s in slide.shapes if s.has_text_frame]
    assert "Quarterly report" in texts
    assert "Apples" in texts and "1,250.50" in texts  # cells stay separate boxes
    assert "Quarterly report" in slide.notes_slide.notes_text_frame.text


@needs_poppler
def test_pdf_to_ppt_image_mode_one_picture_per_page():
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    for i in range(3):
        c.drawString(100, 700, f"Slide {i + 1}")
        c.showPage()
    c.save()
    result = _run("pdf_to_ppt", buf.getvalue(), mode="image")
    assert result.ok, result.error
    prs = Presentation(io.BytesIO(result.output_bytes))
    assert len(prs.slides) == 3
    for i, slide in enumerate(prs.slides):
        assert [s.shape_type for s in slide.shapes] == [MSO_SHAPE_TYPE.PICTURE]
        assert f"Slide {i + 1}" in slide.notes_slide.notes_text_frame.text


def test_pdf_to_ppt_bad_mode():
    result = _run("pdf_to_ppt", b"%PDF-1.4", mode="nope")
    assert result.ok is False and result.refundable is False


# -- EPUB to PDF ----------------------------------------------------------------

PNG_1PX = bytes.fromhex(
    "89504e470d0a1a0a0000000d4948445200000001000000010806000000"
    "1f15c4890000000d49444154789c6360f8cfc0f01f0005000201e2c2f0360000000049454e44ae426082"
)


def _epub() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("mimetype", "application/epub+zip")
        z.writestr("META-INF/container.xml",
                   '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
                   '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>'
                   "</rootfiles></container>")
        z.writestr("OEBPS/content.opf",
                   '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0">'
                   '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>My Test Book</dc:title>'
                   "<dc:creator>Lerato</dc:creator></metadata><manifest>"
                   '<item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>'
                   '<item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>'
                   '<item id="css" href="style.css" media-type="text/css"/>'
                   '<item id="img" href="images/dot.png" media-type="image/png"/>'
                   '</manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>')
        z.writestr("OEBPS/style.css", "h1 { color: #c00 }")
        z.writestr("OEBPS/images/dot.png", PNG_1PX)
        z.writestr("OEBPS/text/ch1.xhtml",
                   '<html xmlns="http://www.w3.org/1999/xhtml"><head><link rel="stylesheet" href="../style.css"/>'
                   '</head><body><h1>Chapter One</h1><p>It was a dark night.</p>'
                   '<img src="../images/dot.png" alt="dot"/><a href="ch2.xhtml">next</a></body></html>')
        z.writestr("OEBPS/text/ch2.xhtml",
                   '<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>Chapter Two</h1><p>The end.</p></body></html>')
    return buf.getvalue()


@pytest.mark.skipif(not _find_chromium(), reason="no Chromium available for Playwright")
def test_epub_to_pdf_keeps_spine_order_title_page_and_page_breaks():
    result = _run("epub_to_pdf", _epub())
    assert result.ok, result.error
    assert result.meta == {"chapters": 2, "title": "My Test Book"}
    pages = [p.extract_text() for p in PdfReader(io.BytesIO(result.output_bytes)).pages]
    assert len(pages) == 3  # title page + one page per chapter
    assert "My Test Book" in pages[0] and "Lerato" in pages[0]
    assert "Chapter One" in pages[1] and "dark night" in pages[1]
    assert "Chapter Two" in pages[2]


def test_epub_inlines_images_and_rewrites_links():
    from services.engines import document_extra

    captured = {}

    def fake_render(html: str) -> bytes:
        captured["html"] = html
        return b"%PDF-1.4 fake"

    result = document_extra.epub_to_pdf(io.BytesIO(_epub()), {}, fake_render)
    assert result.ok
    html = captured["html"]
    assert 'src="data:image/png;base64,' in html
    assert 'href="#ch1"' in html  # cross-chapter link points inside the PDF
    assert "color: #c00" in html  # the book's stylesheet is kept


def test_epub_to_pdf_rejects_non_epubs():
    for data in (b"not a zip", _zip_without_container()):
        result = _run("epub_to_pdf", data)
        assert result.ok is False and result.refundable is False


def _zip_without_container() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("hello.txt", "hi")
    return buf.getvalue()
