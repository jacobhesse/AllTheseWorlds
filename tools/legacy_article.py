#!/usr/bin/env python3
"""
Put an interactive article (one with its own scripts: filters, search, calculations) inside the
article template without touching its interactive markup.

The page gets the template's breadcrumb, header, byline, author panel and "keep going" offer. The
original content, its <script>s and its styles are kept exactly; the old styles are scoped to
<div class="legacy"> so they cannot leak into the rest of the page.

Usage: python3 tools/legacy_article.py nist-800 cybersecurity-roles-and-ai space-engines
Run it on the ORIGINAL page (from git), not on one it has already converted.
"""
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import article_template as at  # noqa: E402

PUBLIC = ROOT / "public"


def scope_css(css, scope=".legacy"):
    """Prefix every selector with the scope; :root/html/body become the scope itself."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    out, i = [], 0
    while i < len(css):
        j = css.find("{", i)
        if j < 0:
            break
        head = css[i:j].strip()
        if head.startswith("@media") or head.startswith("@supports"):
            depth, k = 1, j + 1
            while depth and k < len(css):
                depth += {"{": 1, "}": -1}.get(css[k], 0)
                k += 1
            out.append("%s{%s}" % (head, scope_css(css[j + 1:k - 1], scope)))
            i = k
            continue
        k = css.find("}", j)
        body = css[j + 1:k]
        if head.startswith("@"):  # @keyframes, @font-face: keep as is
            depth, k2 = 1, j + 1
            while depth and k2 < len(css):
                depth += {"{": 1, "}": -1}.get(css[k2], 0)
                k2 += 1
            out.append(css[i:k2].strip())
            i = k2
            continue
        sels = []
        for sel in head.split(","):
            sel = sel.strip()
            if not sel:
                continue
            sel = re.sub(r"^(:root|html|body)(?=$|[\s.:#\[>~+])", scope, sel)
            sel = re.sub(r"^(html|body)\s+", "", sel)
            sels.append(sel if sel.startswith(scope) else "%s %s" % (scope, sel))
        out.append("%s{%s}" % (",".join(sels), body.strip()))
        i = k + 1
    return "\n".join(out)


LEGACY = {
    "nist-800": {
        "topic": "sec", "icon": "guide", "offer": "vciso", "kind": "Reference",
        "remove": [r'<div class="wp-block-group alignwide[^>]*>\s*<meta charset="utf-8">.*?</div>',
                   r'<meta name="viewport"[^>]*>', r'<meta name="description"[^>]*>',
                   r'<div class="brand">.*?<div class="kicker">.*?</div>\s*</div>',
                   r"<h1>.*?</h1>", r'<p class="subtitle">.*?</p>'],
        "dek_from": r'<p class="subtitle">(.*?)</p>',
        "replace": [(r"<header>\s*<div class=\"wrap\">\s*(<div class=\"toolbar\">.*?</div>)\s*</div>\s*</header>", r"\1")],
        "css": """.atw .legacy{--bg:transparent;--card:var(--atw-panel);--ink:var(--atw-ink);--muted:var(--atw-muted);--shadow:none;color:var(--atw-ink-2)}
