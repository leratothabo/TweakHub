"""
app/services/engines/pdf_manipulate.py

Real PDF manipulation — merge, split, extract, watermark, rotate, crop,
page numbers, password protect/unlock, repair, compress, reorder. This
replaces the earlier php-pdf stub: php-pdf was never confirmed as a real
maintained project (see docs/engines.md), so this uses a verified,
properly-licensed Python stack instead — pypdf (BSD-3-Clause) for page
operations and encryption, pikepdf (MPL-2.0, wraps qpdf/Apache-2.0) for
repair and compression, reportlab (BSD) for generating overlay content
(watermarks, page numbers).

pdf_to_pdfa is done with pikepdf alone (no Ghostscript, which is AGPL —
see docs/licensing.md): it adds the PDF/A-2B identification (XMP
pdfaid), an sRGB OutputIntent, strips what PDF/A forbids (encryption,
JavaScript, launch actions, embedded files) and reports any fonts that
aren't embedded in the file, since those are the one thing this path
can't fix and a strict validator (veraPDF) would reject. The result's
meta["warnings"] lists them so the website can tell the person.

Signing and redaction live in pdf_editor_engine.py now.
"""
from __future__ import annotations

import io
from typing import Any, BinaryIO

import pikepdf
from pypdf import PdfReader, PdfWriter
from pypdf.errors import PyPdfError
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from .base import Engine, EngineResult


def _parse_page_spec(spec: str, page_count: int) -> list[int]:
    """Parse '1,3,5-7' (1-based, inclusive) into a 0-based index list, in order given."""
    indices: list[int] = []
    for chunk in spec.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        if "-" in chunk:
            start_s, end_s = chunk.split("-", 1)
            start, end = int(start_s), int(end_s)
        else:
            start = end = int(chunk)
        for p in range(start, end + 1):
            if 1 <= p <= page_count:
                indices.append(p - 1)
    return indices


