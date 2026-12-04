#!/usr/bin/env python3
"""Draws the Google Play feature graphic (1024 x 500) at mobile/play/feature-graphic.png.

The launcher icon sits on the app's parchment page over a pale world map from
public/data/world.json, beside the name and a one-line description. Needs
rsvg-convert (librsvg) and the Avenir Next font.
"""
import importlib.util
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
# make-icon.py has a hyphen in its name, so it loads from its path, without leaving a __pycache__ in scripts/.
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("make_icon", ROOT / "scripts/make-icon.py")
icon = importlib.util.module_from_spec(spec)
spec.loader.exec_module(icon)

W, H = 1024, 500
PAPER, LAND, INK, OCEAN = "#F4EFE5", "#E4D8C4", "#173540", "#0B4F6C"
FONT = 'font-family="Avenir Next, Avenir, Helvetica Neue, sans-serif"'
NAME = "bunny geo"
LINE = "Learn geography on an interactive map"


def world(lon0=5, x0=512, y0=288, scale=2.8, tol=0.6, min_area=2):
    """Land without Antarctica as one equirectangular path: x = x0 + (lon - lon0) * scale.

    The defaults fit every longitude from Alaska (168°W) to New Zealand (178°E) and every latitude
    from northern Greenland (83°N) to Tierra del Fuego (56°S) inside the 1024 x 500 graphic.
    """
    data = json.loads((ROOT / "public/data/world.json").read_text())
    out = []
    for feature in data["features"]:
        geometry = feature.get("geometry") or {}
        polygons = geometry.get("coordinates", [])
        if geometry.get("type") == "Polygon":
            polygons = [polygons]
        elif geometry.get("type") != "MultiPolygon":
            continue
        for polygon in polygons:
            ring = polygon[0]
            if min(lat for _, lat in ring) < -60:
                continue
            for wrap in (-360, 0, 360):
                pts = [(x0 + (lon + wrap - lon0) * scale, y0 - lat * scale) for lon, lat in ring]
                if max(x for x, _ in pts) < 0 or min(x for x, _ in pts) > W:
                    continue
                area = 0.5 * abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts))))
                if area < min_area:
                    continue
                # Rings start and end on the same point, so simplify each half separately.
                half = len(pts) // 2
                pts = icon.simplify(pts[:half + 1], tol)[:-1] + icon.simplify(pts[half:], tol)
                if len(pts) >= 4:
                    out.append("M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + "Z")
    return " ".join(out)


def graphic():
    card_x, card_y, card = 90, 110, 280
    text_x, base, size = 426, 255, 96
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">\n'
        '<defs><filter id="shadow" x="-20%" y="-20%" width="140%" height="150%">'
        '<feGaussianBlur in="SourceAlpha" stdDeviation="14"/><feOffset dy="12"/>'
        '<feComponentTransfer><feFuncA type="linear" slope="0.35"/></feComponentTransfer>'
        '<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>\n'
        f'<rect width="{W}" height="{H}" fill="{PAPER}"/>\n'
        f'<path d="{world()}" fill="{LAND}" stroke="{PAPER}" stroke-width="0.8"/>\n'
        f'<g filter="url(#shadow)"><svg x="{card_x}" y="{card_y}" width="{card}" height="{card}" viewBox="0 0 512 512">'
        f'<defs>{icon.DEFS}</defs><rect width="512" height="512" rx="112" fill="url(#bg)"/>'
        f'<g transform="translate(0 4)">{icon.art()}</g></svg></g>\n'
        f'<text x="{text_x}" y="{base}" {FONT} font-weight="700" font-size="{size}" letter-spacing="-1" '
        f'fill="{INK}">{NAME}</text>\n'
        f'<text x="{text_x}" y="{base + size * 0.62:.0f}" {FONT} font-weight="500" font-size="{size * 0.29:.0f}" '
        f'fill="{OCEAN}">{LINE}</text>\n</svg>\n')


def main():
    out = ROOT / "mobile/play/feature-graphic.png"
    subprocess.run(["rsvg-convert", "-w", str(W), "-h", str(H), "-o", str(out)], input=graphic().encode(), check=True)
    print(f"wrote {out.relative_to(ROOT)} ({W} x {H} px)")


if __name__ == "__main__":
    main()
