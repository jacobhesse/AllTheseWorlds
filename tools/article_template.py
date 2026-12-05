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
        "table", "thead", "tbody", "tr", "th", "td", "br", "sup", "sub",
        "figure", "figcaption", "details", "summary", "pre", "img", "dl", "dt", "dd"}
BREAKS = {"div", "section", "article", "header", "aside", "main", "footer", "label"}
DROP_WITH_CONTENT = {"script", "style", "nav", "form", "button", "svg", "noscript"}


class Clean(HTMLParser):
    """Keep semantic tags only. Wrapper elements are unwrapped; their content stays."""

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.out, self.skip, self.spans = [], 0, []

    def handle_starttag(self, tag, attrs):
        if tag in DROP_WITH_CONTENT:
            self.skip += 1
            return
        if self.skip:
            return
        if tag not in KEEP:
            if tag in BREAKS:
                self.out.append("\x02")
            elif tag == "span":
                cls = dict(attrs).get("class", "") or ""
                if re.search(r"badge|pill|(^|[\s-])tag($|\s)|chip", cls):
                    tone = "ok" if re.search(r"\bok\b|good|success", cls) else "warn" if re.search(r"\bwarn", cls) else ""
                    self.out.append(' <span class="pill%s">' % (" " + tone if tone else ""))
                    self.spans.append(True)
                else:
                    self.out.append(" ")
                    self.spans.append(False)
            return
        a = dict(attrs)
        if tag == "img":
            if a.get("src"):
                self.out.append('<img src="%s" alt="%s" loading="lazy">' % (html.escape(a["src"], quote=True), html.escape(a.get("alt", ""), quote=True)))
            return
        if tag in ("th", "td") and a.get("colspan"):
            self.out.append('<%s colspan="%s">' % (tag, html.escape(a["colspan"], quote=True)))
            return
        if tag == "a" and a.get("href"):
            href = a["href"]
            extra = ' target="_blank" rel="noopener"' if href.startswith("http") else ""
            self.out.append('<a href="%s"%s>' % (html.escape(href, quote=True), extra))
        elif tag == "a":
            self.out.append("<a>")
        else:
            self.out.append("<%s>" % tag)

    def handle_startendtag(self, tag, attrs):
        if not self.skip and tag in ("br", "img"):
            self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag):
        if tag in DROP_WITH_CONTENT:
            self.skip = max(0, self.skip - 1)
            return
        if not self.skip and tag in BREAKS:
            self.out.append("\x02")
        elif not self.skip and tag == "span":
            kept = self.spans.pop() if self.spans else False
            self.out.append("</span> " if kept else " ")
        if not self.skip and tag in KEEP and tag not in ("br", "img"):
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
    pres = []
    s = re.sub(r"<pre>.*?</pre>", lambda m: pres.append(m.group(0)) or "\x00%d\x00" % (len(pres) - 1), s, flags=re.S)
    s = re.sub(r"\s+", " ", s)                 # source line wrapping is not structure
    s = re.sub(r" ?\x02[\x02 ]*", "\n", s)     # layout-box boundaries are
    s = re.sub(r"<(p|li|h[234])>\s+", r"<\1>", s)
    s = re.sub(r"\s+</(p|li|h[234])>", r"</\1>", s)
    s = re.sub(r"<p>\s*</p>", "", s)
    s = re.sub(r"<a>(.*?)</a>", r"\1", s, flags=re.S)  # links with no href
    # block-level tags on their own lines
    s = re.sub(r"\s*(</?(?:h2|h3|h4|p|ul|ol|li|table|thead|tbody|tr|blockquote)>)\s*", r"\n\1", s)
    s = re.sub(r"\n(</(?:p|li|h2|h3|h4)>)", r"\1", s)
    s = re.sub(r"\x00(\d+)\x00", lambda m: pres[int(m.group(1))], s)
    return s.strip() + "\n"


def slugify(text):
    t = re.sub(r"<[^>]+>", "", html.unescape(text)).lower()
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")[:60]


