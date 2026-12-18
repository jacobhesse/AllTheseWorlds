#!/usr/bin/env python3
"""
Build section ("hub") pages on the design system (public/assets/atw.css).

Each hub has a hero, a "Start here" row of large feature cards, grouped sections of cards and a
closing call-to-action band. Cards can carry an image (from public/assets/img/) or an icon
(from public/assets/icons.svg). The page head, analytics, menu and footer markers are kept.

Usage: python3 tools/hub_pages.py space project-management-3
Then:  python3 tools/apply_partials.py
"""
import html
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC = ROOT / "public"
E = html.escape


def icon(name, cls="icon"):
    return '<svg class="%s" aria-hidden="true" focusable="false"><use href="/assets/icons.svg#i-%s"/></svg>' % (cls, name)


IMG_V = "2"  # bump when images in public/assets/img are regenerated, so browsers fetch new files


def img(name, alt=""):
    return '<img class="media" src="/assets/img/%s.jpg?v=%s" alt="%s" loading="lazy" decoding="async" width="800" height="450">' % (name, IMG_V, E(alt))


def card(c):
    cat = ' data-cat="%s"' % c["cat"] if c.get("cat") else ""
    tag = '<span class="tag %s">%s</span>' % (c.get("kind", "guide"), E(c.get("label", "Guide")))
    go = '<span class="go">%s →</span>' % E(c.get("go", "Read more"))
    if c.get("img"):
        return ('      <a class="card has-img"%s href="%s">%s<div class="body"><div class="top">%s</div><h3>%s</h3><p>%s</p>%s</div></a>\n'
                % (cat, c["href"], img(c["img"], c.get("alt", "")), tag, E(c["title"]), E(c["desc"]), go))
    return ('      <a class="card"%s href="%s"><div class="top">%s%s</div><h3>%s</h3><p>%s</p>%s</a>\n'
            % (cat, c["href"], icon(c.get("icon", "guide")), tag, E(c["title"]), E(c["desc"]), go))


def feature(f):
    q = '<span class="q">%s</span>' % E(f["q"]) if f.get("q") else ""
    if f.get("img"):
        return ('      <a class="feature has-img" href="%s">%s<div class="body">%s<h3>%s</h3><p>%s</p><span class="go">%s →</span></div></a>\n'
                % (f["href"], img(f["img"], f.get("alt", "")), q, E(f["title"]), E(f["desc"]), E(f["go"])))
    return ('      <a class="feature" href="%s">%s%s<h3>%s</h3><p>%s</p><span class="go">%s →</span></a>\n'
            % (f["href"], icon(f["icon"], "icon lg"), q, E(f["title"]), E(f["desc"]), E(f["go"])))


def section(s):
    more = '<a class="more" href="%s">%s →</a>' % (s["more"][0], E(s["more"][1])) if s.get("more") else ""
    return ('  <section class="section" id="%s" aria-labelledby="%s-h">\n    <div class="section-head"><div><h2 id="%s-h">%s</h2><p>%s</p></div>%s</div>\n'
            '    <div class="cards">\n%s    </div>\n  </section>\n\n'
            % (s["id"], s["id"], s["id"], E(s["title"]), E(s["sub"]), more, "".join(card(c) for c in s["cards"])))


def library(lib):
    """All articles with topic filter chips. Without JavaScript every card simply shows."""
    chips = '<button type="button" class="chip" aria-pressed="true" data-f="all">All</button>' + "".join(
        '<button type="button" class="chip" aria-pressed="false" data-f="%s">%s</button>' % (k, E(v)) for k, v in lib["cats"])
    cards = []
    for a in lib["articles"]:
        c = dict(a)
        words, desc = article_meta(a["href"])
        c.setdefault("desc", desc)
        c["cat"] = a["cat"]
        c["kind"] = "guide"
        mins = max(1, round(words / 230))
        c["label"] = "%s · %s" % (dict(lib["cats"])[a["cat"]].split(" &")[0].split(" and")[0], a.get("kind_label") or "%d min" % mins)
        c.setdefault("go", "Read")
        cards.append(card(c))
    js = """<script>
(function(){var w=document.getElementById('library');if(!w)return;var chips=w.querySelectorAll('.chip'),cards=w.querySelectorAll('.card[data-cat]'),n=w.querySelector('.count');
function set(f){chips.forEach(function(c){c.setAttribute('aria-pressed',c.dataset.f===f?'true':'false')});var k=0;cards.forEach(function(c){var on=f==='all'||c.dataset.cat===f;c.hidden=!on;if(on)k++});if(n)n.textContent=k+(k===1?' article':' articles');}
chips.forEach(function(c){c.addEventListener('click',function(){set(c.dataset.f)})});set('all');})();
</script>"""
    return ('  <section class="section" id="library" aria-labelledby="library-h">\n    <div class="section-head"><div><h2 id="library-h">%s</h2><p>%s</p></div><span class="count muted small" aria-live="polite"></span></div>\n'
            '    <div class="chips" role="group" aria-label="Filter by topic">%s</div>\n    <div class="cards">\n%s    </div>\n  </section>\n%s\n\n'
            % (E(lib["title"]), E(lib["sub"]), chips, "".join(cards), js))


