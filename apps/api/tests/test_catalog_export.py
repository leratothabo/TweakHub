"""The website's pre-rendered tool pages come from apps/web/lib/catalog.json —
it must match services/tools_catalog.py exactly."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from scripts.export_catalog import OUTPUT, build_catalog, render  # noqa: E402


def test_web_catalog_json_is_up_to_date():
    assert OUTPUT.exists(), "Run: cd apps/api && python -m scripts.export_catalog"
    assert OUTPUT.read_text(encoding="utf-8") == render(), (
        "apps/web/lib/catalog.json is stale — run: cd apps/api && python -m scripts.export_catalog"
    )


def test_slugs_are_unique_and_url_safe():
    slugs = [t["slug"] for t in build_catalog()]
    assert len(slugs) == len(set(slugs))
    assert all(s.replace("-", "").isalnum() and s == s.lower() for s in slugs)


def test_every_tool_is_available():
    """All 207 tools have a real handler now — the ten that used to be
    "Coming soon" (edit/annotate/sign/fill/redact, PDF/A, PDF to Excel/PPT,
    EPUB to PDF, transcription) included."""
    catalog = build_catalog()
    assert [t["name"] for t in catalog if not t["available"]] == []
    by_name = {t["name"]: t for t in catalog}
    for name in ("pdf_sign", "pdf_redact", "pdf_to_pdfa", "pdf_to_excel", "pdf_to_ppt", "epub_to_pdf",
                 "audio_to_text", "pdf_edit", "pdf_annotate", "pdf_fill_form",
                 "pdf_merge", "png_to_jpg", "image_bg_remove", "video_trim", "invoice_generator"):
        assert by_name[name]["available"] is True, name
