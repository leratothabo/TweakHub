"""
apps/api/scripts/export_catalog.py

Writes the tool catalog (services/tools_catalog.py — the single source of
truth) to apps/web/lib/catalog.json, so the website can pre-render one
page per tool (/tools/<slug>) at build time — better for search engines
and faster to load than fetching the list in the browser first.

Run after adding/renaming a tool:
    cd apps/api && python -m scripts.export_catalog

tests/test_catalog_export.py fails if the JSON is out of date, so a tool
added on the backend can't silently go missing from the website.
"""
from __future__ import annotations

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

OUTPUT = Path(__file__).resolve().parents[2] / "web" / "lib" / "catalog.json"


def _is_available(router, spec) -> bool:
    """False for tools whose engine handler is a documented stub (each
    engine's `_not_implemented(...)` factory), and for the `edit` engine,
    whose only server-side operation (flatten) isn't built yet — the
    website shows these as "Coming soon" instead of letting people spend
    credits on a guaranteed failure."""
    if spec.engine == "edit":
        return False
    engine = router.engines.get(spec.engine)
    handler = getattr(engine, "_handlers", {}).get(spec.name)
    return not (handler is not None and "_not_implemented" in getattr(handler, "__qualname__", ""))


def build_catalog() -> list[dict]:
    from routes.tools import ASYNC_TOOL_NAMES
    from services.tool_router import ToolRouter
    from services.tools_catalog import list_tools

    router = ToolRouter()
    return [
        {
            "name": t.name,
            "slug": t.name.replace("_", "-"),
            "label": t.label,
            "category": t.category,
            "base_credits": t.base_credits,
            "is_async": t.name in ASYNC_TOOL_NAMES,
            "available": _is_available(router, t),
        }
        for t in list_tools()
    ]


def render() -> str:
    return json.dumps(build_catalog(), indent=1, ensure_ascii=False) + "\n"


def main() -> None:
    OUTPUT.write_text(render(), encoding="utf-8")
    print(f"Wrote {len(build_catalog())} tools to {OUTPUT}")


if __name__ == "__main__":
    main()
