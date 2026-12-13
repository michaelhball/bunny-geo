"""Mountain range study places: Natural Earth's range outlines, with two outlines redrawn where
Natural Earth's disagrees with the description of the range. Each redrawn range is a band of
fixed width around a crest line. data/sources/README.md gives the sources.
"""
import collections, heapq, math
import shapely
from shapely.geometry import LineString, MultiPolygon, shape
from shapely.ops import unary_union
import deserts

NAMES = """Alps|Andes|Himalayas|Rocky Mountains|Pyrenees|Ural Mountains|Appalachian Mountains|Alaska Range|Cascade Range|Brooks Range|Sierra Madre Oriental|Sierra Madre Occidental|Atlas Mountains|Drakensberg|Rwenzori Mountains|Ethiopian Highlands|Carpathian Mountains|Scandinavian Mountains|Caucasus Mountains|Balkan Mountains|Dinaric Alps|Hindu Kush|Karakoram|Tian Shan|Altai Mountains|Kunlun Mountains|Western Ghats|Eastern Ghats|Zagros Mountains|Great Dividing Range|Southern Alps/Kā Tiritiri o te Moana|Australian Alps|Transantarctic Mountains|Ellsworth Mountains|Cordillera Blanca|Serra do Mar""".split("|")
# The countries each range lies in. The Antarctic ranges lie in no country. scripts/place_countries.py turns these into the countries a card asks for and the ones
# it accepts.
COUNTRIES = {
    "Alps": ["austria", "france", "germany", "italy", "liechtenstein", "monaco", "slovenia", "switzerland"],
    "Andes": ["argentina", "bolivia", "chile", "colombia", "ecuador", "peru", "venezuela"],
    "Himalayas": ["bhutan", "china", "india", "nepal", "pakistan"],
    "Rocky Mountains": ["canada", "united-states-of-america"],
    "Pyrenees": ["andorra", "france", "spain"],
    "Ural Mountains": ["kazakhstan", "russia"],
    "Appalachian Mountains": ["canada", "united-states-of-america"],
    "Alaska Range": ["united-states-of-america"],
    "Cascade Range": ["canada", "united-states-of-america"],
    "Brooks Range": ["canada", "united-states-of-america"],
    "Sierra Madre Oriental": ["mexico"],
    "Sierra Madre Occidental": ["mexico"],
    "Atlas Mountains": ["algeria", "morocco", "tunisia"],
    "Drakensberg": ["lesotho", "south-africa"],
    "Rwenzori Mountains": ["democratic-republic-of-the-congo", "uganda"],
    "Ethiopian Highlands": ["eritrea", "ethiopia"],
    "Carpathian Mountains": ["austria", "czech-republic", "hungary", "poland", "romania", "serbia", "slovakia", "ukraine"],
    "Scandinavian Mountains": ["finland", "norway", "sweden"],
    "Caucasus Mountains": ["armenia", "azerbaijan", "georgia", "russia"],
    "Balkan Mountains": ["bulgaria", "serbia"],
    "Dinaric Alps": ["albania", "bosnia-and-herzegovina", "croatia", "italy", "kosovo", "montenegro", "serbia", "slovenia"],
    "Hindu Kush": ["afghanistan", "pakistan", "tajikistan"],
    "Karakoram": ["china", "india", "pakistan", "tajikistan"],
    "Tian Shan": ["china", "kazakhstan", "kyrgyzstan", "tajikistan", "uzbekistan"],
    "Altai Mountains": ["china", "kazakhstan", "mongolia", "russia"],
    "Kunlun Mountains": ["china"],
    "Western Ghats": ["india"],
    "Eastern Ghats": ["india"],
    "Zagros Mountains": ["iran", "iraq", "turkey"],
    "Great Dividing Range": ["australia"],
    "Southern Alps/Kā Tiritiri o te Moana": ["new-zealand"],
    "Australian Alps": ["australia"],
    "Transantarctic Mountains": [],
    "Ellsworth Mountains": [],
    "Cordillera Blanca": ["peru"],
    "Serra do Mar": ["brazil"],
}


# Ranges whose map card asks for a line drawn along the range: the long, narrow ones. The line is
# graded against the range's middle line, one for each large piece of its outline.
LINES = ["Andes", "Ural Mountains", "Transantarctic Mountains", "Drakensberg", "Great Dividing Range",
         "Kunlun Mountains", "Southern Alps/Kā Tiritiri o te Moana", "Scandinavian Mountains", "Cascade Range",
         "Western Ghats", "Himalayas", "Appalachian Mountains", "Rocky Mountains", "Eastern Ghats", "Tian Shan",
         "Serra do Mar", "Caucasus Mountains", "Zagros Mountains", "Atlas Mountains", "Sierra Madre Oriental",
         "Ellsworth Mountains", "Sierra Madre Occidental", "Altai Mountains", "Alps", "Pyrenees", "Alaska Range",
         "Balkan Mountains", "Carpathian Mountains", "Dinaric Alps", "Brooks Range"]
# Broad ranges whose map card asks for a pin near the middle, as a desert's does, when the range
# is large enough. The other ranges take a pin anywhere inside the outline.
CENTRES = ["Ethiopian Highlands", "Hindu Kush", "Karakoram"]
# An outline piece with at least this share of the range's area has its own middle line.
LINE_PIECE_SHARE = 0.1