def article_meta(href):
    s = (PUBLIC / href.strip("/") / "index.html").read_text(encoding="utf-8")
    d = re.search(r'<meta name="description" content="([^"]*)"', s)
    desc = html.unescape(d.group(1)) if d else ""
    if len(desc) > 125:
        cut = desc[:125].rsplit(" ", 1)[0].rstrip(",;:")
        desc = (desc.split(". ")[0] + ".") if len(desc.split(". ")[0]) <= 140 else cut + "…"
    a, b = s.find("<!-- /site-header -->"), s.find("<!-- site-footer -->")
    body = re.sub(r"<(script|style|svg|nav)[^>]*>.*?</\1>", "", s[a:b], flags=re.S)
    m = re.search(r'<article class="prose">(.*?)</article>', body, re.S)
    if m:  # same count the article template uses for its byline
        return len(re.findall(r"[A-Za-z0-9’']+", re.sub(r"<[^>]+>", " ", m.group(1)))), desc
    words = len(re.findall(r"[A-Za-z]{2,}", html.unescape(re.sub(r"<[^>]+>", " ", body))))
    return words, desc


def build(cfg, old):
    h = cfg["hero"]
    btns = "".join('<a class="btn%s" href="%s">%s</a>' % (" primary" if i == 0 else "", b[1], E(b[0])) for i, b in enumerate(h["buttons"]))
    text = ('<span class="eyebrow">%s</span>\n      <h1>%s</h1>\n      <p class="lede">%s</p>\n      <div class="btns">%s</div>'
            % (E(h["eyebrow"]), E(h["title"]), E(h["lede"]), btns))
    if h["style"] == "art":
        hero = '  <header class="hero">\n    <div>\n      %s\n    </div>\n    <div class="hero-art">%s</div>\n  </header>\n' % (text, h["art"])
    elif h["style"] == "photo":
        hero = '  <header class="hero-photo" style="background-image:url(/assets/img/%s.jpg)">\n      %s\n  </header>\n' % (h["img"], text)
    else:
        hero = ('  <header class="hero-split">\n    <div>\n      %s\n    </div>\n    <img src="/assets/img/%s.jpg?v=2" alt="%s" width="1000" height="1000">\n  </header>\n'
                % (text, h["img"], E(h.get("alt", ""))))
    st = cfg["start"]
    start = ('  <section class="section" id="start" aria-labelledby="start-h">\n    <div class="section-head"><div><h2 id="start-h">%s</h2><p>%s</p></div></div>\n'
             '    <div class="features">\n%s    </div>\n  </section>\n\n' % (E(st["title"]), E(st["sub"]), "".join(feature(f) for f in st["features"])))
    b = cfg["band"]
    band = ('  <aside class="band" aria-labelledby="band-h">\n    <div><h2 id="band-h">%s</h2><p>%s</p></div>\n    <div class="btns"><a class="btn primary" href="%s">%s</a></div>\n  </aside>\n'
            % (E(b["title"]), E(b["text"]), b["href"], E(b["cta"])))
    lib = library(cfg["library"]) if cfg.get("library") else ""
    stars = '<canvas class="atw-stars" aria-hidden="true"></canvas>\n' if h.get("stars") else ""
    main = (stars + '<main class="atw" id="wp--skip-link--target">\n\n' + hero + "\n" + start + lib + "".join(section(s) for s in cfg.get("sections", [])) + band + "\n</main>\n")

    head = old[:old.index("</head>")]
    head = re.sub(r"\s*<style[^>]*>.*?</style>", "", head, flags=re.S)
    head = re.sub(r"\s*<script>(?:(?!</script>).)*</script>", "", head, flags=re.S)
    head = re.sub(r"<title>.*?</title>", "<title>%s</title>" % E(cfg["title"]), head, flags=re.S)
    head = re.sub(r'<meta name="description" content="[^"]*"\s*/?>', '<meta name="description" content="%s" />' % E(cfg["description"]), head)
    if "atw.css" not in head:
        head += '\n<link rel="stylesheet" href="/assets/atw.css">\n'
    if h.get("stars") and "starfield.js" not in head:
        head += '<script src="/assets/starfield.js" defer></script>\n'
    if 'rel="canonical"' not in head:
        head += '<link rel="canonical" href="https://alltheseworlds.us/%s/" />\n' % cfg["slug"]
    head = re.sub(r'\s*<meta property="og:image"[^>]*>', "", head)
    head += '<meta property="og:image" content="https://alltheseworlds.us/assets/img/%s.jpg?v=2" />\n' % cfg["og_image"]
    a = old.index("<!-- site-header -->")
    bh = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    f = old.index("<!-- site-footer -->")
    g = old.index("<!-- /site-footer -->") + len("<!-- /site-footer -->")
    return (head + "</head>\n<body>\n<a class=\"skip-link screen-reader-text\" href=\"#wp--skip-link--target\">Skip to content</a>\n"
            "<div class=\"wp-site-blocks\">\n" + old[a:bh] + "\n" + main + old[f:g] + "\n</div>\n</body>\n</html>\n")


