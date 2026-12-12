#!/usr/bin/env python3
"""Build a self-contained preview by embedding the IP01 JPEGs as data URLs."""
from pathlib import Path
import base64
import sys

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / "theme-assets" / "ip01"
PLACEHOLDERS = {
    "__IMG_MIST_BLUE__": ASSETS / "ip01-mist-blue.jpg",
    "__IMG_LAVENDER__": ASSETS / "ip01-lavender.jpg",
    "__IMG_FROSTED_VIOLET__": ASSETS / "ip01-frosted-violet.jpg",
    "__IMG_ROSE__": ASSETS / "ip01-rose.jpg",
}

html = (HERE / "template.html").read_text(encoding="utf-8")
for placeholder, path in PLACEHOLDERS.items():
    if not path.exists():
        sys.exit(f"missing asset: {path}")
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    html = html.replace(placeholder, encoded)

if "__IMG_" in html:
    sys.exit("unreplaced image placeholder remains")

out = HERE / "index.html"
out.write_text(html, encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size} bytes)")
