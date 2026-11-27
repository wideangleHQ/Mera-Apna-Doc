"""Check internal links and anchors in the built book (docs/book). Run after `mdbook build`.

Usage (from docs/):  python tools/check_links.py
"""
import pathlib, re, sys, html
from urllib.parse import unquote

book = pathlib.Path(__file__).resolve().parent.parent / "book"
ids = {}
pages = [p for p in book.rglob("*.html") if p.name not in ("print.html", "toc.html", "404.html")]
for p in pages:
    ids[p.resolve()] = set(re.findall(r'\sid="([^"]+)"', p.read_text(encoding="utf-8")))

bad = []
for p in pages:
    text = p.read_text(encoding="utf-8")
    main = text[text.find("<main>"):text.find("</main>")]  # skip theme chrome
    for href in re.findall(r'href="([^"]+)"', main):
        href = html.unescape(href)
        if re.match(r"^(https?:|mailto:|#$)", href):
            continue
        path, _, anchor = href.partition("#")
        target = (p.parent / unquote(path)).resolve() if path else p.resolve()
        if not target.exists():
            bad.append(f"{p.relative_to(book)}: missing {href}")
        elif anchor and target.suffix == ".html" and anchor not in ids.get(target, set()):
            bad.append(f"{p.relative_to(book)}: missing anchor {href}")
    if "{{#include" in main:
        bad.append(f"{p.relative_to(book)}: unresolved include")

print("\n".join(bad) or f"OK: {len(pages)} pages, all internal links and anchors resolve")
sys.exit(1 if bad else 0)
