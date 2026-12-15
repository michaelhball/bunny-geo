"""Desert study places: Natural Earth's desert outlines, corrected where they disagree with the
usual descriptions of a desert, with each desert's centre, how far from it a pin may land, and
the countries the desert lies in. data/sources/README.md gives the sources of each correction.

Run on its own to rewrite the deserts in server/physical-places.json:
uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/deserts.py
"""
import json, math, re, unicodedata
from pathlib import Path
import numpy as np
import shapely
from shapely.geometry import MultiPolygon, Point, Polygon, box, shape
from shapely.ops import polylabel, unary_union
import physical_aliases

ROOT = Path(__file__).resolve().parents[1]
NAMES = """Sahara|Gobi Desert|Kalahari Desert|Namib|Atacama Desert|Sonoran Desert|Chihuahuan Desert|Thar Desert|Taklamakan|Great Victoria Desert|Great Sandy Desert|Gibson Desert|Simpson Desert|Tanami Desert|Syrian Desert|Karakum Desert|Dasht-e Kavir|Dasht-e Lut|Rub' al Khali|Nubian Desert|Libyan Desert|Danakil Desert|Registan Desert|Kyzyl Kum""".split("|")
# A desert takes a pin within half the radius of a circle of its area from its centre. A desert
# smaller than this, in km², or one whose target circle would lie mostly outside it, such as a
# coastal strip or a desert around a gulf, takes a pin anywhere inside its outline instead.
SMALL_KM2 = math.pi * 200 ** 2
CIRCLE_INSIDE = 0.6
# The countries each desert lies in, as Britannica and Wikipedia list them. A card asks for all
# of them. Another country holding at least ACCEPTED_SHARE of the outline's area is not wrong.
COUNTRIES = {
    "Sahara": ["algeria", "chad", "egypt", "libya", "mali", "mauritania", "morocco", "niger",
               "sahrawi-arab-democratic-republic", "sudan", "tunisia"],
    "Gobi Desert": ["china", "mongolia"],
    "Kalahari Desert": ["botswana", "namibia", "south-africa"],
    "Namib": ["angola", "namibia", "south-africa"],
    "Atacama Desert": ["chile"],
    "Sonoran Desert": ["mexico", "united-states-of-america"],
    "Chihuahuan Desert": ["mexico", "united-states-of-america"],
    "Thar Desert": ["india", "pakistan"],
    "Taklamakan": ["china"],
    "Great Victoria Desert": ["australia"],
    "Great Sandy Desert": ["australia"],
    "Gibson Desert": ["australia"],
    "Simpson Desert": ["australia"],
    "Tanami Desert": ["australia"],
    "Syrian Desert": ["iraq", "jordan", "saudi-arabia", "syria"],
    "Karakum Desert": ["turkmenistan"],
    "Dasht-e Kavir": ["iran"],
    "Dasht-e Lut": ["iran"],
    "Rub' al Khali": ["oman", "saudi-arabia", "united-arab-emirates", "yemen"],
    "Nubian Desert": ["sudan"],
    "Libyan Desert": ["egypt", "libya", "sudan"],
    "Danakil Desert": ["djibouti", "eritrea", "ethiopia"],
    "Registan Desert": ["afghanistan"],
    "Kyzyl Kum": ["kazakhstan", "uzbekistan"],
}
ACCEPTED_SHARE = 0.001
EARTH_KM = 6371.0088


def equal_area(lon0):
    """Sinusoidal projection about lon0, in km, which keeps areas: a function from degrees to the
    projection and one back, each over a geometry."""
    def forward(xy):
        phi = np.radians(xy[:, 1])
        return np.column_stack([EARTH_KM * np.radians(xy[:, 0] - lon0) * np.cos(phi), EARTH_KM * phi])
    def back(xy):
        lat = np.degrees(xy[:, 1] / EARTH_KM)
        return np.column_stack([lon0 + np.degrees(xy[:, 0] / (EARTH_KM * np.cos(np.radians(lat)))), lat])
    return (lambda g: shapely.transform(g, forward)), (lambda g: shapely.transform(g, back))