def label_tables(prose):
    """Give each table cell its column heading, so tables can stack into cards on phones."""
    def fix(m):
        t = m.group(0)
        heads = [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", h))).strip() for h in re.findall(r"<th[^>]*>(.*?)</th>", t, re.S)]
        if len(heads) < 2:
            return t
        t = t.replace("<table>", '<table class="stack">', 1)

        def row(rm):
            i = [0]

            def cell(cm):
                k = i[0]
                i[0] += 1
                return '<td data-label="%s"%s>' % (html.escape(heads[k] if k < len(heads) else "", quote=True), cm.group(1))
            return re.sub(r"<td([^>]*)>", cell, rm.group(0))
        parts = t.split("</thead>", 1)
        if len(parts) == 2:
            return parts[0] + "</thead>" + re.sub(r"<tr>.*?</tr>", row, parts[1], flags=re.S)
        return re.sub(r"<tr>.*?</tr>", row, t, flags=re.S)
    return re.sub(r"<table>.*?</table>", fix, prose, flags=re.S)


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


WP_TO_WEB = {  # oversized originals -> web-sized copies in /assets/img/
    "jacob.hesse_a_realistic_near-future_technology_that_enables_i_1b7c6a0b-65cd-4001-bbd6-660d0a021c32_0.png": "mars-lander",
    "Inside-the-heart-of-the-Sun.png": "sun-layers",
    "Seven-stars-of-spectral-classes.png": "star-classes",
}


def auto_extract(body):
    """Title from the page's h1, introduction from the paragraph after it, the rest as the article."""
    c = clean(re.sub(r"<h1([^>]*)>(.*?)</h1>", r"<h2>@@ATWH1@@\2</h2>", body, count=1, flags=re.S))
    m = re.search(r"<h2>@@ATWH1@@(.*?)</h2>", c, re.S)
    title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", m.group(1))).strip()
    rest = c[m.end():]
    dek = ""
    pm = re.match(r"\s*<p>(.*?)</p>", rest, re.S)
    if pm and len(re.sub(r"<[^>]+>", "", pm.group(1))) <= 360:
        dek = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", html.unescape(pm.group(1)))).strip()
        rest = rest[pm.end():]
    rest = re.sub(r"(</(?:p|ul|ol|table|h2|h3|h4|details|blockquote|figure|pre|dl)>)[ \t]*(?=\S)", r"\1\n", rest)
    lines = []
    for line in rest.split("\n"):
        t = line.strip()
        if not t:
            continue
        if t.startswith("<") and not t.startswith(("<a ", "<a>", "<strong>", "<em>", "<b>", "<i>", "<code>")):
            lines.append(t)
        else:  # loose text from the old layout boxes: keep every word, as its own paragraph
            lines.append("<p>%s</p>" % t)
    for src, name in WP_TO_WEB.items():
        lines = [l.replace(src, "__WEB__" + name) for l in lines]
    prose = "\n".join(lines) + "\n"
    prose = re.sub(r"<p>((?:\s*<a [^>]*>[^<]*</a>\s*){2,})</p>", r'<p class="link-row">\1</p>', prose)
    prose = re.sub(r'src="[^"]*__WEB__([a-z0-9-]+)"', r'src="/assets/img/\1.jpg?v=2"', prose)
    return title, dek, prose


def build(cfg, old):
    body_start = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    body_end = old.index("<!-- site-footer -->")
    body = old[body_start:body_end]

    if cfg.get("auto"):
        title, dek, auto_prose = auto_extract(body)
        cfg.setdefault("title", title)
        if not cfg.get("dek"):
            cfg["dek"] = dek or html.unescape(re.search(r'<meta name="description" content="([^"]*)"', old).group(1))
    keypoints = ""
    if cfg.get("keypoints_from"):
        m = re.search(cfg["keypoints_from"], body, re.S)
        kp = clean(m.group(0))
        kp = re.sub(r"<h2>.*?</h2>", "", kp, flags=re.S)
        keypoints = '<aside class="keypoints" aria-label="Key points">\n<h2>%s</h2>\n%s</aside>\n' % (
            cfg.get("keypoints_title", "Key points"), kp)

    if cfg.get("auto"):
        prose = auto_prose
    else:
        m = re.search(cfg["content_from"], body, re.S)
        prose = clean(m.group(1) if m.groups() else m.group(0))
    for pat in cfg.get("drop", []):
        prose = re.sub(pat, "", prose, flags=re.S)
    note = ""
    if cfg.get("note_from"):
        nm = re.search(cfg["note_from"], body, re.S)
        note = '<p class="note">%s</p>\n' % re.sub(r"\s+", " ", re.sub(r"<[^>]+>", "", nm.group(1))).strip()
    prose = label_tables(prose)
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
      <div class="byline"><span>By <strong>Jacob Hesse</strong>{cfg.get("creds", ", CISM, PMP")}</span><span class="dot" aria-hidden="true"></span><span>{minutes} min read</span></div>
    </div>
  </header>

  <div class="art-body">
    <aside class="toc" aria-label="On this page">
      <b>On this page</b>
      <ol>{toc_html}</ol>
      <a class="toc-cta" href="{o["href"]}">{html.escape(o["toc"])} →</a>
    </aside>
    <article class="prose">
{keypoints}{prose}{note}    </article>
  </div>

  <div class="author">
    <div class="av" aria-hidden="true">JH</div>
    <div><b>Jacob Hesse</b> · CISM, ISO 27001 Lead Implementer, PMP
      <p>{cfg.get("bio", 'Founder of All These Worlds Consulting. Twenty years running delivery, operations and security governance for services and software companies. <a href="/consulting/">Work with me</a>.')}</p>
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

# ---- Automatic configuration for the rest of the library ----
SECTIONS = {
    "sec": ("Compliance & Information Security", "/compliance/", "Security"),
    "pm": ("Project Management", "/project-management-3/", "Project management"),
    "dt": ("Library", "/blog/", "Transformation & work"),
    "space": ("Space & Astrophysics", "/space/", "Space"),
}
OFFERS = {
    "soc2": {"icon": "compliance", "kicker": "Get audit-ready without the theater", "title": "The SOC 2 path",
             "desc": "A two-week Kickstart to settle scope, a six-week program to build it, and support through the audit. From $4,900.",
             "href": "/soc-2/", "cta": "See the SOC 2 path", "toc": "See the SOC 2 path"},
    "iso": {"icon": "shield", "kicker": "Plan your certification", "title": "ISO 27001:2022 readiness",
            "desc": "Scoping, risk assessment, Statement of Applicability and a clear path to certification, scoped to your company.",
            "href": "/iso-27001-readiness/", "cta": "See ISO 27001 readiness", "toc": "ISO 27001 readiness"},
    "vciso": {"icon": "shield", "kicker": "Security leadership, without a full-time hire", "title": "vCISO services",
              "desc": "A roadmap, governance and decisions you can defend, on a monthly retainer from $2,500.",
              "href": "/vciso/", "cta": "See vCISO packages", "toc": "See vCISO packages"},
    "pm": {"icon": "delivery", "kicker": "Put this into practice", "title": "Project management as a service",
           "desc": "A two-week Project Kickstart for $4,500, or a fractional project manager from $3,500 a month.",
           "href": "/project-management/", "cta": "See the options", "toc": "Project management services"},
    "dt": {"icon": "delivery", "kicker": "Make the change stick", "title": "Digital transformation readiness",
           "desc": "Strategy, a practical roadmap and execution that accounts for culture, leadership and readiness, not just tools.",
           "href": "/digital-transformation/", "cta": "See how it works", "toc": "Digital transformation services"},
    "space": {"icon": "rocket", "kicker": "Go deeper, for free", "title": "Aerospace engineering courses",
              "desc": "Four free, self-paced, university-level courses: calculus, chemistry, physics and an introduction to aerospace engineering.",
              "href": "/courses/", "cta": "Explore the courses", "toc": "Free aerospace courses"},
}
SPACE_BIO = 'Founder of All These Worlds. Writes about spaceflight, stars and other worlds, and builds free courses in aerospace engineering. <a href="/courses/">See the courses</a>.'

# slug: (topic, icon, offer, eyebrow kind)
AUTO = {
    "iso-vs-soc-2": ("sec", "triage", "soc2", "Guide"),
    "iso-27001": ("sec", "delivery", "iso", "Guide"),
    "who-can-access-messages": ("sec", "lock", "vciso", "Guide"),
    "how-long-will-they-keep-my-emails": ("sec", "lock", "vciso", "Guide"),
    "why-humans-trust-software-more-than-they-should": ("dt", "guide", "dt", "Essay"),
    "phases-of-project-management": ("pm", "build", "pm", "Guide"),
    "project-management-core-concepts": ("pm", "triage", "pm", "Reference"),
    "project-management-formulas": ("pm", "triage", "pm", "Reference"),
    "project-management-vs-goal-setting": ("pm", "delivery", "pm", "Essay"),
    "ai-in-project-management": ("pm", "ai", "pm", "Guide"),
    "modern-trends-in-project-management": ("pm", "gear", "pm", "Guide"),
    "pmo-leadership-at-the-intersection-of-ai-and-platforms": ("pm", "partner", "pm", "Guide"),
    "good-leadership-is-not-universally-interpreted": ("dt", "partner", "dt", "Essay"),
    "globalization-and-de-globalization": ("dt", "orbit", "dt", "Essay"),
    "when-dt-fails": ("dt", "delivery", "dt", "Essay"),
    "stellar-classification": ("space", "orbit", "space", "Essay"),
    "lets-go-to-mars": ("space", "rocket", "space", "Worked examples"),
    "layers-of-the-sun": ("space", "orbit", "space", "Guide"),
    "space-engineering-vs-software": ("space", "rocket", "space", "Essay"),
    "terraforming-venus": ("space", "orbit", "space", "Guide"),
    "trappist-1": ("space", "orbit", "space", "Guide"),
    "known-exoplanets": ("space", "orbit", "space", "Reference"),
    "solar-wind": ("space", "sustain", "space", "Guide"),
    "emp": ("space", "gear", "space", "Guide"),
    "stellar-classes": ("space", "orbit", "space", "Reference"),
    "spaceflight": ("space", "rocket", "space", "Guide"),
}


def related_for(slug, topic):
    """Three other articles on the same topic, taken from the blog library list."""
    sys.path.insert(0, str(ROOT / "tools"))
    import hub_pages
    lib = hub_pages.HUBS["blog"]["library"]["articles"]
    same = [a for a in lib if a["cat"] == topic and a["href"].strip("/") != slug]
    out = []
    for a in same[:3]:
        words, desc = hub_pages.article_meta(a["href"])
        c = {"href": a["href"], "icon": a.get("icon", "guide"), "kind": "guide",
             "label": "%d min" % max(1, round(words / 230)), "title": a["title"], "desc": desc}
        out.append(c)
    return out


for _slug, (_topic, _icon, _offer, _kind) in AUTO.items():
    _sec = SECTIONS[_topic]
    ARTICLES[_slug] = {
        "slug": _slug, "auto": True, "icon": _icon, "section": (_sec[0], _sec[1]),
        "eyebrow": "%s · %s" % (_sec[2], _kind), "offer": OFFERS[_offer], "topic": _topic,
        "related": None,
        **({"creds": "", "bio": SPACE_BIO} if _topic == "space" else {}),
    }
ARTICLES["emp"]["eyebrow"] = "Technical explainer · Realistic effects, no attack guidance"


if __name__ == "__main__":
    for slug in sys.argv[1:]:
        cfg = ARTICLES[slug]
        if cfg.get("related") is None:
            cfg["related"] = related_for(slug, cfg["topic"])
        path = PUBLIC / slug / "index.html"
        new, minutes, sections, words = build(cfg, path.read_text(encoding="utf-8"))
        path.write_text(new, encoding="utf-8")
        print(f"{slug}: {words} words, {minutes} min read, {sections} sections")
