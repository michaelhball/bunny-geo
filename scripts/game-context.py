"""Generate the lightweight, unlabeled background for the games: land, with the lakes the maps
draw from zoom 3, where the US states game opens, on top."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
world = json.loads((root / "public/data/world.json").read_text())


def polygon_path(polygon):
    """An SVG path for one polygon at 20 units per degree, or None when it is too small to see."""
    commands = []
    for ring in polygon:
        points = []
        for lon, lat in ring:
            x, y = round((lon + 180) * 20), round((90 - lat) * 20)
            if not points or (x - points[-1][0])**2 + (y - points[-1][1])**2 >= 9:
                points.append((x, y))
        if len(points) >= 3:
            commands.append("M" + " ".join(f"{x},{y}" for x, y in points) + "Z")
    return '<path d="' + "".join(commands) + '"/>' if commands else None


def paths(geometries):
    out = []
    for geometry in geometries:
        polygons = geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
        out.extend(path for polygon in polygons if (path := polygon_path(polygon)))
    return "".join(out)


land = paths(feature["geometry"] for feature in world["features"])
lakes = paths(band["geometry"] for band in world["lakes"] if band["minZoom"] <= 3)
group = '<g fill="{}" stroke="#b8c2bb" stroke-width="1.25" fill-rule="evenodd">{}</g>'
svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 7200 3600">' + group.format("#e1e4dc", land)
       + group.format("#d9eaf2", lakes) + '</svg>')
(root / "src/assets/game-context.svg").write_text(svg)