def land(places, *ids):
    return unary_union([shapely.make_valid(shape(places[i]["geometry"])) for i in ids])


def corrections(places, provinces):
    """Each corrected desert's outline from Natural Earth's, as a function of that outline."""
    namibia, south_africa, botswana = (land(places, i) for i in ("namibia", "south-africa", "botswana"))
    baja = unary_union([shapely.make_valid(shape(f["geometry"])) for f in provinces
                        if f["properties"].get("admin") == "Mexico" and f["properties"]["name"] in ("Baja California", "Baja California Sur")])
    # The Syr Darya from the Fergana Valley to the North Aral Sea, and the former eastern shore of
    # the Aral Sea down to the Amu Darya delta.
    syr_darya = [(69.3, 40.2), (68.9, 40.9), (68.0, 41.3), (68.3, 42.6), (68.0, 43.4), (67.0, 44.0), (66.0, 44.6),
                 (65.5, 44.85), (64.5, 45.3), (63.3, 45.6), (62.1, 45.76), (61.2, 46.1)]
    aral_shore = [(61.2, 46.1), (61.4, 45.0), (60.7, 44.2), (59.6, 43.6)]
    beyond_kyzyl_kum = Polygon(syr_darya + aral_shore + [(56, 43.6), (56, 50), (75, 50), (75, 40.2)])
    return {
        # The southern edge follows the 150 mm rainfall line, near 15°N; Natural Earth reaches 10°N in Chad and Sudan.
        "Sahara": lambda g: g.difference(box(-20, -10, 40, 15)),
        # Eastern Libya, western Egypt and the far north-west of Sudan, about 1,000 km from north to south.
        "Libyan Desert": lambda g: g.difference(box(15, -10, 40, 20)),
        # Between the Amu Darya and the Syr Darya, south-east of the Aral Sea.
        "Kyzyl Kum": lambda g: g.difference(beyond_kyzyl_kum),
        # From the Uzboy and the Kopet Dag to the Amu Darya, ending at the Khorezm oasis near 42°N;
        # the Ustyurt Plateau to the north is a separate region.
        "Karakum Desert": lambda g: g.difference(box(50, 42, 65, 50)),
        # Almost all of Botswana, the eastern third of Namibia and the north of South Africa's
        # Northern Cape. Natural Earth's outline runs from the Angolan coast through western and
        # central Namibia instead.
        "Kalahari Desert": lambda g: unary_union([
            g.intersection(box(18, -28.5, 26, -10)),
            botswana.difference(Polygon([(25.4, -26.0), (26.2, -23.5), (27.0, -21.5), (27.4, -19.5), (30, -19.5), (30, -26.0)])),
            namibia.intersection(box(18.5, -28.5, 21.5, -17.3)),
            south_africa.intersection(box(20, -28.5, 24.6, -24)),
        ]),
        # Along the Atlantic coast from Namibe in Angola to the Olifants River in South Africa,
        # 50 to 160 km wide. Natural Earth stops at 27°S and reaches inland to 17°E there; south
        # of 25.5°S the coast's land up to a line past Aus and the Richtersveld replaces it.
        "Namib": lambda g: unary_union([g.intersection(box(10, -25.5, 20, -10)), unary_union([namibia, south_africa]).intersection(Polygon([
            (14.5, -25.5), (16.22, -25.5), (16.3, -26.4), (16.5, -27.3), (16.9, -28.2), (17.2, -28.9),
            (17.5, -29.6), (17.8, -30.4), (18.2, -31.2), (18.5, -31.8), (14.5, -31.8)]))]),
        # Most of the Baja California peninsula, from El Rosario south to the Magdalena Plain,
        # and the Gulf coast; the north-west's chaparral and the Cape region are not desert.
        "Sonoran Desert": lambda g: unary_union([g, baja.intersection(unary_union([
            box(-118, 24.0, -109, 30.1), box(-115.4, 30.1, -114, 32.0)]))]),
    }


def polygons_of(geometry):
    return [p for p in getattr(geometry, "geoms", [geometry]) if p.geom_type == "Polygon" and not p.is_empty]


