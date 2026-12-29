#!/usr/bin/env python3
"""Draw the branded link-preview cards (1200x630) into public/assets/og/.

Mac only (uses WebKit through tools/render_cards.swift). After changing CARDS:
    python3 tools/share_cards.py && python3 tools/social_tags.py
"""
import html, random, re, subprocess, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public/assets/og"

CARDS = {  # page: (label, title, icon in icons.svg)
    "consulting": ("Consulting", "Security, compliance and AI governance small teams can actually run", "partner"),
    "compliance": ("Compliance & security", "Security and compliance that holds up when customers ask", "shield"),
    "soc-2": ("SOC 2", "A clear path to SOC 2, one step at a time", "compliance"),
    "soc-2-kickstarter": ("SOC 2 · Step 1", "SOC 2 Kickstart Sprint", "assess"),
    "soc-2-readiness-sprint-for-saas-teams": ("SOC 2 for SaaS", "SOC 2 readiness without derailing engineering", "assess"),
    "soc-2-six-week-sprint": ("SOC 2 · Step 2", "Build a real SOC 2 readiness program in six weeks", "build"),
    "iso-27001": ("ISO 27001 guide", "An ISO 27001 plan for startups and small businesses", "guide"),
    "iso-27001-readiness": ("ISO 27001", "ISO 27001:2022 readiness, from scope to certification", "lock"),
    "iso-vs-soc-2": ("Compliance guide", "ISO 27001 vs SOC 2: which one do I need?", "triage"),
    "nist-800": ("Security guide", "NIST SP 800: what it is and how to use it", "guide"),
    "hipaa-kit": ("Free kit", "HIPAA Compliance Starter Kit", "health"),
    "vciso": ("vCISO services", "Security leadership without the security theater", "shield"),
    "fractional-ciso": ("Free kit", "Fractional CISO Readiness Kit", "foundation"),
    "ai-governance": ("AI governance guide", "What belongs in an AI governance policy?", "ai"),
    "ai-governance-scorecard": ("Free scorecard", "Are you ready for the AI questions customers now ask?", "assess"),
    "throughline": ("Throughline kit", "Add AI governance to the security program you already run", "register"),
    "cybersecurity-roles-and-ai": ("Security & AI", "Cybersecurity roles and how AI is changing them", "ai"),
    "why-most-soc-2-projects-become-documentation-theater": ("Essay", "Why most SOC 2 projects become documentation theater", "compliance"),
    "who-can-access-messages": ("Privacy at work", "Can your employer read your messages?", "lock"),
    "how-long-will-they-keep-my-emails": ("Privacy at work", "How long do companies keep your emails?", "keep"),
}

PAGE = """<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:M;src:url("%(font)s");font-weight:200 800}
*{box-sizing:border-box}body{margin:0;width:1200px;height:630px;overflow:hidden;position:relative;font-family:M;color:#f1ecf8;
background:radial-gradient(700px 520px at 92%% 45%%,#33235f,transparent 70%%),radial-gradient(800px 500px at 0 0,#16294f,transparent 70%%),#0e0a1c}
svg.bg{position:absolute;inset:0}
.txt{position:absolute;left:76px;top:72px;bottom:68px;width:690px;display:flex;flex-direction:column}
.k{font-size:25px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:#7ee0cf}
h1{margin:auto 0;font-size:%(size)dpx;line-height:1.12;font-weight:750;letter-spacing:-.02em;text-wrap:balance}
.b{display:flex;align-items:center;gap:16px;font-size:27px;font-weight:700}
.b i{width:46px;height:5px;border-radius:3px;background:linear-gradient(90deg,#8be3d3,#a99bff)}
.b span{color:#a79cbd;font-weight:500}</style>
<svg class="bg" width="1200" height="630" viewBox="0 0 1200 630">%(stars)s
<g fill="none" stroke="#5a4a80" stroke-width="2"><ellipse cx="965" cy="315" rx="205" ry="84" transform="rotate(-24 965 315)"/><ellipse cx="965" cy="315" rx="148" ry="196" transform="rotate(18 965 315)" stroke-dasharray="4 9"/></g>
<circle cx="965" cy="315" r="104" fill="#241842" stroke="#8d79e0" stroke-width="2.5"/>
<g fill="#7ee0cf"><circle cx="1152" cy="232" r="9"/><circle cx="905" cy="502" r="6"/></g><circle cx="812" cy="248" r="7" fill="#f5c86a"/>
<svg x="897" y="247" width="136" height="136" viewBox="%(vb)s" style="color:#7ee0cf;--ic-accent:rgba(196,176,255,.32);--ic-solid:#241842">%(icon)s</svg></svg>
<div class="txt"><div class="k">%(label)s</div><h1>%(title)s</h1><div class="b"><i></i>All These Worlds <span>alltheseworlds.us</span></div></div>"""


def main():
    sprite = (ROOT / "public/assets/icons.svg").read_text()
    OUT.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        jobs = []
        for slug, (label, title, icon) in CARDS.items():
            sym = re.search(r'<symbol\b([^>]*\bid="i-%s"[^>]*)>(.*?)</symbol>' % icon, sprite, re.S)
            r = random.Random(slug)
            stars = "".join('<circle cx="%d" cy="%d" r="%.1f" fill="#fff" opacity="%.2f"/>' % (
                r.randrange(1200), r.randrange(630), r.uniform(.7, 2.1), r.uniform(.12, .6)) for _ in range(110))
            n = len(title)
            src = Path(tmp) / (slug + ".html")
            src.write_text(PAGE % dict(
                font=(ROOT / "public/assets/fonts/Manrope-VariableFont_wght.woff2").as_uri(), stars=stars,
                size=78 if n < 32 else 66 if n < 48 else 58, icon=sym[2], vb=re.search(r'viewBox="([^"]+)"', sym[1])[1],
                label=html.escape(label), title=re.sub(r"\b(SOC|ISO|SP) (\d)", "\\1&nbsp;\\2", html.escape(title))), encoding="utf-8")
            jobs += [str(src), str(OUT / (slug + ".jpg"))]
        tool = Path(tmp) / "render"
        subprocess.run(["swiftc", "-o", str(tool), str(ROOT / "tools/render_cards.swift")], check=True)
        subprocess.run([str(tool)] + jobs, check=True)
    print("%d cards in %s" % (len(CARDS), OUT))


if __name__ == "__main__":
    main()