class PdfManipulateEngine(Engine):
    name = "pdf_manipulate"

    def __init__(self) -> None:
        self._handlers = {
            "pdf_merge": self._merge,
            "pdf_split": self._split,
            "pdf_extract_pages": self._extract_pages,
            "pdf_watermark": self._watermark,
            "pdf_rotate": self._rotate,
            "pdf_crop": self._crop,
            "pdf_add_page_numbers": self._add_page_numbers,
            "pdf_protect": self._protect,
            "pdf_unlock": self._unlock,
            "pdf_repair": self._repair,
            "pdf_compress": self._compress,
            "pdf_organize": self._organize,
            "pdf_to_pdfa": self._to_pdfa,
            # pdf_sign / pdf_redact moved to the "edit" engine
            # (pdf_editor_engine.py) — both are placements made in the
            # in-browser editor, like pdf_edit.
        }

    def process(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        tool_name = options.get("tool_name")
        handler = self._handlers.get(tool_name)
        if handler is None:
            return EngineResult(ok=False, error=f"PdfManipulateEngine has no handler for '{tool_name}'")
        try:
            return handler(input_data, options)
        except (PyPdfError, pikepdf.PdfError) as exc:
            # pypdf/pikepdf couldn't parse the uploaded file at all — a
            # malformed/corrupted PDF, not a bug on our side. Not refundable.
            return EngineResult(ok=False, error=f"{tool_name} failed: {exc}", refundable=False)
        except Exception as exc:  # noqa: BLE001 — surface as a clean engine error, not a 500
            return EngineResult(ok=False, error=f"{tool_name} failed: {exc}")

    def _not_implemented(self, reason: str):
        def handler(_input_data, _options):
            return EngineResult(ok=False, error=f"Not implemented: {reason}")

        return handler

    # -- handlers ---------------------------------------------------------

    def _merge(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        extra_files: list[bytes] = options.get("extra_files") or []
        if not extra_files:
            return EngineResult(
                ok=False, error="pdf_merge needs at least one file in options['extra_files']",
                refundable=False,
            )

        writer = pikepdf.new()
        for raw in [input_data.read(), *extra_files]:
            with pikepdf.open(io.BytesIO(raw)) as src:
                writer.pages.extend(src.pages)

        buf = io.BytesIO()
        writer.save(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf",
                             meta={"page_count": len(writer.pages)})

    def _split(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        import zipfile

        reader = PdfReader(input_data)
        page_ranges = options.get("page_ranges")  # e.g. "1-2,3-4"; default: one PDF per page

        groups: list[list[int]]
        if page_ranges:
            groups = [_parse_page_spec(g, len(reader.pages)) for g in page_ranges.split(";")]
            # _parse_page_spec silently drops out-of-range page numbers
            # (see its docstring), so a group like "5-6" against a
            # 3-page PDF parses to []. Writing that as a part would
            # silently produce a valid-looking but empty 0-page PDF
            # inside the zip, with `meta.parts` overcounting how many
            # real outputs there are and nothing anywhere telling the
            # caller a group matched no pages — _extract_pages() already
            # guards the equivalent case; do the same here instead of
            # writing empty parts.
            empty = [g for g, indices in zip(page_ranges.split(";"), groups) if not indices]
            if empty:
                return EngineResult(
                    ok=False,
                    error=f"page_ranges group(s) matched no pages in a {len(reader.pages)}-page PDF: "
                    + ", ".join(g.strip() for g in empty),
                    refundable=False,
                )
        else:
            groups = [[i] for i in range(len(reader.pages))]

        zip_buf = io.BytesIO()
        with zipfile.ZipFile(zip_buf, "w", zipfile.ZIP_DEFLATED) as zf:
            for i, group in enumerate(groups, start=1):
                writer = PdfWriter()
                for idx in group:
                    writer.add_page(reader.pages[idx])
                part_buf = io.BytesIO()
                writer.write(part_buf)
                zf.writestr(f"part_{i:02d}.pdf", part_buf.getvalue())

        return EngineResult(
            ok=True, output_bytes=zip_buf.getvalue(), content_type="application/zip",
            meta={"parts": len(groups)},
        )

    def _extract_pages(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        pages_spec = options.get("pages")
        if not pages_spec:
            return EngineResult(
                ok=False, error="pdf_extract_pages needs options['pages'], e.g. '1,3,5-7'",
                refundable=False,
            )

        reader = PdfReader(input_data)
        indices = _parse_page_spec(pages_spec, len(reader.pages))
        if not indices:
            return EngineResult(ok=False, error=f"No valid pages matched '{pages_spec}'", refundable=False)

        writer = PdfWriter()
        for idx in indices:
            writer.add_page(reader.pages[idx])

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf",
                             meta={"extracted": len(indices)})

    def _watermark(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        text = options.get("text", "TweakHub")
        reader = PdfReader(input_data)

        overlay_buf = io.BytesIO()
        c = canvas.Canvas(overlay_buf, pagesize=letter)
        c.saveState()
        c.setFont("Helvetica-Bold", 60)
        c.setFillGray(0.5, 0.3)
        c.translate(letter[0] / 2, letter[1] / 2)
        c.rotate(45)
        c.drawCentredString(0, 0, text)
        c.restoreState()
        c.save()
        overlay_page = PdfReader(overlay_buf).pages[0]

        writer = PdfWriter()
        for page in reader.pages:
            page.merge_page(overlay_page)
            writer.add_page(page)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _rotate(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        angle = int(options.get("angle", 90))
        if angle % 90 != 0:
            return EngineResult(ok=False, error="angle must be a multiple of 90", refundable=False)

        reader = PdfReader(input_data)
        writer = PdfWriter()
        for page in reader.pages:
            page.rotate(angle)
            writer.add_page(page)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _crop(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        margin_percent = float(options.get("margin_percent", 10))
        # An unbounded margin_percent >= 50 shrinks the mediabox from
        # both sides past the point where lower_left crosses
        # upper_right, producing a negative-width/height (inverted)
        # mediabox that pypdf writes without complaint — most viewers
        # then render the page blank, garbled, or refuse to open it.
        # Reject before that happens rather than silently corrupting
        # every page of the output.
        if not (0 <= margin_percent < 50):
            return EngineResult(
                ok=False, error="margin_percent must be between 0 and 50 (exclusive of 50)",
                refundable=False,
            )
        reader = PdfReader(input_data)
        writer = PdfWriter()
        for page in reader.pages:
            box = page.mediabox
            dx = float(box.width) * margin_percent / 100
            dy = float(box.height) * margin_percent / 100
            page.mediabox.lower_left = (float(box.left) + dx, float(box.bottom) + dy)
            page.mediabox.upper_right = (float(box.right) - dx, float(box.top) - dy)
            writer.add_page(page)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _add_page_numbers(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        start = int(options.get("start", 1))
        reader = PdfReader(input_data)
        writer = PdfWriter()

        for i, page in enumerate(reader.pages):
            width, height = float(page.mediabox.width), float(page.mediabox.height)
            overlay_buf = io.BytesIO()
            c = canvas.Canvas(overlay_buf, pagesize=(width, height))
            c.setFont("Helvetica", 10)
            c.drawCentredString(width / 2, 20, str(start + i))
            c.save()
            overlay_page = PdfReader(overlay_buf).pages[0]
            page.merge_page(overlay_page)
            writer.add_page(page)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _protect(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        password = options.get("password")
        if not password:
            return EngineResult(ok=False, error="pdf_protect needs options['password']", refundable=False)

        reader = PdfReader(input_data)
        writer = PdfWriter()
        for page in reader.pages:
            writer.add_page(page)
        writer.encrypt(user_password=password)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _unlock(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        password = options.get("password")
        if not password:
            return EngineResult(ok=False, error="pdf_unlock needs options['password']", refundable=False)

        reader = PdfReader(input_data)
        if reader.is_encrypted:
            result = reader.decrypt(password)
            if result == 0:
                return EngineResult(ok=False, error="Incorrect password", refundable=False)

        writer = PdfWriter()
        for page in reader.pages:
            writer.add_page(page)

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    def _repair(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        raw = input_data.read()
        try:
            with pikepdf.open(io.BytesIO(raw)) as pdf:
                buf = io.BytesIO()
                pdf.save(buf)
                return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf",
                                     meta={"repaired_with": "pikepdf/qpdf"})
        except pikepdf.PdfError as exc:
            return EngineResult(ok=False, error=f"Could not repair PDF: {exc}", refundable=False)

    def _compress(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        raw = input_data.read()
        with pikepdf.open(io.BytesIO(raw)) as pdf:
            buf = io.BytesIO()
            pdf.save(
                buf,
                compress_streams=True,
                recompress_flate=True,
                object_stream_mode=pikepdf.ObjectStreamMode.generate,
            )
        before, after = len(raw), buf.tell()
        return EngineResult(
            ok=True, output_bytes=buf.getvalue(), content_type="application/pdf",
            meta={"bytes_before": before, "bytes_after": after},
        )

    def _organize(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        order = options.get("order")  # 1-based list, e.g. [3, 1, 2]
        if not order:
            return EngineResult(
                ok=False, error="pdf_organize needs options['order'], e.g. [3, 1, 2]",
                refundable=False,
            )

        reader = PdfReader(input_data)
        writer = PdfWriter()
        for p in order:
            idx = int(p) - 1
            if not (0 <= idx < len(reader.pages)):
                return EngineResult(ok=False, error=f"Page {p} out of range", refundable=False)
            writer.add_page(reader.pages[idx])

        buf = io.BytesIO()
        writer.write(buf)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf")

    # -- PDF/A ----------------------------------------------------------------

    def _to_pdfa(self, input_data: BinaryIO, options: dict[str, Any]) -> EngineResult:
        from PIL import ImageCms

        raw = input_data.read()
        try:
            pdf = pikepdf.open(io.BytesIO(raw))
        except pikepdf.PasswordError:
            return EngineResult(ok=False, refundable=False,
                                error="This PDF is password-protected — remove the password first.")
        warnings: list[str] = []
        with pdf:
            root = pdf.Root
            # Forbidden in PDF/A: JavaScript, launch/JS actions, embedded files
            # (PDF/A-2 only allows embedded PDF/A files — dropped to be safe).
            if "/Names" in root:
                names = root.Names
                for key in ("/JavaScript", "/EmbeddedFiles"):
                    if key in names:
                        del names[key]
                        warnings.append(f"Removed {key[1:]} (not allowed in PDF/A)")
            for key in ("/OpenAction", "/AA"):
                if key in root:
                    act = root[key]
                    if key == "/AA" or (isinstance(act, pikepdf.Dictionary) and act.get("/S") in ("/JavaScript", "/Launch")):
                        del root[key]
            for page in pdf.pages:
                if "/AA" in page.obj:
                    del page.obj["/AA"]
                for annot in page.obj.get("/Annots", []) or []:
                    a = annot.get("/A")
                    if isinstance(a, pikepdf.Dictionary) and a.get("/S") in ("/JavaScript", "/Launch"):
                        del annot["/A"]
                    # PDF/A requires the Print flag on annotations.
                    if annot.get("/Subtype") not in ("/Popup",):
                        annot.F = int(annot.get("/F", 0)) | 4
            if "/AcroForm" in root and "/NeedAppearances" in root.AcroForm:
                del root.AcroForm["/NeedAppearances"]

            # sRGB output intent (ICC profile generated by LittleCMS via Pillow).
            icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
            icc_stream = pikepdf.Stream(pdf, icc)
            icc_stream.N = 3
            intent = pdf.make_indirect(pikepdf.Dictionary(
                Type=pikepdf.Name.OutputIntent,
                S=pikepdf.Name.GTS_PDFA1,
                OutputConditionIdentifier=pikepdf.String("sRGB"),
                Info=pikepdf.String("sRGB IEC61966-2.1"),
                DestOutputProfile=icc_stream,
            ))
            root.OutputIntents = pikepdf.Array([intent])

            with pdf.open_metadata(set_pikepdf_as_editor=False) as meta:
                meta.load_from_docinfo(pdf.docinfo)
                meta["pdfaid:part"] = "2"
                meta["pdfaid:conformance"] = "B"
                meta["xmp:CreatorTool"] = "TweakHub"

            unembedded = _unembedded_fonts(pdf)
            if unembedded:
                warnings.append(
                    "These fonts aren't embedded, so strict PDF/A validators will reject the file: "
                    + ", ".join(sorted(unembedded)[:10])
                    + ". Re-export the original document with fonts embedded, or use Word to PDF from the source file."
                )

            buf = io.BytesIO()
            pdf.save(buf, min_version="1.7", fix_metadata_version=True, encryption=False,
                     object_stream_mode=pikepdf.ObjectStreamMode.preserve)
        return EngineResult(ok=True, output_bytes=buf.getvalue(), content_type="application/pdf",
                            meta={"pdfa": "2B", "warnings": warnings, "unembedded_fonts": sorted(unembedded)})


def _unembedded_fonts(pdf: pikepdf.Pdf) -> set[str]:
    """Names of fonts actually used (a `Tf` in a content stream) on any page
    or form XObject without an embedded font program. Fonts merely listed
    in a resource dictionary but never selected don't count — reportlab,
    for one, always lists Helvetica."""
    missing: set[str] = set()
    seen: set[tuple[int, int]] = set()

    def used_font_names(owner) -> set[str]:
        try:
            ops = pikepdf.parse_content_stream(owner, "Tf")
        except Exception:  # noqa: BLE001 — unreadable stream: assume everything is used
            return {"*"}
        return {str(operands[0]) for operands, _ in ops if operands}

    def visit(owner, resources) -> None:
        if not isinstance(resources, pikepdf.Dictionary):
            return
        used = used_font_names(owner)
        for name, font in (resources.get("/Font") or {}).items():
            if "*" not in used and name not in used:
                continue
            subtype = font.get("/Subtype")
            if subtype == "/Type3":
                continue
            target = font
            if subtype == "/Type0":
                desc = font.get("/DescendantFonts")
                if desc:
                    target = desc[0]
            fd = target.get("/FontDescriptor")
            if fd is None or not any(k in fd for k in ("/FontFile", "/FontFile2", "/FontFile3")):
                missing.add(str(font.get("/BaseFont", "unknown")).lstrip("/"))
        for _, xobj in (resources.get("/XObject") or {}).items():
            if xobj.get("/Subtype") == "/Form" and xobj.objgen not in seen:
                seen.add(xobj.objgen)
                visit(xobj, xobj.get("/Resources"))

    for page in pdf.pages:
        visit(page, page.obj.get("/Resources"))
    return missing
