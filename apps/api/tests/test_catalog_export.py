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


def test_known_stub_tools_are_marked_unavailable():
    by_name = {t["name"]: t for t in build_catalog()}
    for name in ("pdf_sign", "pdf_redact", "pdf_to_pdfa", "pdf_to_excel", "pdf_to_ppt", "epub_to_pdf",
                 "audio_to_text", "pdf_edit", "pdf_annotate", "pdf_fill_form"):
        assert by_name[name]["available"] is False, name
    for name in ("pdf_merge", "png_to_jpg", "image_bg_remove", "video_trim", "invoice_generator"):
        assert by_name[name]["available"] is True, name