.atw .legacy .card,.atw .legacy .bar,.atw .legacy details,.atw .legacy .mini{border-color:var(--atw-line) !important;background:var(--atw-panel) !important}
.atw .legacy details{background:var(--atw-panel-2) !important}
.atw .legacy summary,.atw .legacy h2,.atw .legacy h3{color:var(--atw-ink)}
.atw .legacy .search{margin-top:24px}
.atw .legacy .search input{background:transparent;border:0;color:var(--atw-ink);font-size:17px;outline:none;width:100%}
.atw .legacy .toolbar{margin-top:8px}
.atw .legacy .search .bar input#q{background:transparent !important;border:0 !important;color:var(--atw-ink) !important}
.atw .legacy .pill{color:var(--atw-violet) !important;background:rgba(196,176,255,.1) !important;border-color:#5b4b86 !important;white-space:nowrap}
.atw .legacy .hd{flex-wrap:wrap}
.atw .legacy .callout{color:var(--atw-ink-2) !important;border-color:var(--atw-line) !important;background:rgba(126,224,207,.06) !important;opacity:1 !important}
.atw .legacy .callout strong{color:var(--atw-teal) !important}
.atw .legacy .small{color:var(--atw-muted) !important}""",
    },
    "cybersecurity-roles-and-ai": {
        "topic": "sec", "icon": "partner", "offer": "vciso", "kind": "Guide",
        "remove": [r"<h1>.*?</h1>", r'<p class="sub">.*?</p>'],
        "dek_from": r'<p class="sub">(.*?)</p>',
    },
    "space-engines": {
        "topic": "space", "icon": "rocket", "offer": "space", "kind": "Reference",
        "remove": [r"<h1>.*?</h1>", r'<p class="lede">.*?</p>'],
        "dek_from": r'<p class="lede">(.*?)</p>',
    },
}

EXTRA_CSS = """<style>
/* Legacy interactive content inside the article template */
.atw .legacy{margin-top:40px;font-family:var(--atw-font);font-weight:450;background:transparent !important;min-height:0 !important;padding:0 !important}
.atw .legacy .wrap{max-width:none !important;padding-left:0 !important;padding-right:0 !important}
.atw .legacy input,.atw .legacy select{font-family:var(--atw-font)}
.atw .legacy input[type=search]{background:var(--atw-panel-2) !important;color:var(--atw-ink) !important;border:1px solid var(--atw-line-strong) !important}
.atw .legacy select{background:var(--atw-panel-2);color:var(--atw-ink);border:1px solid var(--atw-line-strong);border-radius:10px;padding:8px 12px;min-height:40px}
.atw .legacy table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}
.atw .legacy a{overflow-wrap:anywhere}
.atw .legacy *{min-width:0}
</style>"""


def build(slug, old):
    cfg = LEGACY[slug]
    sec = at.SECTIONS[cfg["topic"]]
    head = old[:old.index("</head>")]
    a, b = old.index("<!-- /site-header -->") + len("<!-- /site-header -->"), old.index("<!-- site-footer -->")
    body = old[a:b]

    title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html.unescape(re.search(r"<h1[^>]*>(.*?)</h1>", body, re.S).group(1)))).strip()
    dek = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html.unescape(re.search(cfg["dek_from"], body, re.S).group(1)))).strip()

    styles = re.findall(r"<style[^>]*>(.*?)</style>", head + body, re.S)
    scoped = "<style>\n" + "\n".join(scope_css(st) for st in styles) + "\n</style>"
    head = re.sub(r"\s*<style[^>]*>.*?</style>", "", head, flags=re.S)
    body = re.sub(r"\s*<style[^>]*>.*?</style>", "", body, flags=re.S)
    for pat in cfg["remove"]:
        body, n = re.subn(pat, "", body, count=1, flags=re.S)
        assert n == 1, (slug, pat)
    for pat, rep_ in cfg.get("replace", []):
        body, n = re.subn(pat, rep_, body, count=1, flags=re.S)
        assert n == 1, (slug, pat)
    body = re.sub(r'^\s*<div class="entry-content[^>]*>', "", body)
    body = body.rstrip()
    assert body.endswith("</div>")
    body = body[:-len("</div>")]

    words = len(re.findall(r"[A-Za-z0-9’']+", re.sub(r"<[^>]+>", " ", re.sub(r"<script.*?</script>", "", body, flags=re.S))))
    minutes = max(1, round(words / 230))
    o = at.OFFERS[cfg["offer"]]
    related = "".join(at.card(c) for c in at.related_for(slug, cfg["topic"]))
    creds, bio = ("", at.SPACE_BIO) if cfg["topic"] == "space" else (", CISM, PMP",
        'Founder of All These Worlds Consulting. Twenty years running delivery, operations and security governance for services and software companies. <a href="/consulting/">Work with me</a>.')

    ld = {"@context": "https://schema.org", "@type": "Article", "headline": title, "description": dek,
          "url": "https://alltheseworlds.us/%s/" % slug,
          "author": {"@type": "Person", "name": "Jacob Hesse", "url": "https://alltheseworlds.us/consulting/"},
          "publisher": {"@type": "Organization", "name": "All These Worlds Are Yours, LLC", "url": "https://alltheseworlds.us/"}}
    extra = EXTRA_CSS + ("\n<style>\n%s\n</style>" % cfg["css"] if cfg.get("css") else "")
    head += ('\n<link rel="stylesheet" href="/assets/atw.css">\n%s\n%s\n<script type="application/ld+json">\n%s\n</script>\n'
             % (scoped, extra, json.dumps(ld, indent=2, ensure_ascii=False)))

    main = f'''<main class="atw article" id="wp--skip-link--target">

  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">›</span><a href="{sec[1]}">{html.escape(sec[0])}</a></nav>

  <header class="art-head">
    {at.icon(cfg["icon"], "icon lg")}
    <div>
      <span class="eyebrow">{html.escape(sec[2])} · {cfg["kind"]}</span>
      <h1>{html.escape(title)}</h1>
      <p class="dek">{html.escape(dek)}</p>
      <div class="byline"><span>By <strong>Jacob Hesse</strong>{creds}</span><span class="dot" aria-hidden="true"></span><span>{minutes} min read</span></div>
    </div>
  </header>

  <div class="legacy">
{body}
  </div>

  <div class="author">
    <div class="av" aria-hidden="true">JH</div>
    <div><b>Jacob Hesse</b>{" · CISM, ISO 27001 Lead Implementer, PMP" if creds else ""}
      <p>{bio}</p>
    </div>
  </div>

  <section class="next" aria-labelledby="next-h">
    <h2 id="next-h" class="eyebrow" style="margin-bottom:14px">Keep going</h2>
    <div class="offer">
      {at.icon(o["icon"], "icon lg")}
      <div><span class="k">{html.escape(o["kicker"])}</span><h3>{html.escape(o["title"])}</h3><p>{html.escape(o["desc"])}</p></div>
      <a class="btn primary" href="{o["href"]}">{html.escape(o["cta"])}</a>
    </div>
    <div class="related">
      <h2>Related reading</h2>
      <div class="cards">
{related}      </div>
    </div>
  </section>

</main>
'''
    ha = old.index("<!-- site-header -->")
    hb = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    f = old.index("<!-- site-footer -->")
    g = old.index("<!-- /site-footer -->") + len("<!-- /site-footer -->")
    return (head + "</head>\n<body>\n<a class=\"skip-link screen-reader-text\" href=\"#wp--skip-link--target\">Skip to content</a>\n"
            "<div class=\"wp-site-blocks\">\n" + old[ha:hb] + "\n" + main + old[f:g] + "\n</div>\n</body>\n</html>\n"), minutes


if __name__ == "__main__":
    for slug in sys.argv[1:]:
        p = PUBLIC / slug / "index.html"
        new, minutes = build(slug, p.read_text(encoding="utf-8"))
        p.write_text(new, encoding="utf-8")
        print(slug, minutes, "min")