def as_geojson(geometry):
    def ring(r): return [[round(x, 5), round(y, 5)] for x, y, *_ in r.coords]
    return {"type": "MultiPolygon", "coordinates": [[ring(p.exterior), *map(ring, p.interiors)] for p in polygons_of(geometry)]}


def pin_target(outline):
    """An outline's centre and how far from it a pin may land, in km, or None when a pin anywhere
    inside the outline counts. The centre is the centroid, or the point farthest from the edge
    when the centroid falls outside."""
    forward, back = equal_area((outline.bounds[0] + outline.bounds[2]) / 2)
    flat = forward(outline)
    km2 = flat.area
    middle = flat.centroid if flat.contains(flat.centroid) else polylabel(max(polygons_of(flat), key=lambda p: p.area), 1)
    center = [round(v, 3) for v in back(middle).coords[0]]
    radius = math.sqrt(km2 / math.pi) / 2
    circle = middle.buffer(radius)
    inside = km2 >= SMALL_KM2 and circle.intersection(flat).area >= CIRCLE_INSIDE * circle.area
    return center, int(round(radius, -1)) if inside else None


def prepare_deserts(regions, places, provinces):
    """The desert study places, in NAMES order."""
    fix = corrections(places, provinces)
    countries = {i: shapely.make_valid(shape(p["geometry"])) for i, p in places.items()
                 if p["kind"] in ("country", "territory") and p["geometry"]["type"] in ("Polygon", "MultiPolygon")}
    out = []
    for name in NAMES:
        fs = [f for f in regions if f["properties"]["NAME_EN"] == name]
        assert fs, name
        outline = unary_union([shapely.make_valid(shape(f["geometry"])) for f in fs])
        if name in fix:
            outline = MultiPolygon([p for p in polygons_of(fix[name](outline).simplify(0.01)) if p.area > 0.01])
            geometry = as_geojson(outline)
        else:
            # An outline without a correction keeps Natural Earth's coordinates.
            geometry = {"type": "MultiPolygon", "coordinates": [poly for f in fs for poly in
                        (f["geometry"]["coordinates"] if f["geometry"]["type"] == "MultiPolygon" else [f["geometry"]["coordinates"]])]}
        forward, back = equal_area((outline.bounds[0] + outline.bounds[2]) / 2)
        flat = forward(outline)
        km2 = flat.area
        center, pin_radius = pin_target(outline)
        shares = {cid: forward(outline.intersection(country)).area / km2
                  for cid, country in countries.items() if outline.intersects(country)}
        required = COUNTRIES[name]
        for cid in required:
            assert shares.get(cid, 0) > 0, (name, cid)
        accepted = sorted(cid for cid, share in shares.items() if share >= ACCEPTED_SHARE and cid not in required)
        slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
        place = dict(id="desert-" + re.sub("[^a-z0-9]+", "-", slug).strip("-"), name=name,
                     region=fs[0]["properties"]["REGION"], kind="desert", geometry=geometry,
                     center=center, aliases=[], tags=[], info="", source="Natural Earth" + (" (corrected)" if name in fix else ""),
                     archived=False, approximate=False, small=False, countries=required)
        if accepted:
            place["acceptedCountries"] = accepted
        if pin_radius:
            place["pinRadiusKm"] = pin_radius
        out.append(place)
    return out


def read(name):
    return json.loads((ROOT / "data/sources" / (name + ".geojson")).read_text())["features"]


def seed_places():
    return {p["id"]: p for p in json.loads((ROOT / "data/places.json").read_text())}


if __name__ == "__main__":
    file = ROOT / "server/physical-places.json"
    others = [p for p in json.loads(file.read_text()) if p["kind"] != "desert"]
    deserts = prepare_deserts(read("regions"), seed_places(), read("admin-1"))
    file.write_text(json.dumps(physical_aliases.apply(others + deserts), separators=(",", ":")))
    for d in deserts:
        print(d["name"], d.get("pinRadiusKm", "inside"), d["center"], d["countries"], d.get("acceptedCountries", []))
