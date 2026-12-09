"""Build the optional physical study places, rivers, mountain ranges and deserts, from the
Natural Earth files in data/sources (scripts/download-geography.py fetches them). Needs Shapely
2.1 or later: uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/prepare-physical.py
"""
import json, re, unicodedata
from pathlib import Path
import deserts, rivers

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

ranges = """Alps|Andes|Himalayas|Rocky Mountains|Pyrenees|Ural Mountains|Appalachian Mountains|Alaska Range|Cascade Range|Brooks Range|Sierra Madre Oriental|Sierra Madre Occidental|Atlas Mountains|Drakensberg|Rwenzori Mountains|Ethiopian Highlands|Carpathian Mountains|Scandinavian Mountains|Caucasus Mountains|Balkan Mountains|Dinaric Alps|Hindu Kush|Karakoram|Tian Shan|Altai Mountains|Kunlun Mountains|Western Ghats|Eastern Ghats|Zagros Mountains|Great Dividing Range|Southern Alps/Kā Tiritiri o te Moana|Australian Alps|Transantarctic Mountains|Ellsworth Mountains|Cordillera Blanca|Serra do Mar""".split("|")
for kind,names in [("range",ranges)]:
    for name in names:
        fs=[f for f in regions if f["properties"]["NAME_EN"]==name]
        assert fs,name
        polygons=[]
        for f in fs:
            g=f["geometry"]
            polygons.extend(g["coordinates"] if g["type"]=="MultiPolygon" else [g["coordinates"]])
        add(kind,name,fs[0]["properties"]["REGION"],dict(type="MultiPolygon",coordinates=polygons),
            ["Southern Alps"] if name.startswith("Southern Alps/") else [])
# Deserts come from scripts/deserts.py, which corrects some of Natural Earth's outlines.
out += deserts.prepare_deserts(regions, deserts.seed_places(), deserts.read("admin-1"))
Path(__file__).resolve().parents[1].joinpath("server/physical-places.json").write_text(json.dumps(out,separators=(",",":")))