def farthest(graph, start):
    """The node farthest from start along the graph's edges, and the path to it."""
    dist, prev, heap = {start: 0}, {}, [(0, start)]
    while heap:
        d, node = heapq.heappop(heap)
        if d > dist[node]:
            continue
        for other, length in graph[node]:
            if d + length < dist.get(other, math.inf):
                dist[other], prev[other] = d + length, node
                heapq.heappush(heap, (d + length, other))
    end = max(dist, key=dist.get)
    path = [end]
    while path[-1] != start:
        path.append(prev[path[-1]])
    return end, path[::-1]


def crest(geometry):
    """The range's middle line, one line for each outline piece with LINE_PIECE_SHARE of its area,
    largest first, as GeoJSON."""
    outline = shapely.make_valid(shape(geometry))
    pieces = sorted(getattr(outline, "geoms", [outline]), key=lambda p: p.area, reverse=True)
    lines = [middle_line(piece) for piece in pieces if piece.area >= LINE_PIECE_SHARE * outline.area]
    return {"type": "MultiLineString", "coordinates": lines}


def middle_line(piece):
    """The longest path along the Voronoi skeleton of an outline piece, measured in an equal-area
    projection and simplified, as GeoJSON coordinates."""
    forward, back = deserts.equal_area(piece.centroid.x)
    flat = forward(piece).buffer(0)
    step = max(2.0, math.sqrt(flat.area) / 150)
    boundary = shapely.segmentize(flat.exterior, step)
    edges = shapely.voronoi_polygons(shapely.MultiPoint(shapely.get_coordinates(boundary)), only_edges=True)
    shapely.prepare(flat)
    graph = collections.defaultdict(list)
    for edge in edges.geoms:
        if not flat.contains(edge):
            continue
        a, b = [tuple(round(c, 3) for c in point) for point in edge.coords]
        graph[a].append((b, math.dist(a, b)))
        graph[b].append((a, math.dist(a, b)))
    end, _ = farthest(graph, next(iter(graph)))
    _, path = farthest(graph, end)
    line = back(LineString(path).simplify(step * 3))
    return [[round(x, 3), round(y, 3)] for x, y in line.coords]


def widen(geometry, half_width_km):
    """The outline within half_width_km of a line."""
    forward, back = deserts.equal_area(geometry.centroid.x)
    return back(forward(geometry).buffer(half_width_km))


def band(crest, half_width_km):
    """The outline within half_width_km of a crest line, given as longitude and latitude points."""
    return widen(LineString(crest), half_width_km)


def shared_border(a, b):
    """The border two provinces share."""
    return shapely.intersection(a.boundary, b.buffer(1e-6))


def corrected(provinces, countries):
    """The redrawn outlines, by range name."""
    province = lambda name: unary_union([shape(f["geometry"]) for f in provinces
        if f["properties"]["name"] == name and f["properties"]["adm0_a3"] == "ZAF"])
    lesotho = unary_union([shape(f["geometry"]) for f in countries if f["properties"]["ADMIN"] == "Lesotho"])
    # The Drakensberg runs from the Baziya mountains near Tsolo along Lesotho's eastern border,
    # then along the KwaZulu-Natal border with the Free State and with Mpumalanga near
    # Wakkerstroom, then north along the Mpumalanga escarpment past Graskop and the Blyde River
    # Canyon to Tzaneen.
    lesotho_east = shapely.clip_by_rect(lesotho.boundary, 28.4, -30.45, 29.6, -28.7)
    free_state = shared_border(province("KwaZulu-Natal"), province("Free State"))
    mpumalanga = shapely.clip_by_rect(shared_border(province("KwaZulu-Natal"), province("Mpumalanga")), 29.5, -28, 30.3, -27)
    drakensberg = unary_union([
        band([(28.5, -31.5), (28.45, -30.85), (28.55, -30.4)], 30),
        *[widen(part, 30) for part in (lesotho_east, free_state, mpumalanga)],
        band([(30.15, -27.35), (30.5, -26.6), (30.55, -25.95), (30.75, -25.6), (30.75, -25.1), (30.89, -24.87),
              (30.82, -24.57), (30.6, -24.4), (30.05, -24.0), (30.0, -23.85)], 30),
    ])
    # The Cordillera Blanca runs north-west for about 200 km between 8°08′ and 9°58′ S and is
    # about 21 km wide, with Huascarán near its middle.
    cordillera_blanca = band([(-77.85, -8.15), (-77.61, -9.12), (-77.02, -9.95)], 10.5)
    return {"Drakensberg": drakensberg, "Cordillera Blanca": cordillera_blanca}


def prepare_ranges(regions, provinces, countries):
    """Each range's name, region and outline as GeoJSON, in NAMES order."""
    redrawn = corrected(provinces, countries)
    out = []
    for name in NAMES:
        features = [f for f in regions if f["properties"]["NAME_EN"] == name]
        assert features, name
        if name in redrawn:
            outline = redrawn[name].simplify(0.01)
            polygons = [[[[round(x, 6), round(y, 6)] for x, y in ring.coords] for ring in (p.exterior, *p.interiors)]
                        for p in (outline.geoms if isinstance(outline, MultiPolygon) else [outline])]
        else:
            polygons = []
            for f in features:
                g = f["geometry"]
                polygons.extend(g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]])
        out.append((name, features[0]["properties"]["REGION"], dict(type="MultiPolygon", coordinates=polygons)))
    return out
