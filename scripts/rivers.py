"""River study places: one line per river from its source to its mouth, routed along Natural
Earth's 10m river network. Natural Earth draws the lower courses of a few rivers as water areas;
those rivers continue along the centre line of that water to the sea. data/sources/README.md
describes the method.

Run on its own to rewrite the rivers in server/physical-places.json:
uv run --python 3.13 --with 'shapely>=2.1' python -B scripts/rivers.py
"""
import collections, heapq, json, math, re, unicodedata
from pathlib import Path
import shapely
from shapely.geometry import LineString, shape
import deserts, physical_aliases, place_countries

ROOT = Path(__file__).resolve().parents[1]
EARTH_KM = 6371.0088

# Region, name, other names the river's own lines carry in Natural Earth, source and mouth as
# longitude and latitude. The source and mouth snap to the nearest vertex of the network, or with
# "mouth" or "both", to the nearest vertex of a line carrying one of the river's names.
RIVERS = [
    ("Africa", "Nile", [], (33.20, 0.43), (30.36, 31.46)),
    ("Africa", "White Nile", [], (33.20, 0.43), (32.51, 15.61)),
    ("Africa", "Blue Nile", ["Abay"], (37.40, 11.60), (32.51, 15.61)),
    ("Africa", "Congo", ["Lualaba"], (26.249, -11.743), (12.33, -6.08)),
    ("Africa", "Niger", [], (-10.73, 9.08), (6.07, 4.30)),
    ("Africa", "Zambezi", [], (24.03, -11.37), (36.35, -18.80)),
    ("Africa", "Orange", [], (28.95, -28.95), (16.45, -28.63)),
    ("Africa", "Limpopo", [], (26.95, -24.20), (33.58, -25.21)),
    ("Asia", "Yangtze", ["Tongtian", "Chang Jiang", "Jinsha"], (90.9, 33.45), (121.93, 31.38), "both"),
    ("Asia", "Yellow River", ["Yellow", "Huang"], (96.0, 34.8), (119.25, 37.75)),
    ("Asia", "Mekong", [], (94.7, 33.75), (106.6, 9.75)),
    ("Asia", "Ganges", [], (79.08, 30.92), (90.65, 22.55), "mouth"),
    ("Asia", "Indus", [], (81.0, 31.4), (67.45, 24.0)),
    ("Asia", "Brahmaputra", ["Dihang"], (82.2, 30.3), (89.75, 23.80)),
    ("Asia", "Irrawaddy", ["Ayeyarwady"], (97.52, 25.70), (95.0, 15.85)),
    ("Asia", "Amur", [], (121.5, 53.33), (141.0, 52.95)),
    ("Asia", "Lena", [], (108.1, 53.9), (128.5, 72.4)),
    ("Asia", "Ob", [], (85.05, 52.45), (70.5, 66.8), "mouth"),
    ("Asia", "Irtysh", ["Ertis"], (90.0, 47.3), (69.05, 61.03)),
    ("Asia", "Euphrates", ["Al Furat", "Firat"], (41.2, 40.1), (47.43, 31.0)),
    ("Asia", "Tigris", [], (39.4, 38.5), (47.43, 31.0)),
    ("Europe", "Danube", [], (8.50, 47.95), (29.75, 45.16)),
    ("Europe", "Rhine", [], (8.67, 46.63), (4.12, 51.98)),
    ("Europe", "Volga", [], (32.47, 57.25), (48.1, 45.9)),
    ("Europe", "Seine", [], (4.72, 47.48), (0.15, 49.44)),
    ("Europe", "Thames", [], (-2.03, 51.69), (0.72, 51.5)),
    ("Europe", "Elbe", [], (15.54, 50.78), (8.72, 53.87), "mouth"),
    ("Europe", "Po", [], (7.09, 44.70), (12.5, 44.95)),
    ("Europe", "Dnieper", [], (33.5, 55.85), (31.95, 46.6)),
    ("Europe", "Don", [], (38.28, 54.03), (39.3, 47.1)),
    ("North America", "Mississippi", [], (-95.21, 47.24), (-89.25, 29.1)),
    ("North America", "Missouri", [], (-111.5, 45.93), (-90.12, 38.81)),
    ("North America", "Ohio", [], (-80.01, 40.44), (-89.13, 36.99)),
    ("North America", "Columbia", [], (-115.86, 50.23), (-124.05, 46.25)),
    ("North America", "Mackenzie", [], (-117.0, 61.2), (-134.9, 69.35)),
    ("North America", "Yukon", [], (-134.3, 60.1), (-165.0, 62.65)),
    ("North America", "St. Lawrence", [], (-75.79, 44.50), (-74.713, 44.999)),
    ("North America", "Rio Grande", [], (-107.5, 37.77), (-97.15, 25.96)),
    ("North America", "Colorado", [], (-105.82, 40.47), (-114.8, 31.8)),
    ("South America", "Amazon", ["Amazonas"], (-73.45, -4.45), (-49.9, -0.1), "mouth"),
    ("South America", "Paraná", [], (-51.0, -20.08), (-58.45, -34.1)),
    ("South America", "Orinoco", [], (-63.37, 2.32), (-60.75, 8.6)),
    ("South America", "Madeira", [], (-65.4, -10.38), (-58.78, -3.38)),
    ("Oceania", "Murray", [], (148.18, -36.8), (138.88, -35.56)),
    ("Oceania", "Darling", [], (145.95, -30.09), (141.9, -34.1)),
]

