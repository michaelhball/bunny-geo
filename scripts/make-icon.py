#!/usr/bin/env python3
"""Draws the bunny geo icon and renders every size the website and Android app use.

The icon is a pair of bunny ears over the Earth. The continents come from
public/data/world.json, seen from above 12°E, 22°N. Needs rsvg-convert
(librsvg) and ImageMagick 7 (`magick`).

Writes:
  public/favicon.svg, public/favicon.ico (16, 32, 48), public/bunny-geo-touch.png (180)
  mobile/play/icon-512.png
  mobile/android/app/src/main/res/mipmap-*/ic_launcher.png (launchers before Android 8)
  mobile/android/app/src/main/res/drawable-nodpi/icon_foreground.png and icon_monochrome.png
  mobile/android/app/src/main/res/drawable/icon_background.xml
"""
import json
import math
import pathlib
import subprocess
import tempfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
RES = ROOT / "mobile/android/app/src/main/res"

SKY, DEEP = "#075985", "#0B3B4A"  # background, top left to bottom right
SEA_LIGHT, SEA = "#7DD3FC", "#0284C7"
PARCHMENT = "#CDBDA6"  # inner ears, shared with bunny hop

EAR_L = "M205.43,253.03 C147.93,198.18 93.13,92.12 146.98,69.26 C200.83,46.41 239.06,159.5 238.57,238.97 Z"
EAR_R = "M273.43,238.97 C272.94,159.5 311.17,46.41 365.02,69.26 C418.87,92.12 364.07,198.18 306.57,253.03 Z"
IN_L = ("M202.46,199.97 C194.73,203.26 168.97,172.25 153.88,136.71 C145.3,116.5 146.59,96.59 156.75,92.28 "
        "C166.91,87.96 182.12,100.87 190.7,121.08 C205.79,156.62 210.2,196.69 202.46,199.97 Z")
IN_R = ("M309.54,199.97 C301.8,196.69 306.21,156.62 321.3,121.08 C329.88,100.87 345.09,87.96 355.25,92.28 "
        "C365.41,96.59 366.7,116.5 358.12,136.71 C343.03,172.25 317.27,203.26 309.54,199.97 Z")

# Globe centre and radius in the 512-unit drawing; the white rim adds RIM.
CX, CY, R, RIM = 256, 330, 118, 16
LON0, LAT0 = 12, 22


def project(lon, lat):
    """Orthographic projection; points on the far side move to the edge of the disc."""
    lam, phi, phi0 = math.radians(lon - LON0), math.radians(lat), math.radians(LAT0)
    cosc = math.sin(phi0) * math.sin(phi) + math.cos(phi0) * math.cos(phi) * math.cos(lam)
    x = math.cos(phi) * math.sin(lam)
    y = math.cos(phi0) * math.sin(phi) - math.sin(phi0) * math.cos(phi) * math.cos(lam)
    if cosc < 0:
        n = math.hypot(x, y) or 1
        x, y = x / n, y / n
    return CX + x * R, CY - y * R, cosc


def simplify(pts, tol):
    """Douglas-Peucker on an open line."""
    if len(pts) < 3:
        return pts
    (x1, y1), (x2, y2) = pts[0], pts[-1]
    dx, dy = x2 - x1, y2 - y1
    length = math.hypot(dx, dy) or 1e-9
    best, idx = 0.0, 0
    for i in range(1, len(pts) - 1):
        d = abs(dy * pts[i][0] - dx * pts[i][1] + x2 * y1 - y2 * x1) / length
        if d > best:
            best, idx = d, i
    if best > tol:
        return simplify(pts[:idx + 1], tol)[:-1] + simplify(pts[idx:], tol)
    return [pts[0], pts[-1]]


def land_path(tol=1.6, min_area=60):
    world = json.loads((ROOT / "public/data/world.json").read_text())
    out = []
    for feature in world["features"]:
        geometry = feature.get("geometry") or {}
        polygons = geometry.get("coordinates", [])
        if geometry.get("type") == "Polygon":
            polygons = [polygons]
        elif geometry.get("type") != "MultiPolygon":
            continue
        for polygon in polygons:
            projected = [project(lon, lat) for lon, lat in polygon[0]]
            if max(p[2] for p in projected) < 0.05:
                continue
            pts = [(x, y) for x, y, _ in projected]
            area = 0.5 * abs(sum(pts[i][0] * pts[i - 1][1] - pts[i - 1][0] * pts[i][1] for i in range(len(pts))))
            if area < min_area:
                continue
            # Rings start and end on the same point, so simplify each half separately.
            half = len(pts) // 2
            pts = simplify(pts[:half + 1], tol)[:-1] + simplify(pts[half:], tol)
            if len(pts) >= 4:
                out.append("M" + " L".join(f"{x:.1f},{y:.1f}" for x, y in pts) + "Z")
    return " ".join(out)


LAND = land_path()


