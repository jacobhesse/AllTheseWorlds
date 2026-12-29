#!/usr/bin/env python3
"""Write the link-preview (Open Graph / Twitter) tags on every public page.

Safe to re-run: replaces the block between the social-tags markers.
Keeps a page's own og:title / og:description if it has them; otherwise uses the
<title> and meta description. Set a page's image in IMAGES; others get DEFAULT.
"""
import html, re, subprocess
from pathlib import Path

from share_cards import CARDS

ROOT = Path(__file__).resolve().parent.parent / "public"
SITE = "https://alltheseworlds.us"
DEFAULT = "habitat-world"
SKIP = {"404.html", "exoplanet-builder-v1/index.html"}

IMAGES = {
    "mars-lander": ["", "space", "lets-go-to-mars"],
    "mars-rockets": ["space-engineering-vs-software"],
    "rocket-launch": ["courses", "courses/ae100", "courses/math151", "courses/chem121", "courses/phys171",
                      "flight", "space-engines", "calculus-i", "chemistry-i", "thermodynamics"],
    "spacecraft": ["spaceflight"],
    "star-classes": ["habitable-zone-calculator", "stellar-classes", "stellar-classification", "the-nearest-50-stars"],
    "sun-layers": ["layers-of-the-sun", "solar-wind", "solar-sizer"],
    "red-supergiant": ["trappist-1"],
    "pulsar": ["emp", "astrophysics-module-1-lesson-2"],
    "space-starfield": ["astrophysics-module-1-lesson-1", "introduction-to-astrophysics"],
    "pm-phases": ["phases-of-project-management"],
    "pm-wbs": ["project-management-3", "project-management-core-concepts", "project-management-formulas",
               "project-management-vs-goal-setting", "modern-trends-in-project-management", "commitment-workflow",
               "crm-dashboard", "intro-to-operations-management"],
    "pm-service": ["project-management", "ai-in-project-management", "managing-international-projects-in-security",
                   "pmo-leadership-at-the-intersection-of-ai-and-platforms", "digital-transformation",
                   "digital-transformation-home", "what-is-dt", "when-dt-fails",
                   "good-leadership-is-not-universally-interpreted", "globalization-and-de-globalization",
                   "foundations-of-management", "intro-to-business-lesson-1", "introduction-to-business-management"],
}
PATHS = {  # full paths, for images outside assets/img
    "ai-line-of-sight": "/assets/og/ai-line-of-sight.jpg",
    "ai-use-controls-module": "/wp-content/uploads/2026/05/01_sales_page_hero_1600x900.png",
}
BY_PAGE = {slug: "/assets/img/%s.jpg" % img for img, slugs in IMAGES.items() for slug in slugs}
BY_PAGE.update({slug: "/assets/og/%s.jpg" % slug for slug in CARDS})
BY_PAGE.update(PATHS)

BLOCK = re.compile(r"<!-- social-tags -->.*?<!-- /social-tags -->\n?", re.S)
META = re.compile(r"[ \t]*<meta\b[^>]*\b(?:property|name)=[\"'](?:og|twitter):[^>]*>[ \t]*\n?", re.I)


def meta(head, name):
    m = re.search(r"<meta\b[^>]*\b(?:property|name)=[\"']%s[\"'][^>]*\bcontent=(\"[^\"]*\"|'[^']*')" % re.escape(name), head, re.I)
    return html.unescape(m[1][1:-1]).strip() if m else ""


def size(path):
    out = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(ROOT / path.lstrip("/"))],
                         capture_output=True, text=True, check=True).stdout
    return re.findall(r"pixel\w+: (\d+)", out)


def main():
    known, sizes, changed, total = set(), {}, 0, 0
    for f in sorted(ROOT.rglob("*.html")):
        rel = f.relative_to(ROOT).as_posix()
        if rel.startswith("wp-") or rel in SKIP:
            continue
        slug = rel[:-len("index.html")].strip("/")
        known.add(slug)
        text = f.read_text(encoding="utf-8")
        end = text.index("</head>")
        head, rest = text[:end], text[end:]
        title = meta(head, "og:title") or html.unescape(re.search(r"<title>(.*?)</title>", text, re.S)[1]).strip()
        desc = meta(head, "og:description") or meta(head, "description")
        if not desc:
            raise SystemExit("no description: " + rel)
        img = BY_PAGE.get(slug, "/assets/img/%s.jpg" % DEFAULT)
        w, h = sizes.setdefault(img, size(img))
        kind = meta(head, "og:type") or "website"
        e = lambda s: html.escape(re.sub(r"\s+", " ", s), quote=True)
        url = SITE + "/" + (slug + "/" if slug else "")
        tags = [("property", "og:site_name", "All These Worlds"), ("property", "og:type", kind),
                ("property", "og:title", title), ("property", "og:description", desc), ("property", "og:url", url),
                ("property", "og:image", SITE + img), ("property", "og:image:width", w), ("property", "og:image:height", h),
                ("name", "twitter:card", "summary_large_image")]
        block = "<!-- social-tags -->\n" + "".join('<meta %s="%s" content="%s" />\n' % (a, n, e(c)) for a, n, c in tags) + "<!-- /social-tags -->\n"
        head = META.sub("", BLOCK.sub("", head))
        new = head.rstrip("\n") + "\n" + block + rest
        total += 1
        if new != text:
            f.write_text(new, encoding="utf-8")
            changed += 1
    if set(BY_PAGE) - known:
        raise SystemExit("unknown pages in IMAGES: %s" % sorted(set(BY_PAGE) - known))
    print("%d pages, %d changed" % (total, changed))


if __name__ == "__main__":
    main()