# Rivers whose lower course is a water area in Natural Earth's marine polygons: that polygon's
# name and a point at its seaward end.
ESTUARIES = {
    "St. Lawrence": ("Saint Lawrence River", (-64.6, 49.9)),
    "Amazon": ("Amazon River", (-49.8, -0.25)),
    "Yangtze": ("Yangtze River", (121.95, 31.25)),
    "Columbia": ("Columbia River", (-124.07, 46.25)),
}

# The countries each river flows through or along. scripts/place_countries.py turns these into
# the countries a card asks for and the ones it accepts.
COUNTRIES = {
    "Nile": ["egypt", "south-sudan", "sudan", "uganda"],
    "White Nile": ["south-sudan", "sudan", "uganda"],
    "Blue Nile": ["ethiopia", "sudan"],
    "Congo": ["angola", "democratic-republic-of-the-congo", "republic-of-the-congo"],
    "Niger": ["benin", "guinea", "mali", "niger", "nigeria"],
    "Zambezi": ["angola", "botswana", "mozambique", "namibia", "zambia", "zimbabwe"],
    "Orange": ["lesotho", "namibia", "south-africa"],
    "Limpopo": ["botswana", "mozambique", "south-africa", "zimbabwe"],
    "Yangtze": ["china"],
    "Yellow River": ["china"],
    "Mekong": ["cambodia", "china", "laos", "myanmar", "thailand", "vietnam"],
    "Ganges": ["bangladesh", "india"],
    "Indus": ["china", "india", "pakistan"],
    "Brahmaputra": ["bangladesh", "china", "india"],
    "Irrawaddy": ["myanmar"],
    "Amur": ["china", "russia"],
    "Lena": ["russia"],
    "Ob": ["russia"],
    "Irtysh": ["china", "kazakhstan", "russia"],
    "Euphrates": ["iraq", "syria", "turkey"],
    "Tigris": ["iraq", "syria", "turkey"],
    "Danube": ["austria", "bulgaria", "croatia", "germany", "hungary", "moldova", "romania", "serbia", "slovakia", "ukraine"],
    "Rhine": ["austria", "france", "germany", "liechtenstein", "netherlands", "switzerland"],
    "Volga": ["russia"],
    "Seine": ["france"],
    "Thames": ["united-kingdom"],
    "Elbe": ["czech-republic", "germany"],
    "Po": ["italy"],
    "Dnieper": ["belarus", "russia", "ukraine"],
    "Don": ["russia"],
    "Mississippi": ["united-states-of-america"],
    "Missouri": ["united-states-of-america"],
    "Ohio": ["united-states-of-america"],
    "Columbia": ["canada", "united-states-of-america"],
    "Mackenzie": ["canada"],
    "Yukon": ["canada", "united-states-of-america"],
    "St. Lawrence": ["canada", "united-states-of-america"],
    "Rio Grande": ["mexico", "united-states-of-america"],
    "Colorado": ["mexico", "united-states-of-america"],
    "Amazon": ["brazil", "colombia", "peru"],
    "Paraná": ["argentina", "brazil", "paraguay"],
    "Orinoco": ["colombia", "venezuela"],
    "Madeira": ["bolivia", "brazil"],
    "Murray": ["australia"],
    "Darling": ["australia"],
}