HOME_ART = '''<svg viewBox="0 0 400 400" aria-hidden="true" focusable="false">
        <defs><radialGradient id="hm-glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#7ee0cf" stop-opacity=".22"/><stop offset=".55" stop-color="#a99bff" stop-opacity=".16"/><stop offset="1" stop-color="#a99bff" stop-opacity="0"/></radialGradient></defs>
        <circle cx="200" cy="200" r="195" fill="url(#hm-glow)"/>
        <g fill="none" stroke="#3d2f5a" stroke-width="1.5"><ellipse cx="200" cy="200" rx="170" ry="70" transform="rotate(-24 200 200)"/><ellipse cx="200" cy="200" rx="120" ry="150" transform="rotate(18 200 200)" stroke-dasharray="3 6"/></g>
        <circle cx="200" cy="200" r="62" fill="#241842" stroke="#7f6bd1" stroke-width="1.5"/>
        <use href="/assets/icons.svg#i-orbit" x="160" y="160" width="80" height="80" style="color:#7ee0cf;--ic-accent:rgba(196,176,255,.3)"/>
        <g style="color:#c4b0ff;--ic-accent:rgba(196,176,255,.22);--ic-solid:#1d1330">
          <circle cx="62" cy="128" r="30" fill="#1d1330" stroke="#5a4a80" stroke-width="1.5"/><use href="/assets/icons.svg#i-shield" x="43" y="109" width="38" height="38"/>
          <circle cx="340" cy="120" r="30" fill="#1d1330" stroke="#5a4a80" stroke-width="1.5"/><use href="/assets/icons.svg#i-rocket" x="321" y="101" width="38" height="38"/>
          <circle cx="300" cy="318" r="30" fill="#1d1330" stroke="#5a4a80" stroke-width="1.5"/><use href="/assets/icons.svg#i-delivery" x="281" y="299" width="38" height="38"/>
          <circle cx="104" cy="320" r="30" fill="#1d1330" stroke="#5a4a80" stroke-width="1.5"/><use href="/assets/icons.svg#i-ai" x="85" y="301" width="38" height="38"/>
        </g>
        <g fill="#7ee0cf"><circle cx="200" cy="40" r="3.5"/><circle cx="372" cy="230" r="3"/><circle cx="30" cy="250" r="2.5"/></g>
      </svg>'''

