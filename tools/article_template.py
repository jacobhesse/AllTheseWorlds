#!/usr/bin/env python3
"""
Rebuild an article page on the All These Worlds design system (public/assets/atw.css).

The article's own words are kept exactly. The script pulls the content out of the old page,
strips the old layout (wrappers, classes, inline styles), keeps only semantic tags, and wraps it in
the article template: breadcrumb, header with reading time and author, a table of contents built
from the h2 headings, an optional "key points" box, an author panel and a "keep going" footer with
the matching offer and related reading.

Usage: articles are configured in ARTICLES below; run
    python3 tools/article_template.py <slug> [<slug> ...]
Then run python3 tools/apply_partials.py (the script keeps the partial markers, so nothing is lost).
"""
import html
import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"

KEEP = {"h2", "h3", "h4", "p", "ul", "ol", "li", "a", "strong", "em", "b", "i", "blockquote", "code",
        "table", "thead", "tbody", "tr", "th", "td", "br", "sup", "sub"}
DROP_WITH_CONTENT = {"script", "style", "nav", "form", "button", "svg", "noscript"}


class Clean(HTMLParser):
    """Keep semantic tags only. Wrapper elements are unwrapped; their content stays."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out, self.skip = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in DROP_WITH_CONTENT:
            self.skip += 1
            return
        if self.skip or tag not in KEEP:
            return
        a = dict(attrs)
        if tag == "a" and a.get("href"):
            href = a["href"]
            extra = ' target="_blank" rel="noopener"' if href.startswith("http") else ""
            self.out.append('<a href="%s"%s>' % (html.escape(href, quote=True), extra))
        elif tag == "a":
            self.out.append("<a>")
        else:
            self.out.append("<%s>" % tag)

    def handle_startendtag(self, tag, attrs):
        if not self.skip and tag == "br":
            self.out.append("<br>")

    def handle_endtag(self, tag):
        if tag in DROP_WITH_CONTENT:
            self.skip = max(0, self.skip - 1)
            return
        if not self.skip and tag in KEEP and tag != "br":
            self.out.append("</%s>" % tag)

    def handle_data(self, data):
        if not self.skip:
            self.out.append(data)

    def handle_entityref(self, name):
        if not self.skip:
            self.out.append("&%s;" % name)

    def handle_charref(self, name):
        if not self.skip:
            self.out.append("&#%s;" % name)


def clean(fragment):
    p = Clean()
    p.feed(fragment)
    s = "".join(p.out)
    s = re.sub(r"[ \t\r\f\v]*\n\s*", "\n", s)
    s = re.sub(r"<(p|li|h[234])>\s+", r"<\1>", s)
    s = re.sub(r"\s+</(p|li|h[234])>", r"</\1>", s)
    s = re.sub(r"<p>\s*</p>", "", s)
    s = re.sub(r"<a>(.*?)</a>", r"\1", s, flags=re.S)  # links with no href
    # block-level tags on their own lines
    s = re.sub(r"\s*(</?(?:h2|h3|h4|p|ul|ol|li|table|thead|tbody|tr|blockquote)>)\s*", r"\n\1", s)
    s = re.sub(r"\n(</(?:p|li|h2|h3|h4)>)", r"\1", s)
    return s.strip() + "\n"


def slugify(text):
    t = re.sub(r"<[^>]+>", "", html.unescape(text)).lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")[:60]


def add_ids(prose):
    toc, seen = [], set()

    def rep(m):
        title = m.group(1)
        sid = slugify(title) or "section"
        while sid in seen:
            sid += "-2"
        seen.add(sid)
        toc.append((sid, re.sub(r"<[^>]+>", "", title)))
        return '<h2 id="%s">%s</h2>' % (sid, title)

    return re.sub(r"<h2>(.*?)</h2>", rep, prose, flags=re.S), toc


def icon(name, cls="icon"):
    return '<svg class="%s" aria-hidden="true" focusable="false"><use href="/assets/icons.svg#i-%s"/></svg>' % (cls, name)


def card(c):
    return ('      <a class="card" href="%s">\n        <div class="top">%s<span class="tag %s">%s</span></div>\n'
            '        <h3>%s</h3>\n        <p>%s</p>\n        <span class="go">%s →</span>\n      </a>\n'
            % (c["href"], icon(c["icon"]), c["kind"], html.escape(c["label"]), html.escape(c["title"]),
               html.escape(c["desc"]), html.escape(c.get("go", "Read more"))))


def build(cfg, old):
    body_start = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    body_end = old.index("<!-- site-footer -->")
    body = old[body_start:body_end]

    keypoints = ""
    if cfg.get("keypoints_from"):
        m = re.search(cfg["keypoints_from"], body, re.S)
        kp = clean(m.group(0))
        kp = re.sub(r"<h2>.*?</h2>", "", kp, flags=re.S)
        keypoints = '<aside class="keypoints" aria-label="Key points">\n<h2>%s</h2>\n%s</aside>\n' % (
            cfg.get("keypoints_title", "Key points"), kp)

    m = re.search(cfg["content_from"], body, re.S)
    prose = clean(m.group(1) if m.groups() else m.group(0))
    for pat in cfg.get("drop", []):
        prose = re.sub(pat, "", prose, flags=re.S)
    note = ""
    if cfg.get("note_from"):
        nm = re.search(cfg["note_from"], body, re.S)
        note = '<p class="note">%s</p>\n' % re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", nm.group(1))).strip()
    prose, toc = add_ids(prose)

    words = len(re.findall(r"[A-Za-z0-9’']+", re.sub(r"<[^>]+>", " ", keypoints + prose)))
    minutes = max(1, round(words / 230))

    head = old[:old.index("</head>")]
    head = re.sub(r"\s*<style[^>]*>.*?</style>", "", head, flags=re.S)
    head = re.sub(r'\s*<script type="application/ld\+json">.*?</script>', "", head, flags=re.S)
    ld = {
        "@context": "https://schema.org", "@type": "Article", "headline": cfg["title"],
        "description": cfg["dek"], "url": "https://alltheseworlds.us/%s/" % cfg["slug"],
        "author": {"@type": "Person", "name": "Jacob Hesse", "url": "https://alltheseworlds.us/consulting/"},
        "publisher": {"@type": "Organization", "name": "All These Worlds Are Yours, LLC", "url": "https://alltheseworlds.us/"},
        "articleSection": cfg["section"][0],
    }
    head += ('\n<link rel="stylesheet" href="/assets/atw.css">\n<script type="application/ld+json">\n%s\n</script>\n'
             % json.dumps(ld, indent=2, ensure_ascii=False))

    toc_html = "".join('<li><a href="#%s">%s</a></li>' % (i, html.escape(html.unescape(t))) for i, t in toc)
    o = cfg["offer"]
    related = "".join(card(c) for c in cfg["related"])

    main = f'''<main class="atw article" id="wp--skip-link--target">

  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">›</span><a href="{cfg["section"][1]}">{html.escape(cfg["section"][0])}</a></nav>

  <header class="art-head">
    {icon(cfg["icon"], "icon lg")}
    <div>
      <span class="eyebrow">{html.escape(cfg["eyebrow"])}</span>
      <h1>{html.escape(cfg["title"])}</h1>
      <p class="dek">{html.escape(cfg["dek"])}</p>
      <div class="byline"><span>By <strong>Jacob Hesse</strong>, CISM, PMP</span><span class="dot" aria-hidden="true"></span><span>{minutes} min read</span></div>
    </div>
  </header>

  <div class="art-body">
    <article class="prose">
{keypoints}{prose}{note}    </article>
    <aside class="toc" aria-label="On this page">
      <b>On this page</b>
      <ol>{toc_html}</ol>
      <a class="toc-cta" href="{o["href"]}">{html.escape(o["toc"])} →</a>
    </aside>
  </div>

  <div class="author">
    <div class="av" aria-hidden="true">JH</div>
    <div><b>Jacob Hesse</b> · CISM, ISO 27001 Lead Implementer, PMP
      <p>Founder of All These Worlds Consulting. Twenty years running delivery, operations and security governance for services and software companies. <a href="/consulting/">Work with me</a>.</p>
    </div>
  </div>

  <section class="next" aria-labelledby="next-h">
    <h2 id="next-h" class="eyebrow" style="margin-bottom:14px">Keep going</h2>
    <div class="offer">
      {icon(o["icon"], "icon lg")}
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
    a = old.index("<!-- site-header -->")
    b = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    f = old.index("<!-- site-footer -->")
    g = old.index("<!-- /site-footer -->") + len("<!-- /site-footer -->")
    return (head + "</head>\n<body>\n<a class=\"skip-link screen-reader-text\" href=\"#wp--skip-link--target\">Skip to content</a>\n"
            "<div class=\"wp-site-blocks\">\n" + old[a:b] + "\n" + main + old[f:g] + "\n</div>\n</body>\n</html>\n"), minutes, len(toc), words


ARTICLES = {
    "ai-governance": {
        "slug": "ai-governance", "icon": "ai", "section": ("Compliance & Information Security", "/compliance/"),
        "eyebrow": "AI governance · Guide",
        "title": "What Should Be Included in an AI Governance Policy?",
        "dek": "An AI governance policy should do more than say the company will use artificial intelligence responsibly. It should define who is accountable, what uses are permitted, how risk is assessed, what controls are required, and how AI systems are monitored over time.",
        "keypoints_from": r'<aside class="panel">.*?</aside>', "keypoints_title": "Why this matters",
        "content_from": r"<main>(.*?)</main>",
        "note_from": r"<footer>\s*<div class=\"container\">(.*?)</div>\s*</footer>",
        "offer": {"icon": "ai", "kicker": "Put this policy into practice", "title": "Throughline AI Governance Kit",
                  "desc": "The policy, acceptable use standard, AI inventory workbook, vendor questionnaire and customer answer bank, linked into one system. From $199.",
                  "href": "/throughline/", "cta": "See Throughline", "toc": "Get the Throughline kit"},
        "related": [
            {"href": "/ai-governance-scorecard/", "icon": "assess", "kind": "free", "label": "Free", "title": "AI Governance Readiness Scorecard", "desc": "18 questions, about 4 minutes, to see how ready you are.", "go": "Take the scorecard"},
            {"href": "/ai-use-controls-module/", "icon": "register", "kind": "product", "label": "Kit · $79", "title": "AI Use Controls Module", "desc": "Clear AI rules for employees in a week.", "go": "See the kit"},
            {"href": "/ai-line-of-sight/", "icon": "approve", "kind": "free", "label": "Free course", "title": "AIGP Foundations course", "desc": "All four AIGP domains, with 108 practice questions.", "go": "Get the course"},
        ],
    },
    "why-most-soc-2-projects-become-documentation-theater": {
        "slug": "why-most-soc-2-projects-become-documentation-theater", "icon": "compliance",
        "section": ("Compliance & Information Security", "/compliance/"),
        "eyebrow": "SOC 2 · Essay",
        "title": "Why Most SOC 2 Projects Become Documentation Theater",
        "dek": "Why so many SOC 2 efforts look organized on the surface while failing to build a credible control environment underneath, and what serious readiness looks like instead.",
        "content_from": r'<article class="article-shell">(.*?)</article>',
        "offer": {"icon": "compliance", "kicker": "Readiness without the theater", "title": "The SOC 2 path",
                  "desc": "Start with a two-week Kickstart that settles scope and ownership before anyone writes a policy. Fixed fee, from $4,900.",
                  "href": "/soc-2/", "cta": "See the SOC 2 path", "toc": "See the SOC 2 path"},
        "related": [
            {"href": "/iso-vs-soc-2/", "icon": "triage", "kind": "guide", "label": "Guide", "title": "ISO 27001 vs SOC 2", "desc": "Which one do you need, and why?"},
            {"href": "/soc-2-kickstarter/", "icon": "assess", "kind": "service", "label": "Service · from $4,900", "title": "SOC 2 Kickstart Sprint", "desc": "Two weeks to scope, gaps and a 90-day roadmap.", "go": "See details"},
            {"href": "/nist-800/", "icon": "guide", "kind": "guide", "label": "Guide", "title": "NIST SP 800 series, in plain English", "desc": "What each key publication is for."},
        ],
    },
}

if __name__ == "__main__":
    for slug in sys.argv[1:]:
        cfg = ARTICLES[slug]
        path = PUBLIC / slug / "index.html"
        new, minutes, sections, words = build(cfg, path.read_text(encoding="utf-8"))
        path.write_text(new, encoding="utf-8")
        print(f"{slug}: {words} words, {minutes} min read, {sections} sections")