# A routed edge costs its length in km, divided by three on a line carrying one of the river's
# names and multiplied by three on a line named for another river. Line ends join vertices of
# other lines within JOIN_KM at their length, and bridge gaps to lines within BRIDGE_KM at five
# times their length.
JOIN_KM, BRIDGE_KM = 3, 30
JOIN, BRIDGE = -1, -2
LINE_CLASSES = {"River", "Lake Centerline", "River (Intermittent)", "Lake Centerline (Intermittent)"}


def km(a, b):
    r = math.radians
    h = math.sin(r(b[1] - a[1]) / 2) ** 2 + math.cos(r(a[1])) * math.cos(r(b[1])) * math.sin(r(b[0] - a[0]) / 2) ** 2
    return 2 * EARTH_KM * math.asin(math.sqrt(h))


def lines_of(geometry):
    return geometry["coordinates"] if geometry["type"] == "MultiLineString" else [geometry["coordinates"]]


class Network:
    """Natural Earth's river lines as a graph of vertices. Each edge names the line it lies on."""

    def __init__(self, features):
        key = lambda q: (round(q[0], 5), round(q[1], 5))
        self.edges = collections.defaultdict(list)  # vertex -> [(vertex, km, line index)]
        self.names = {JOIN: frozenset(), BRIDGE: frozenset()}  # line index -> the line's names
        for i, f in enumerate(features):
            p = f["properties"]
            if p["featurecla"] not in LINE_CLASSES: continue
            self.names[i] = frozenset({p["name_en"], p["name"]} - {None})
            for line in lines_of(f["geometry"]):
                for a, b in zip(line, line[1:]):
                    d = km(a, b)
                    self.edges[key(a)].append((key(b), d, i))
                    self.edges[key(b)].append((key(a), d, i))
        self.nodes = list(self.edges)
        self.grid = collections.defaultdict(list)
        for n in self.nodes: self.grid[self.cell(n)].append(n)
        # A line end joins every vertex of another line within JOIN_KM.
        for n in self.nodes:
            if len(self.edges[n]) == 1:
                for m in self.near(n, JOIN_KM, 1):
                    if m != n and all(m != e[0] for e in self.edges[n]):
                        d = km(n, m); self.edges[n].append((m, d, JOIN)); self.edges[m].append((n, d, JOIN))
        # A line end bridges to the nearest vertex of each line within BRIDGE_KM, its own line
        # included, since Natural Earth breaks some rivers into parts.
        lines_at = collections.defaultdict(set)
        for n in self.nodes:
            for e in self.edges[n]:
                if e[2] >= 0: lines_at[n].add(e[2])
        for n in self.nodes:
            if len([e for e in self.edges[n] if e[2] >= 0]) != 1: continue
            adjacent = {e[0] for e in self.edges[n]} | {n}
            nearest = {}
            for m in self.near(n, BRIDGE_KM, 4):
                if m in adjacent: continue
                d = km(n, m)
                for i in lines_at[m]:
                    if d < nearest.get(i, (math.inf,))[0]: nearest[i] = (d, m)
            for d, m in nearest.values():
                self.edges[n].append((m, d, BRIDGE)); self.edges[m].append((n, d, BRIDGE))

    @staticmethod
    def cell(q):
        return math.floor(q[0] * 10), math.floor(q[1] * 10)

    def near(self, q, distance, reach):
        cx, cy = self.cell(q)
        return [n for dx in range(-reach, reach + 1) for dy in range(-reach, reach + 1)
                for n in self.grid[(cx + dx, cy + dy)] if km(q, n) <= distance]

    def snap(self, q, names=None):
        if names:
            own = [n for n in self.nodes if abs(n[1] - q[1]) < 4 and any(self.names[e[2]] & names for e in self.edges[n])]
            best = min(own, key=lambda n: km(q, n), default=None)
            if best and km(q, best) <= 400: return best
        return min(self.nodes, key=lambda n: km(q, n))

    def route(self, names, source, mouth, snap_named=""):
        def cost(d, i):
            if i == JOIN: return d
            if i == BRIDGE: return 5 * d
            return d / 3 if self.names[i] & names else 3 * d if self.names[i] else d
        s = self.snap(source, names if snap_named == "both" else None)
        t = self.snap(mouth, names if snap_named in ("mouth", "both") else None)
        dist, prev, heap = {s: 0}, {}, [(0, s)]
        while heap:
            d, n = heapq.heappop(heap)
            if n == t: break
            if d > dist[n]: continue
            for m, length, i in self.edges[n]:
                nd = d + cost(length, i)
                if nd < dist.get(m, math.inf): dist[m] = nd; prev[m] = n; heapq.heappush(heap, (nd, m))
        if t != s and t not in prev: raise ValueError(f"no route from {s} to {t}")
        path = [t]
        while path[-1] != s: path.append(prev[path[-1]])
        return [list(q) for q in reversed(path)]