def art():
    """Ears and globe on a transparent background."""
    return (f'<path d="{EAR_L}" fill="#FFFFFF"/><path d="{EAR_R}" fill="#FFFFFF"/>'
            f'<path d="{IN_L}" fill="{PARCHMENT}"/><path d="{IN_R}" fill="{PARCHMENT}"/>'
            f'<circle cx="{CX}" cy="{CY}" r="{R + RIM}" fill="#FFFFFF"/>'
            f'<circle cx="{CX}" cy="{CY}" r="{R}" fill="url(#sea)"/>'
            f'<g clip-path="url(#disc)"><path d="{LAND}" fill="#FFFFFF" stroke="#FFFFFF" '
            f'stroke-width="2.5" stroke-linejoin="round"/></g>')


DEFS = (f'<linearGradient id="bg" x2="1" y2="1"><stop offset="0" stop-color="{SKY}"/>'
        f'<stop offset="1" stop-color="{DEEP}"/></linearGradient>'
        f'<radialGradient id="sea" cx="0.36" cy="0.32" r="0.8"><stop offset="0" stop-color="{SEA_LIGHT}"/>'
        f'<stop offset="1" stop-color="{SEA}"/></radialGradient>'
        f'<clipPath id="disc"><circle cx="{CX}" cy="{CY}" r="{R}"/></clipPath>')


def square(corner=0):
    """The whole icon. corner is the corner radius in 512 units."""
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">\n'
            f'<defs>{DEFS}</defs>\n'
            f'<rect width="512" height="512" rx="{corner}" fill="url(#bg)"/>\n'
            f'<g transform="translate(0 4)">{art()}</g>\n</svg>\n')


def adaptive(layer):
    """An Android adaptive-icon layer: 108 dp, with the drawing in the 72 dp the mask shows."""
    if layer == "foreground":
        body = art()
    else:  # monochrome: the white shapes only; the system tints them
        body = (f'<mask id="cut"><rect x="-128" y="-128" width="768" height="768" fill="#FFFFFF"/>'
                f'<path d="{IN_L}" fill="#000000"/><path d="{IN_R}" fill="#000000"/>'
                f'<circle cx="{CX}" cy="{CY}" r="{R}" fill="#000000"/></mask>'
                f'<g mask="url(#cut)"><path d="{EAR_L}" fill="#FFFFFF"/><path d="{EAR_R}" fill="#FFFFFF"/>'
                f'<circle cx="{CX}" cy="{CY}" r="{R + RIM}" fill="#FFFFFF"/></g>'
                f'<g clip-path="url(#disc)"><path d="{LAND}" fill="#FFFFFF" stroke="#FFFFFF" '
                f'stroke-width="2.5" stroke-linejoin="round"/></g>')
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-128 -128 768 768">\n'
            f'<defs>{DEFS}</defs>\n<g transform="translate(0 4)">{body}</g>\n</svg>\n')


BACKGROUND_XML = f'''<shape xmlns:android="http://schemas.android.com/apk/res/android">
    <gradient android:angle="315" android:startColor="{SKY}" android:endColor="{DEEP}" />
</shape>
'''


def render(svg_text, size, out, tmp):
    src = pathlib.Path(tmp) / "icon.svg"
    src.write_text(svg_text)
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(src), "-o", str(out)], check=True)
    print(f"wrote {out.relative_to(ROOT)} ({size} px)")


def main():
    favicon = square(corner=104)
    (ROOT / "public/favicon.svg").write_text(favicon)
    print("wrote public/favicon.svg")
    with tempfile.TemporaryDirectory() as tmp:
        sizes = []
        for size in (16, 32, 48):
            png = pathlib.Path(tmp) / f"fav{size}.png"
            subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), "-o", str(png)],
                           input=favicon.encode(), check=True)
            sizes.append(str(png))
        subprocess.run(["magick", *reversed(sizes), str(ROOT / "public/favicon.ico")], check=True)
        print("wrote public/favicon.ico (16, 32, 48 px)")

        # iOS and Google Play round the corners themselves.
        render(square(), 180, ROOT / "public/bunny-geo-touch.png", tmp)
        render(square(), 512, ROOT / "mobile/play/icon-512.png", tmp)
        render(square(), 1024, ROOT / "mobile/ios/App/Assets.xcassets/AppIcon.appiconset/globe.png", tmp)

        # Launchers before Android 8 show this PNG as it is, so it carries its own corners.
        for density, size in [("mdpi", 48), ("hdpi", 72), ("xhdpi", 96), ("xxhdpi", 144), ("xxxhdpi", 192)]:
            render(square(corner=92), size, RES / f"mipmap-{density}/ic_launcher.png", tmp)

        # Adaptive layers at xxxhdpi (108 dp x 4).
        render(adaptive("foreground"), 432, RES / "drawable-nodpi/icon_foreground.png", tmp)
        render(adaptive("monochrome"), 432, RES / "drawable-nodpi/icon_monochrome.png", tmp)
    (RES / "drawable/icon_background.xml").write_text(BACKGROUND_XML)
    print("wrote mobile/android/app/src/main/res/drawable/icon_background.xml")


if __name__ == "__main__":
    main()
