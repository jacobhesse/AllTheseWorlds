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


def img(name, alt=""):
    return '<img class="media" src="/assets/img/%s.jpg" alt="%s" loading="lazy" decoding="async" width="800" height="450">' % (name, E(alt))


def card(c):
    tag = '<span class="tag %s">%s</span>' % (c.get("kind", "guide"), E(c.get("label", "Guide")))
    go = '<span class="go">%s →</span>' % E(c.get("go", "Read more"))
    if c.get("img"):
        return ('      <a class="card has-img" href="%s">%s<div class="body"><div class="top">%s</div><h3>%s</h3><p>%s</p>%s</div></a>\n'
                % (c["href"], img(c["img"], c.get("alt", "")), tag, E(c["title"]), E(c["desc"]), go))
    return ('      <a class="card" href="%s"><div class="top">%s%s</div><h3>%s</h3><p>%s</p>%s</a>\n'
            % (c["href"], icon(c.get("icon", "guide")), tag, E(c["title"]), E(c["desc"]), go))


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


def build(cfg, old):
    h = cfg["hero"]
    btns = "".join('<a class="btn%s" href="%s">%s</a>' % (" primary" if i == 0 else "", b[1], E(b[0])) for i, b in enumerate(h["buttons"]))
    text = ('<span class="eyebrow">%s</span>\n      <h1>%s</h1>\n      <p class="lede">%s</p>\n      <div class="btns">%s</div>'
            % (E(h["eyebrow"]), E(h["title"]), E(h["lede"]), btns))
    if h["style"] == "photo":
        hero = '  <header class="hero-photo" style="background-image:url(/assets/img/%s.jpg)">\n      %s\n  </header>\n' % (h["img"], text)
    else:
        hero = ('  <header class="hero-split">\n    <div>\n      %s\n    </div>\n    <img src="/assets/img/%s.jpg" alt="%s" width="1000" height="1000">\n  </header>\n'
                % (text, h["img"], E(h.get("alt", ""))))
    st = cfg["start"]
    start = ('  <section class="section" id="start" aria-labelledby="start-h">\n    <div class="section-head"><div><h2 id="start-h">%s</h2><p>%s</p></div></div>\n'
             '    <div class="features">\n%s    </div>\n  </section>\n\n' % (E(st["title"]), E(st["sub"]), "".join(feature(f) for f in st["features"])))
    b = cfg["band"]
    band = ('  <aside class="band" aria-labelledby="band-h">\n    <div><h2 id="band-h">%s</h2><p>%s</p></div>\n    <div class="btns"><a class="btn primary" href="%s">%s</a></div>\n  </aside>\n'
            % (E(b["title"]), E(b["text"]), b["href"], E(b["cta"])))
    main = ('<main class="atw" id="wp--skip-link--target">\n\n' + hero + "\n" + start + "".join(section(s) for s in cfg["sections"]) + band + "\n</main>\n")

    head = old[:old.index("</head>")]
    head = re.sub(r"\s*<style[^>]*>.*?</style>", "", head, flags=re.S)
    head = re.sub(r"\s*<script>(?:(?!</script>).)*</script>", "", head, flags=re.S)
    head = re.sub(r"<title>.*?</title>", "<title>%s</title>" % E(cfg["title"]), head, flags=re.S)
    head = re.sub(r'<meta name="description" content="[^"]*"\s*/?>', '<meta name="description" content="%s" />' % E(cfg["description"]), head)
    if "atw.css" not in head:
        head += '\n<link rel="stylesheet" href="/assets/atw.css">\n'
    if 'rel="canonical"' not in head:
        head += '<link rel="canonical" href="https://alltheseworlds.us/%s/" />\n' % cfg["slug"]
    head += '<meta property="og:image" content="https://alltheseworlds.us/assets/img/%s.jpg" />\n' % cfg["og_image"]
    a = old.index("<!-- site-header -->")
    bh = old.index("<!-- /site-header -->") + len("<!-- /site-header -->")
    f = old.index("<!-- site-footer -->")
    g = old.index("<!-- /site-footer -->") + len("<!-- /site-footer -->")
    return (head + "</head>\n<body>\n<a class=\"skip-link screen-reader-text\" href=\"#wp--skip-link--target\">Skip to content</a>\n"
            "<div class=\"wp-site-blocks\">\n" + old[a:bh] + "\n" + main + old[f:g] + "\n</div>\n</body>\n</html>\n")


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
}

if __name__ == "__main__":
    for slug in sys.argv[1:]:
        p = PUBLIC / slug / "index.html"
        p.write_text(build(HUBS[slug], p.read_text(encoding="utf-8")), encoding="utf-8")
        print("built", slug)
