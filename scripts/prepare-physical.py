"""Build the optional physical study places, rivers, mountain ranges and deserts, from the
Natural Earth files in data/sources (scripts/download-geography.py fetches them). Needs Shapely
2.1 or later: uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/prepare-physical.py
"""
import json, re, unicodedata
from pathlib import Path
import shapely
from shapely.geometry import shape
import deserts, physical_aliases, place_countries, ranges, rivers

regions = deserts.read("regions")
out = []

def add(kind, name, region, geometry, aliases=()):
    slug = unicodedata.normalize("NFKD",name).encode("ascii","ignore").decode().lower()
    point = geometry["coordinates"]
    while isinstance(point[0],list):
        point = point[0]
    out.append(dict(id=kind+"-"+re.sub("[^a-z0-9]+","-",slug).strip("-"), name=name,
        region=region, kind=kind, geometry=geometry, center=point, aliases=list(aliases),
        tags=[], info="", source="Natural Earth", archived=False, approximate=False, small=False))

# Rivers come from scripts/rivers.py, which routes each river from its source to its mouth.
out += rivers.prepare_rivers(deserts.read("rivers"), deserts.read("marine"))

# Ranges come from scripts/ranges.py, which redraws two of Natural Earth's outlines.
for name, region, geometry in ranges.prepare_ranges(regions, deserts.read("admin-1"), deserts.read("map-units")):
    add("range", name, region, geometry)
    if name in ranges.LINES:
        out[-1]["crest"] = ranges.crest(geometry)
    if name in ranges.CENTRES:
        center, pin_radius = deserts.pin_target(shapely.make_valid(shape(geometry)))
        if pin_radius:
            out[-1].update(center=center, pinRadiusKm=pin_radius)
# Each river and range lists the countries it lies in, for its countries card.
countries = place_countries.outlines(deserts.seed_places())
for place in out:
    place_countries.add_countries(place, (rivers.COUNTRIES if place["kind"] == "river" else ranges.COUNTRIES)[place["name"]], countries)
# Deserts come from scripts/deserts.py, which corrects some of Natural Earth's outlines.
out += deserts.prepare_deserts(regions, deserts.seed_places(), deserts.read("admin-1"))
# Other names for typed answers come from data/physical-aliases.json.
physical_aliases.apply(out)
Path(__file__).resolve().parents[1].joinpath("server/physical-places.json").write_text(json.dumps(out,separators=(",",":")))