HUBS = {
    "space": {
        "slug": "space", "og_image": "mars-lander",
        "title": "Space & Astrophysics | All These Worlds",
        "description": "Space flight, Mars transfers, the 50 nearest stars, stellar classes, the Sun, exoplanets and a free introduction to astrophysics: guides, calculators and lessons.",
        "hero": {"style": "photo", "img": "space-starfield", "eyebrow": "Space & Astrophysics",
                 "title": "How the universe works, and how we might get out into it.",
                 "lede": "Guides, calculators and lessons on spaceflight, stars, the Sun and other worlds, written to be understood, with the math when you want it.",
                 "buttons": [("Start with Mars", "/lets-go-to-mars/"), ("Free aerospace courses", "/courses/")]},
        "start": {"title": "Start here", "sub": "Three favorites, from rocket basics to the colors of the stars.",
                  "features": [
                      {"href": "/lets-go-to-mars/", "img": "mars-lander", "alt": "A lander and habitat modules on the surface of Mars", "q": "Worked examples",
                       "title": "Let’s go to Mars", "desc": "Calculate a Hohmann transfer between Earth and Mars, outbound and return: transfer time, delta-v and the launch window.", "go": "Plan the trip"},
                      {"href": "/stellar-classes/", "img": "star-classes", "alt": "Seven stars from blue O to red M in a row", "q": "OBAFGKM",
                       "title": "Stellar and sub-stellar classes", "desc": "What each spectral class means physically, typical temperatures and real examples, from blue giants to brown dwarfs.", "go": "Meet the classes"},
                      {"href": "/spaceflight/", "img": "rocket-launch", "alt": "A rocket climbing through clouds at sunrise", "q": "Fundamentals",
                       "title": "Intro to spaceflight", "desc": "The foundations: orbits, the variables that matter and where to learn more.", "go": "Learn the basics"}]},
        "sections": [
            {"id": "stars", "title": "Stars and the Sun", "sub": "What stars are made of, how they are sorted and the ones closest to home.", "cards": [
                {"href": "/layers-of-the-sun/", "img": "sun-layers", "alt": "A cutaway of the Sun showing its layers", "title": "Layers of the Sun", "desc": "From the core to the corona, layer by layer."},
                {"href": "/stellar-classification/", "img": "red-supergiant", "alt": "A fiery red supergiant star", "title": "Stellar classification", "desc": "The tidy letters that hide a spark: an essay on O, B, A, F, G, K, M.", "label": "Essay"},
                {"href": "/the-nearest-50-stars/", "icon": "orbit", "title": "The 50 nearest stars", "desc": "Distances, coordinates, spectral classes and known planets in a sortable table.", "label": "Reference"},
                {"href": "/solar-wind/", "icon": "sustain", "title": "The solar wind", "desc": "What it is, how spacecraft measure it and why it matters for satellites."},
                {"href": "/emp/", "icon": "gear", "title": "Electromagnetic pulse (EMP)", "desc": "What creates one, from solar storms to weapons, and what it really does."}]},
            {"id": "worlds", "title": "Planets and other worlds", "sub": "Exoplanets, habitable zones and the long shot of making a world livable.", "cards": [
                {"href": "/known-exoplanets/", "img": "habitat-world", "alt": "Domed habitats on an alien world under a large moon", "title": "Known exoplanets", "desc": "Super-Earths, hot Jupiters and what makes a planet habitable."},
                {"href": "/habitable-zone-calculator/", "icon": "orbit", "kind": "free", "label": "Calculator", "title": "Habitable zone calculator", "desc": "Work out the range where liquid water could exist around a star.", "go": "Open the calculator"},
                {"href": "/trappist-1/", "icon": "orbit", "title": "TRAPPIST-1", "desc": "Seven Earth-sized worlds around one ultracool red dwarf, and what we know now."},
                {"href": "/terraforming-venus/", "icon": "triage", "title": "Terraforming Venus", "desc": "The chemistry, constraints and resources it would take to save Venus."}]},
            {"id": "getting-there", "title": "Getting there", "sub": "Propulsion, spacecraft and why space engineering is so unforgiving.", "cards": [
                {"href": "/space-engines/", "img": "spacecraft", "alt": "A large spacecraft with solar arrays", "title": "Space engines", "desc": "Engine types, terminal velocity and what is actually feasible."},
                {"href": "/space-engineering-vs-software/", "img": "mars-rockets", "alt": "Two tall rockets and a rover on Mars", "title": "Space engineering vs software", "desc": "No patches after launch: why space engineering is harder than software.", "label": "Essay"}]},
            {"id": "learn", "title": "Learn astrophysics", "sub": "Free, college-level lessons, and full aerospace engineering courses.", "more": ("/courses/", "All courses"), "cards": [
                {"href": "/introduction-to-astrophysics/", "img": "full-moon", "alt": "The full Moon against a starfield", "kind": "free", "label": "Free course", "title": "Introduction to astrophysics", "desc": "A college-level course outline: stars, galaxies, cosmology and exoplanets.", "go": "See the outline"},
                {"href": "/astrophysics-module-1-lesson-1/", "icon": "orbit", "kind": "free", "label": "Lesson 1", "title": "The scales of the universe", "desc": "Astronomical units, light-years and parsecs, and how big it all really is.", "go": "Start lesson 1"},
                {"href": "/astrophysics-module-1-lesson-2/", "img": "pulsar", "alt": "A pulsar sending beams of light into space", "kind": "free", "label": "Lesson 2", "title": "The electromagnetic spectrum", "desc": "Wavelength, frequency and energy, and what each kind of light tells us.", "go": "Start lesson 2"},
                {"href": "/courses/", "icon": "rocket", "kind": "free", "label": "Free courses", "title": "Aerospace engineering courses", "desc": "Calculus, chemistry, physics and an introduction to aerospace engineering.", "go": "Browse courses"}]},
        ],
        "band": {"title": "Want the full engineering path?", "text": "Four free, self-paced, university-level courses take you from calculus to designing and flying a vehicle of your own.", "href": "/courses/", "cta": "Explore the courses"},
    },
    "project-management-3": {
        "slug": "project-management-3", "og_image": "pm-wbs",
        "title": "Project Management Guides | All These Worlds",
        "description": "Project management fundamentals, formulas, modern trends and AI, plus fractional project management for teams that need delivery momentum.",
        "hero": {"style": "split", "img": "pm-hero", "alt": "An illustrated leader walking through a city of blue towers with a team",
                 "eyebrow": "Project Management",
                 "title": "Turn plans into delivered work.",
                 "lede": "Practical guides to the fundamentals, the formulas and the way AI is changing the work, from a PMP who has run delivery for twenty years.",
                 "buttons": [("Start with the five phases", "/phases-of-project-management/"), ("Project management services", "/project-management/")]},
        "start": {"title": "Start here", "sub": "The foundations, the toolkit and help when a project needs it.",
                  "features": [
                      {"href": "/phases-of-project-management/", "img": "pm-phases", "alt": "The five phases of project management as icons in a row", "q": "Fundamentals",
                       "title": "The five phases of project management", "desc": "Initiation, planning, execution, monitoring and closure: a shared language for moving from idea to impact.", "go": "Learn the phases"},
                      {"href": "/project-management-core-concepts/", "img": "pm-wbs", "alt": "A work breakdown structure on a wall of sticky notes", "q": "Toolkit",
                       "title": "Core concepts and formulas", "desc": "WBS, critical path, earned value, risk and agile, in one university-level reference.", "go": "Open the reference"},
                      {"href": "/project-management/", "img": "pm-service", "alt": "A professional walking through an abstract blue landscape", "q": "Work with me",
                       "title": "Project management as a service", "desc": "A two-week Project Kickstart for $4,500, or a fractional project manager from $3,500 a month.", "go": "See the options"}]},
        "sections": [
            {"id": "fundamentals", "title": "Fundamentals", "sub": "The ideas and math every project leader leans on.", "cards": [
                {"href": "/project-management-formulas/", "icon": "triage", "label": "Reference", "title": "Project management formulas", "desc": "Example formulas grouped by domain, from schedule to cost to risk."},
                {"href": "/project-management-vs-goal-setting/", "icon": "delivery", "label": "Essay", "title": "Project management vs goal setting", "desc": "The same continuum at very different altitudes."},
                {"href": "/phases-of-project-management/", "icon": "build", "title": "The five phases, in depth", "desc": "What happens in each phase and what to produce before moving on."}]},
            {"id": "modern", "title": "Modern practice", "sub": "How AI, platforms and distributed teams are changing delivery.", "cards": [
                {"href": "/ai-in-project-management/", "icon": "ai", "title": "AI in project management", "desc": "How AI is influencing planning, reporting and decision-making."},
                {"href": "/modern-trends-in-project-management/", "icon": "gear", "title": "Modern trends in project management", "desc": "Control systems, AI, optimization and early warning."},
                {"href": "/pmo-leadership-at-the-intersection-of-ai-and-platforms/", "icon": "partner", "title": "PMO leadership for AI and platforms", "desc": "Governance and portfolio choices for AI-driven transformation."},
                {"href": "/managing-international-projects-in-security/", "icon": "delivery", "kind": "service", "label": "Service · scoped", "title": "Leading multi-shore teams", "desc": "Security programs delivered by teams across the US and India.", "go": "See details"}]},
            {"id": "related", "title": "Related subjects", "sub": "Where project management meets business, operations and change.", "cards": [
                {"href": "/digital-transformation/", "icon": "delivery", "kind": "service", "label": "Service", "title": "Digital transformation", "desc": "Strategy, roadmap and audit-ready execution for growing companies.", "go": "See details"},
                {"href": "/intro-to-operations-management/", "icon": "gear", "kind": "free", "label": "Free course", "title": "Intro to operations management", "desc": "Processes, capacity, quality, inventory, supply chains and scheduling.", "go": "Start the course"},
                {"href": "/foundations-of-management/", "icon": "foundation", "kind": "free", "label": "Free course", "title": "Foundations of management", "desc": "An introductory course for new and aspiring managers.", "go": "Start the course"}]},
        ],
        "band": {"title": "Have a project that needs a reset?", "text": "Whether it’s a launch that needs a plan or a program that has drifted, tell me where it stands and I’ll suggest a practical next step.", "href": "/consulting/#contact", "cta": "Start a conversation"},
    },
    "blog": {
        "slug": "blog", "og_image": "star-classes",
        "title": "Articles & Essays | All These Worlds",
        "description": "Every article on All These Worlds: security and AI governance, project management and leadership, digital transformation, and space science.",
        "hero": {"style": "photo", "img": "space-starfield", "eyebrow": "The library",
                 "title": "Articles, essays and references.",
                 "lede": "Security and AI governance, project delivery and leadership, digital transformation and the science of space, written to be useful and to be understood.",
                 "buttons": [("Browse everything", "#library"), ("Work with me", "/consulting/")]},
        "start": {"title": "Start with these", "sub": "Three pieces readers come back to.",
                  "features": [
                      {"href": "/why-most-soc-2-projects-become-documentation-theater/", "icon": "compliance", "q": "Essay · 8 min",
                       "title": "Why most SOC 2 projects become documentation theater", "desc": "Why so many SOC 2 efforts look organized on the surface while failing to build a real control environment.", "go": "Read the essay"},
                      {"href": "/ai-governance/", "icon": "ai", "q": "Guide · 5 min",
                       "title": "What belongs in an AI governance policy", "desc": "Accountability, permitted uses, risk assessment, controls and monitoring: the sixteen elements, explained.", "go": "Read the guide"},
                      {"href": "/lets-go-to-mars/", "img": "mars-lander", "alt": "A lander and habitat modules on the surface of Mars", "q": "Worked examples",
                       "title": "Let’s go to Mars", "desc": "Calculate an Earth–Mars Hohmann transfer: transfer time, delta-v and the launch window.", "go": "Plan the trip"}]},
        "library": {"title": "All articles", "sub": "Filter by topic, or browse everything.",
            "cats": [("sec", "Security & AI"), ("pm", "Projects & leadership"), ("dt", "Transformation & work"), ("space", "Space & science")],
            "articles": [
                {"href": "/why-most-soc-2-projects-become-documentation-theater/", "cat": "sec", "icon": "compliance", "title": "Why most SOC 2 projects become documentation theater"},
                {"href": "/ai-governance/", "cat": "sec", "icon": "ai", "title": "What belongs in an AI governance policy"},
                {"href": "/iso-vs-soc-2/", "cat": "sec", "icon": "triage", "title": "ISO 27001 vs SOC 2: which do you need?"},
                {"href": "/iso-27001/", "cat": "sec", "icon": "delivery", "title": "An ISO 27001:2022 implementation plan for small teams"},
                {"href": "/nist-800/", "cat": "sec", "icon": "guide", "title": "The NIST SP 800 series, in plain English"},
                {"href": "/cybersecurity-roles-and-ai/", "cat": "sec", "icon": "partner", "title": "How AI is changing cybersecurity roles"},
                {"href": "/who-can-access-messages/", "cat": "sec", "icon": "lock", "title": "Can your employer read your messages?"},
                {"href": "/how-long-will-they-keep-my-emails/", "cat": "sec", "icon": "lock", "title": "How long will they keep my emails?"},
                {"href": "/phases-of-project-management/", "cat": "pm", "img": "pm-phases", "alt": "The five phases of project management", "title": "The five phases of project management"},
                {"href": "/project-management-core-concepts/", "cat": "pm", "img": "pm-wbs", "alt": "A work breakdown structure on a wall of sticky notes", "title": "Project management core concepts and formulas"},
                {"href": "/project-management-formulas/", "cat": "pm", "icon": "triage", "title": "Project management formulas by domain"},
                {"href": "/ai-in-project-management/", "cat": "pm", "icon": "ai", "title": "How AI is influencing project management"},
                {"href": "/modern-trends-in-project-management/", "cat": "pm", "icon": "gear", "title": "Modern project management: beyond admin work"},
                {"href": "/pmo-leadership-at-the-intersection-of-ai-and-platforms/", "cat": "pm", "icon": "partner", "title": "PMO leadership at the AI and platform intersection"},
                {"href": "/project-management-vs-goal-setting/", "cat": "pm", "icon": "delivery", "title": "Project management vs goal setting"},
                {"href": "/when-dt-fails/", "cat": "dt", "icon": "delivery", "title": "Why digital transformation fails more often than it succeeds"},
                {"href": "/good-leadership-is-not-universally-interpreted/", "cat": "dt", "icon": "partner", "title": "Good leadership is not universally interpreted"},
                {"href": "/globalization-and-de-globalization/", "cat": "dt", "icon": "orbit", "title": "How globalization changed the way work is coordinated"},
                {"href": "/why-humans-trust-software-more-than-they-should/", "cat": "dt", "icon": "guide", "title": "Why humans trust software more than they should"},
                {"href": "/lets-go-to-mars/", "cat": "space", "img": "mars-lander", "alt": "A lander on Mars", "title": "Let’s go to Mars: Hohmann transfers, worked"},
                {"href": "/stellar-classes/", "cat": "space", "img": "star-classes", "alt": "Seven stars from blue O to red M", "title": "Stellar and sub-stellar classes"},
                {"href": "/stellar-classification/", "cat": "space", "img": "red-supergiant", "alt": "A red supergiant star", "title": "Stellar classification: the tidy letters that hide a spark"},
                {"href": "/layers-of-the-sun/", "cat": "space", "img": "sun-layers", "alt": "A cutaway of the Sun", "title": "Layers of the Sun, core to corona"},
                {"href": "/spaceflight/", "cat": "space", "img": "rocket-launch", "alt": "A rocket climbing through clouds", "title": "Introduction to spaceflight"},
                {"href": "/space-engines/", "cat": "space", "img": "spacecraft", "alt": "A large spacecraft", "title": "Space engines: specific impulse and what’s feasible"},
                {"href": "/space-engineering-vs-software/", "cat": "space", "img": "mars-rockets", "alt": "Rockets and a rover on Mars", "title": "Why space engineering is harder than software"},
                {"href": "/known-exoplanets/", "cat": "space", "img": "habitat-world", "alt": "Habitats on an alien world", "title": "The closest confirmed exoplanets"},
                {"href": "/trappist-1/", "cat": "space", "icon": "orbit", "title": "TRAPPIST-1 and its seven rocky worlds"},
                {"href": "/solar-wind/", "cat": "space", "icon": "sustain", "title": "The solar wind: what it is and why it matters"},
                {"href": "/terraforming-venus/", "cat": "space", "icon": "triage", "title": "Terraforming Venus: chemistry and constraints"},
                {"href": "/emp/", "cat": "space", "icon": "gear", "title": "Electromagnetic pulse: what it really does"},
                {"href": "/the-nearest-50-stars/", "cat": "space", "icon": "orbit", "title": "The 50 nearest stars", "kind_label": "Reference"},
            ]},
        "band": {"title": "Reading about a problem you actually have?", "text": "If an article describes something your team is dealing with, I can help with it directly: security, compliance, AI governance or delivery.", "href": "/consulting/", "cta": "Work with me"},
    },
    "home": {
        "slug": "", "path": "", "og_image": "mars-lander",
        "title": "All These Worlds | Security, Compliance, Projects & Space",
        "description": "Consulting, free courses and writing from Jacob Hesse: security and compliance, AI governance, project delivery, digital transformation and space science.",
        "hero": {"style": "art", "art": HOME_ART, "stars": True, "eyebrow": "All These Worlds",
                 "title": "Ideas, tools and help for the worlds you’re building.",
                 "lede": "Security, compliance and AI governance for growing companies. Project delivery that lands. Free courses and writing on everything from earned value to Mars transfers.",
                 "buttons": [("Work with me", "/consulting/"), ("Browse the library", "/blog/")]},
        "start": {"title": "Three ways in", "sub": "Pick the one that fits why you’re here.",
                  "features": [
                      {"href": "/consulting/", "icon": "shield", "q": "Work with me",
                       "title": "All These Worlds Consulting", "desc": "Fractional CISO, SOC 2 and ISO 27001 readiness, AI governance and project delivery. Taking three new clients in the first quarter of 2027.", "go": "See the ways to work together"},
                      {"href": "/courses/", "img": "rocket-launch", "alt": "A rocket climbing through clouds at sunrise", "q": "Learn",
                       "title": "Free courses", "desc": "University-level aerospace engineering courses, a free AIGP foundations course, and courses in management and operations.", "go": "Browse the courses"},
                      {"href": "/blog/", "img": "star-classes", "alt": "Seven stars from blue O to red M", "q": "Explore",
                       "title": "The library", "desc": "Articles and essays on security, AI, projects, transformation and space, with calculators and references.", "go": "Start reading"}]},
        "sections": [
            {"id": "free", "title": "Free tools and resources", "sub": "Useful today, no sign-up required.", "cards": [
                {"href": "/ai-governance-scorecard/", "icon": "assess", "kind": "free", "label": "Free", "title": "AI Governance Readiness Scorecard", "desc": "18 questions, about 4 minutes, to see how ready you are for customers’ AI questions.", "go": "Take the scorecard"},
                {"href": "/ai-line-of-sight/", "icon": "approve", "kind": "free", "label": "Free course", "title": "AIGP Foundations course", "desc": "All four AIGP domains, with 108 practice questions.", "go": "Get the course"},
                {"href": "/hipaa-kit/", "icon": "health", "kind": "free", "label": "Free kit", "title": "HIPAA Compliance Starter Kit", "desc": "Policies, procedures, templates and checklists to start a program.", "go": "Get the kit"},
                {"href": "/fractional-ciso/", "icon": "foundation", "kind": "free", "label": "Free kit", "title": "Fractional CISO Readiness Kit", "desc": "See where your security stands and whether you need a CISO.", "go": "Get the kit"},
                {"href": "/habitable-zone-calculator/", "icon": "orbit", "kind": "free", "label": "Calculator", "title": "Habitable zone calculator", "desc": "Where could liquid water exist around a star?", "go": "Open the calculator"},
                {"href": "/solar-sizer/", "icon": "rocket", "kind": "free", "label": "Tool", "title": "Solar Sizer", "desc": "Size a solar system for a home, RV, cabin or single device.", "go": "Open the tool"}]},
            {"id": "writing", "title": "Recent writing", "sub": "A few pieces worth starting with.", "more": ("/blog/", "All articles"), "cards": [
                {"href": "/why-most-soc-2-projects-become-documentation-theater/", "icon": "compliance", "label": "Essay", "title": "Why most SOC 2 projects become documentation theater", "desc": "What goes wrong when SOC 2 turns into paperwork, and what real readiness looks like."},
                {"href": "/ai-governance/", "icon": "ai", "label": "Guide", "title": "What belongs in an AI governance policy", "desc": "The elements every AI policy needs, from accountability to monitoring."},
                {"href": "/space-engineering-vs-software/", "img": "mars-rockets", "alt": "Two rockets and a rover on Mars", "label": "Essay", "title": "Why space engineering is harder than software", "desc": "No patches after launch, and what that teaches every engineer."}]},
            {"id": "subjects", "title": "Explore by subject", "sub": "Every part of the site, by topic.", "cards": [
                {"href": "/compliance/", "icon": "shield", "label": "Section", "title": "Compliance & information security", "desc": "SOC 2, ISO 27001, HIPAA, AI governance and privacy at work.", "go": "Explore"},
                {"href": "/project-management-3/", "img": "pm-wbs", "alt": "A work breakdown structure on a wall", "label": "Section", "title": "Project management", "desc": "Fundamentals, formulas, modern practice and delivery help.", "go": "Explore"},
                {"href": "/space/", "img": "sun-layers", "alt": "A cutaway of the Sun", "label": "Section", "title": "Space & astrophysics", "desc": "Spaceflight, stars, the Sun, exoplanets and free lessons.", "go": "Explore"},
                {"href": "/digital-transformation/", "icon": "delivery", "label": "Section", "title": "Digital transformation", "desc": "Change readiness, why transformations fail and how to get it right.", "go": "Explore"}]},
        ],
        "band": {"title": "Working on something hard?", "text": "Whether it’s an audit deadline, AI questions in a security review or a project that has drifted, tell me where it stands. I’m taking on three new clients in the first quarter of 2027.", "href": "/consulting/#contact", "cta": "Start a conversation"},
    },
}

if __name__ == "__main__":
    for slug in sys.argv[1:]:
        p = PUBLIC / HUBS[slug].get("path", slug) / "index.html"
        p.write_text(build(HUBS[slug], p.read_text(encoding="utf-8")), encoding="utf-8")
        print("built", slug)