def centre_line(water, start, end):
    """The path along the Voronoi skeleton of a water polygon between the skeleton points
    nearest start and end."""
    boundary = shapely.segmentize(water.boundary, 0.005)
    edges = shapely.voronoi_polygons(shapely.MultiPoint(shapely.get_coordinates(boundary)), only_edges=True)
    shapely.prepare(water)
    graph = collections.defaultdict(list)
    for e in edges.geoms:
        if not water.contains(e): continue
        a, b = [tuple(round(c, 6) for c in q) for q in e.coords]
        d = km(a, b); graph[a].append((b, d)); graph[b].append((a, d))
    nodes = list(graph)
    s = min(nodes, key=lambda n: km(n, start)); t = min(nodes, key=lambda n: km(n, end))
    dist, prev, heap = {s: 0}, {}, [(0, s)]
    while heap:
        d, n = heapq.heappop(heap)
        if n == t: break
        if d > dist[n]: continue
        for m, w in graph[n]:
            if d + w < dist.get(m, math.inf): dist[m] = d + w; prev[m] = n; heapq.heappush(heap, (d + w, m))
    path = [t]
    while path[-1] != s: path.append(prev[path[-1]])
    return [list(q) for q in reversed(path)]


def halfway(line):
    """The point halfway along a line."""
    total = sum(km(a, b) for a, b in zip(line, line[1:]))
    gone = 0
    for a, b in zip(line, line[1:]):
        d = km(a, b)
        if gone + d >= total / 2:
            t = (total / 2 - gone) / d if d else 0
            return [round(a[0] + (b[0] - a[0]) * t, 6), round(a[1] + (b[1] - a[1]) * t, 6)]
        gone += d
    return line[-1]


def prepare_rivers(network_features, marine_features):
    """The river study places, in RIVERS order."""
    network = Network(network_features)
    water = {f["properties"]["name"]: shape(f["geometry"]) for f in marine_features}
    out = []
    for region, name, other, source, mouth, *snap_named in RIVERS:
        line = network.route(frozenset([name, *other]), source, mouth, *snap_named)
        if name in ESTUARIES:
            feature, sea = ESTUARIES[name]
            line += centre_line(water[feature], line[-1], sea)
        # Keep the points that move the line by more than 0.01° (about 1 km), to 0.001°.
        line = [[round(x, 3), round(y, 3)] for x, y in LineString(line).simplify(0.01).coords]
        slug = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
        out.append(dict(id="river-" + re.sub("[^a-z0-9]+", "-", slug).strip("-"), name=name, region=region,
            kind="river", geometry=dict(type="MultiLineString", coordinates=[line]), center=halfway(line), aliases=[],
            tags=[], info="", source="Natural Earth", archived=False, approximate=False, small=False))
    return out


def read(name):
    return json.loads((ROOT / "data/sources" / (name + ".geojson")).read_text())["features"]


if __name__ == "__main__":
    path = ROOT / "server/physical-places.json"
    places = json.loads(path.read_text())
    rivers = {p["id"]: p for p in prepare_rivers(read("rivers"), read("marine"))}
    assert set(rivers) == {p["id"] for p in places if p["kind"] == "river"}, "the river list changed"
    countries = place_countries.outlines(deserts.seed_places())
    for river in rivers.values():
        place_countries.add_countries(river, COUNTRIES[river["name"]], countries)
    path.write_text(json.dumps(physical_aliases.apply([rivers.get(p["id"], p) for p in places]), separators=(",", ":")))
