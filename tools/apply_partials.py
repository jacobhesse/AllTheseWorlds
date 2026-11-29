#!/usr/bin/env python3
"""
Copy partials/header.html, partials/footer.html, partials/analytics.html (the Google
Analytics tag, placed right after <head>) and partials/nav.html (the floating site menu
script, placed after the analytics tag) into every page in public/.

The site menu's links live in public/assets/site-nav.js, not here.
partials/header.html holds only the placeholder for the top strip drawn by site-nav.js; the old top bar was replaced by the
floating menu (the old markup is kept in partials/header-old-topbar.html).

Edit the menu or footer in partials/, then run:
    python3 tools/apply_partials.py
Only the text between <!-- site-header --> / <!-- /site-header --> (and the footer
equivalents) is replaced; the rest of each page is untouched.
"""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Pages that get an empty header instead of the top strip, because the page already
# has its own "All These Worlds" bar. Paths are relative to public/.
NO_TOPBAR = {"about/index.html"}


def main():
    parts = {name: (ROOT / "partials" / f"{name}.html").read_text().strip()
             for name in ("header", "footer", "analytics", "nav")}
    changed = 0
    for page in sorted((ROOT / "public").rglob("*.html")):
        s = original = page.read_text(encoding="utf-8")
        if "<!-- site-analytics -->" not in s:
            s = s.replace("<head>", "<head>\n<!-- site-analytics -->\n\n<!-- /site-analytics -->", 1)
        if "<!-- site-nav -->" not in s:
            s = s.replace("<!-- /site-analytics -->", "<!-- /site-analytics -->\n<!-- site-nav -->\n\n<!-- /site-nav -->", 1)
        rel = page.relative_to(ROOT / "public").as_posix()
        for name, markup in parts.items():
            if name == "header" and rel in NO_TOPBAR:
                markup = ""
            s = re.sub(rf"(<!-- site-{name} -->\n).*?(\n<!-- /site-{name} -->)",
                       lambda m: m.group(1) + markup + m.group(2), s, flags=re.S)
        if s != original:
            page.write_text(s, encoding="utf-8")
            changed += 1
    print(f"updated {changed} page(s)")


if __name__ == "__main__":
    main()
