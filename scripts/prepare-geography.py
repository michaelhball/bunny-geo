"""Build the offline atlas from local Ultimate Geography notes and Natural Earth.

No Anki database is modified. Source inputs are retained in data/sources.
"""
import json, math, re, unicodedata
import shapely
from shapely.affinity import translate
from shapely.geometry import LineString, MultiPoint, Point, Polygon, box, shape
from shapely.ops import nearest_points, unary_union
from map_boundaries import boundaries
from subdivisions import prepare_subdivisions
from lake_cards import prepare_lake_cards
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
def read(name): return json.loads((ROOT / ('data/sources/' + name + '.geojson')).read_text())['features']
def norm(s): return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', (s or '').lower().removeprefix('the ')).encode('ascii', 'ignore').decode())
def props(f): return {k.lower(): v for k, v in f.get('properties',{}).items()}
def match(fs, name, keys=('name', 'name_long', 'name_en', 'geounit')):
    for key in keys:
        found = [f for f in fs if norm(props(f).get(key)) == norm(name)]
        if found: return found
    return []
def polygons(f):
    g=f.get('geometry',f)
    return g['coordinates'] if g['type']=='MultiPolygon' else [g['coordinates']]
def geometry(fs): return {'type':'MultiPolygon', 'coordinates':[poly for f in fs for poly in polygons(f)]}
def joined(fs):
    """One outline for the features that make up an ocean, such as the North and South Pacific.
    Joining them removes the edge they share, which the maps would otherwise draw along the equator."""
    pieces=[shapely.make_valid(Polygon(poly[0], poly[1:])) for f in fs for poly in polygons(f)]
    union=unary_union(pieces)
    # Pieces that do not meet, such as islands, stay as they are.
    if len(getattr(union,'geoms',[union]))==len(pieces):return geometry(fs)
    return multipolygon(union)
def area(r): return abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(r,r[1:]))/2)
def simplify(points, tolerance=.012):
    if len(points)<8:return points
    a,b=points[0],points[-1];dx,dy=b[0]-a[0],b[1]-a[1];den=dx*dx+dy*dy
    maximum,index=0,0
    for i,p in enumerate(points[1:-1],1):
        t=max(0,min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/den)) if den else 0
        d=(p[0]-a[0]-t*dx)**2+(p[1]-a[1]-t*dy)**2
        if d>maximum:maximum,index=d,i
    if maximum>tolerance*tolerance:return simplify(points[:index+1],tolerance)[:-1]+simplify(points[index:],tolerance)
    return [a,b]
def compact(g):
    out=[]
    for poly in polygons(g):
        rings=[]
        for ring in poly:
            reduced=simplify(ring)
            if len(reduced)<4:reduced=ring
            rings.append([[round(x,5),round(y,5)] for x,y,*_ in reduced])
        out.append(rings)
    return {'type':'MultiPolygon','coordinates':out}
def multipolygon(geom):
    """GeoJSON MultiPolygon coordinates for a Shapely polygon or multipolygon."""
    def ring(r): return [[x, y] for x, y, *_ in r.coords]
    return {'type': 'MultiPolygon', 'coordinates': [[ring(part.exterior), *map(ring, part.interiors)]
                                                    for part in getattr(geom, 'geoms', [geom]) if part.geom_type == 'Polygon']}
def subpolys(fs,box):
    x1,y1,x2,y2=box; result=[]
    for f in fs:
        for poly in polygons(f):
            ring=poly[0];x=sum(p[0] for p in ring)/len(ring);y=sum(p[1] for p in ring)/len(ring)
            if x1<x<x2 and y1<y<y2: result.append({'geometry':{'type':'Polygon','coordinates':poly}})
    return result

def celtic_sea(land):
    """Clip the published limits to the same Natural Earth land as the atlas."""
    # Inland waypoints connect the coastal endpoints. Subtracting the land
    # exposes the real shore in between and leaves holes for offshore islands.
    limits = Polygon([
        (-11.5, 51), (-9.821, 51.45),  # Mizen Head
        (-9, 52.3), (-7.5, 52.6), (-6.363, 52.173),  # Carnsore Point
        (-5.309, 51.908), (-4.8, 51.82), (-4.925, 51.597),  # St David's and St Govan's
        (-4.525, 51.021), (-4.3, 50.72), (-5.2, 50.19), (-5.715, 50.068),  # Hartland to Land's End
        (-4.570, 48.641), (-4.25, 48.4), (-4.373, 47.798),  # Île Vierge to Penmarc'h
        (-5 - 32/60, 46.5), (-11.5, 49),
    ])
    shores = [Polygon(poly[0]) for name in ('Ireland', 'Wales', 'England', 'France')
              for unit in match(land, name) for poly in polygons(unit)]
    water = limits.difference(unary_union([shore for shore in shores if shore.intersects(limits)]))
    parts = water.geoms if water.geom_type == 'MultiPolygon' else [water]
    sea, = [part for part in parts if part.contains(Point(-7.5, 50))]
    rings = [list(ring.coords) for ring in [sea.exterior, *sea.interiors]]
    return {'geometry': {'type': 'Polygon', 'coordinates': rings},
            'properties': {'label_x': -7.5, 'label_y': 50}}

def land_shape(units):
    return unary_union([shapely.make_valid(Polygon(poly[0])) for unit in units for poly in polygons(unit)])

def denmark_strait(land):
    """The water between Greenland and Iceland's Westfjords.

    IHO S-23 (1953) ends the Greenland Sea, and begins the North Atlantic, on a
    line from Straumnes to Cape Nansen, and names no southern limit for the
    strait. The study limit in the south runs parallel to that line from
    Bjargtangar, Iceland's westernmost point, where the Icelandic coast turns
    away from Greenland.
    """
    greenland, iceland = land_shape(match(land, 'Greenland')), land_shape(match(land, 'Iceland'))
    def shore(island, lon, lat): return nearest_points(island.boundary, Point(lon, lat))[0].coords[0]
    straumnes, nansen = shore(iceland, -23.141, 66.431), shore(greenland, -29.5, 68.25)
    bjargtangar = shore(iceland, -24.530, 65.503)
    ray = LineString([bjargtangar, (bjargtangar[0] + 3 * (nansen[0] - straumnes[0]),
                                    bjargtangar[1] + 3 * (nansen[1] - straumnes[1]))])
    crossings = ray.intersection(greenland.boundary)
    opposite = min(getattr(crossings, 'geoms', [crossings]), key=Point(bjargtangar).distance).coords[0]
    # Inland waypoints connect the coastal endpoints, as for the Celtic Sea.
    greenland_inland, iceland_inland = [(-31, 68.6), (-33.4, 68.3)], [(-23.4, 65.68), (-23, 65.85), (-23.25, 66.15)]
    for island, points in ((greenland, greenland_inland), (iceland, iceland_inland)):
        if not all(island.contains(Point(p)) for p in points): raise ValueError('Denmark Strait waypoint is not on land')
    limits = Polygon([straumnes, nansen, *greenland_inland, opposite, bjargtangar, *iceland_inland])
    water = limits.difference(greenland.union(iceland))
    parts = water.geoms if water.geom_type == 'MultiPolygon' else [water]
    strait, = [part for part in parts if part.contains(Point(-27, 67))]
    rings = [list(ring.coords) for ring in [strait.exterior, *strait.interiors]]
    return {'geometry': {'type': 'Polygon', 'coordinates': rings},
            'properties': {'label_x': -27, 'label_y': 67}}

# Natural Earth map units in each Pacific region. Western New Guinea, the Aru
# Islands, the Torres Strait Islands, Hawaii, and Easter Island come from their
# parent countries in pacific_regions.
PACIFIC_UNITS = {
    'Melanesia': {'Papua New Guinea', 'Bougainville', 'Solomon Is.', 'Vanuatu', 'New Caledonia', 'Fiji'},
    'Micronesia': {'Palau', 'Micronesia', 'Guam', 'N. Mariana Is.', 'Marshall Is.', 'Nauru', 'Wake Atoll'},
    'Polynesia': {'American Samoa', 'Cook Is.', 'Fr. Polynesia', 'Niue', 'Pitcairn Is.', 'Samoa', 'Tokelau', 'Tonga',
                  'Tuvalu', 'Wallis and Futuna Is.', 'New Zealand', 'Baker I.', 'Howland I.', 'Jarvis I.',
                  'Kingman Reef', 'Palmyra Atoll', 'Johnston Atoll', 'Midway Is.'},
    'Australia': {'Australia', 'Coral Sea Is.', 'Ashmore and Cartier Is.', 'Norfolk Island'},
}

def pacific_regions(land):
    """Melanesia, Micronesia, Polynesia, and Oceania, drawn around their islands.

    Every point of sea belongs to the region of the nearest island, so two regions
    meet halfway between their islands and no region covers another's land. A
    region covers its share of the sea inside the convex hull of its islands,
    widened by MARGIN degrees. Oceania covers the four groups together; its hull
    leaves out Macquarie Island, which adds only its own margin. Longitudes run
    from 0 to 360 while the regions are built, and each region is then cut at 180°.
    """
    MARGIN = 1.5
    admin1 = read('admin-1')
    western_new_guinea = land_shape([f for f in admin1 if props(f).get('admin') == 'Indonesia'
                                     and props(f).get('name') in ('Papua', 'Papua Barat')]).buffer(0.02)
    shapely.prepare(western_new_guinea)
    aru, torres_strait, hawaii = box(133.8, -7.3, 135.2, -5.2), box(141, -10.75, 144.5, -9), box(-179, 18, -154, 29.5)
    def region(unit, piece):
        name = props(unit).get('name')
        if name == 'Australia' and torres_strait.contains(piece): return 'Melanesia'
        for group, names in PACIFIC_UNITS.items():
            if name in names: return group
        if name == 'Indonesia' and (western_new_guinea.intersects(piece) or aru.contains(piece)): return 'Melanesia'
        if name == 'Kiribati': return 'Micronesia' if piece.bounds[0] > 0 else 'Polynesia'  # Gilberts and Banaba
        if name == 'United States of America' and hawaii.contains(piece): return 'Polynesia'
        if name == 'Chile' and piece.bounds[2] < -100: return 'Polynesia'  # Easter Island and Sala y Gómez
        return None
    window = box(95, -62, 300, 45)
    islands = []
    for unit in land:
        for poly in polygons(unit):
            xs = [p[0] for p in poly[0]]
            if max(xs) - min(xs) > 180: continue  # Antarctica, far south of every region
            piece = shapely.make_valid(Polygon(poly[0]))
            shifted = translate(piece, 360) if max(xs) <= 0 else piece
            if shifted.intersects(window): islands.append((shifted.intersection(window), region(unit, piece)))
    # Each coastal sample point claims the sea nearest to it.
    points, owners, seen = [], [], set()
    for shape, group in islands:
        for part in getattr(shape, 'geoms', [shape]):
            if part.geom_type != 'Polygon': continue
            x1, y1, x2, y2 = part.bounds
            coords = (shapely.segmentize(part.exterior.simplify(0.05), 0.25).coords[:-1]
                      if max(x2 - x1, y2 - y1) > 0.2 else [part.centroid.coords[0]])
            for x, y in coords:
                key = (round(x, 6), round(y, 6))
                if key not in seen: seen.add(key); points.append(key); owners.append(group)
    cells = shapely.voronoi_polygons(MultiPoint(points), extend_to=window.buffer(10), ordered=True).geoms
    zones = {group: shapely.coverage_union_all([cell for cell, owner in zip(cells, owners) if owner == group])
             for group in PACIFIC_UNITS}
    def land_of(groups, keep=lambda shape, group: True):
        return unary_union([shape for shape, group in islands if group in groups and keep(shape, group)])
    def outline(groups, hull_land):
        return hull_land.convex_hull.buffer(MARGIN).intersection(unary_union([zones[g] for g in groups]))
    shapes = {group: outline([group], land_of([group])) for group in ('Melanesia', 'Micronesia', 'Polynesia')}
    def macquarie(shape, group): return group == 'Australia' and shape.bounds[3] < -50
    shapes['Oceania'] = outline(list(PACIFIC_UNITS), land_of(PACIFIC_UNITS, lambda *piece: not macquarie(*piece))).union(
        land_of(['Australia'], macquarie).buffer(MARGIN).intersection(zones['Australia']))
    def geojson(shape):
        shape = shape.simplify(0.02)
        west = shape.intersection(box(0, -90, 180, 90))
        east = translate(shape.intersection(box(180, -90, 360, 90)), -360)
        parts = [part for half in (west, east) for part in getattr(half, 'geoms', [half])
                 if part.geom_type == 'Polygon' and not part.is_empty]
        def ring(r): return [[round(x, 5), round(y, 5)] for x, y in r.coords]
        return {'type': 'MultiPolygon', 'coordinates': [[ring(p.exterior), *map(ring, p.interiors)] for p in parts]}
    return {name: geojson(shape) for name, shape in shapes.items()}

land=read('map-units');marine=read('marine');lakes=read('lakes');regions=read('regions');disputed=read('disputed')
notes=json.loads((ROOT/'data/notes.json').read_text())
pacific=pacific_regions(land)
answer_aliases=json.loads((ROOT/'data/answer-aliases.json').read_text())
aliases={'Sahrawi Arab Democratic Republic':'Western Sahara','Gulf of California':'Golfo de California','Saint Martin':'Saint-Martin','Czech Republic':'Czechia','Balkan Peninsula':'Balkans'}
grouped={'United Kingdom':['England','Scotland','Wales','Northern Ireland'],'Belgium':['Flemish Region','Walloon Region','Brussels'],'Palestine':['Gaza','West Bank'],'Antigua and Barbuda':['Antigua','Barbuda'],'Akrotiri and Dhekelia':['Akrotiri','Dhekelia'],'Pacific Ocean':['North Pacific Ocean','South Pacific Ocean'],'Atlantic Ocean':['North Atlantic Ocean','South Atlantic Ocean'],'Aral Sea':['North Aral Sea','South Aral Sea']}
boxes={'Canary Islands':('Spain',[-19,27,-13,30]),'Hawaii':('United States of America',[-161,18,-154,23]),'Alaska':('United States of America',[-180,50,-129,73]),'Kaliningrad Oblast':('Russia',[19,54,23,56]),'Jeju':('South Korea',[126,33,127,34])}
region_names={'European Union','Scandinavia','Balkan Peninsula','Polynesia','Melanesia','Micronesia','Europe','Asia','Africa','North America','South America','Oceania','Antarctica'}
# Broad cultural regions have no single agreed boundary. These are explicit,
# approximate study extents and are self-graded, never precise auto-grading.
approx={'Polynesia':[-150,-10,3500],'Melanesia':[161,-10,2400],'Micronesia':[152,10,2400],'Scandinavia':[16,64,900], 'Bering Strait':[-168.9,65.9,100]}
deck=[]
for n in notes:
    name=n['name'];water='UG::Oceans+Seas' in n['tags'];kind='water' if water else 'region' if name in region_names else 'country' if 'UG::Sovereign_State' in n['tags'] else 'territory'
    fs=[];source='Natural Earth 1:10m';g=None;approximate=False
    if name in pacific:
        # The Natural Earth region supplies the label point.
        fs=match(regions,name) if name!='Oceania' else [f for part in ['Australia','Melanesia','Micronesia','Polynesia'] for f in match(regions,part)]
        g=pacific[name]
        source=('Study outline around the islands of Australia, Melanesia, Micronesia, and Polynesia, including the sea between them (Natural Earth 1:10m)'
                if name=='Oceania' else 'Study outline around the region\'s islands, meeting neighbouring regions halfway between islands (Natural Earth 1:10m)')
    elif name=='Denmark Strait':
        fs=[denmark_strait(land)]
        source='IHO northern limit (Straumnes to Cape Nansen); study southern limit parallel to it from Bjargtangar; Natural Earth 1:10m coastlines'
    elif name=='Celtic Sea':
        fs=[celtic_sea(land)]
        source='IHO sea limits (NOAA NCEI); Natural Earth 1:10m coastlines'
    elif name in grouped:
        pool=marine+lakes if water else land
        fs=[f for part in grouped[name] for f in match(pool,part)]
    elif name in boxes:
        parent,box=boxes[name];fs=subpolys(match(land,parent),box)
    elif name in ['Abkhazia','South Ossetia','Transnistria']:
        fs=match(disputed,name,('brk_name','name_en'))
    elif name=='Scandinavia':
        # Denmark, Norway, and Sweden, as Wikipedia's article defines the region. The
        # Natural Earth feature of that name is the Scandinavian Peninsula, which
        # leaves out Denmark and includes part of Finland.
        fs=[{'geometry':multipolygon(unary_union([shapely.make_valid(Polygon(poly[0], poly[1:]))
              for part in ['Denmark','Norway','Sweden'] for f in match(land,part) for poly in polygons(f)]).simplify(0.02))}]
        source='Denmark, Norway, and Sweden (Natural Earth 1:10m map units)'
    elif name=='European Union':
        member_names=[x['name'] for x in notes if 'UG::European_Union' in x['tags']]
        fs=[f for member in member_names for f in (match(land,member,('admin',)) or match(land,member))]
    elif name in ['Bosnia and Herzegovina','Iraq','Serbia','Tanzania','Somalia','Georgia']:
        fs=match(land,'Republic of Serbia' if name=='Serbia' else name,('admin',))
    else:
        pool=marine+lakes if water else regions if kind=='region' else land
        fs=match(pool,name) or match(pool,aliases.get(name,name))
        if not fs and not water:fs=match(regions,name)
    if not fs and name not in approx:fs=match(land,name) or match(regions,name)
    if fs and not g:g=compact(joined(fs) if kind=='water' else geometry(fs))
    if not fs and name in approx:
        lon,lat,radius=approx[name];approximate=True;g={'type':'Point','coordinates':[lon,lat]};source='Approximate study location (self-graded)'
    if not g:raise ValueError('Unmapped: '+name)
    if g['type']=='Point': center=g['coordinates'];size=0
    else:
        ring=max(g['coordinates'],key=lambda p:area(p[0]))[0]
        center=[(min(p[0] for p in ring)+max(p[0] for p in ring))/2,(min(p[1] for p in ring)+max(p[1] for p in ring))/2]
        size=sum(area(poly[0]) for poly in g['coordinates'])
        label=props(fs[0])
        if label.get('label_x') is not None and len(fs)==1:center=[label['label_x'],label['label_y']]
    alias=[aliases[name]] if name in aliases else []
    alias+= {'United States of America':['United States','USA','US'],'United Kingdom':['UK','Britain'],'Turkey':['Türkiye'],'Czech Republic':['Czechia'],'Ivory Coast':["Côte d’Ivoire","Cote d'Ivoire"],'Cape Verde':['Cabo Verde'],'East Timor':['Timor-Leste'],'Federated States of Micronesia':['Micronesia'],'Sahrawi Arab Democratic Republic':['Western Sahara'],'The Bahamas':['Bahamas'],'The Gambia':['Gambia'],'Russia':['Russian Federation']}.get(name,[])
    alias+=answer_aliases.get(n['id'],[])
    if name in ('Aral Sea', 'Dead Sea', 'Caspian Sea', 'Sea of Galilee'):
        kind = 'lake'
    deck.append({**n,'kind':kind,'geometry':g,'center':center,'approximate':approximate,'source':source,'small':not water and size<.2,'aliases':alias,'region':next((t[4:].replace('_',' ') for t in n['tags'] if t in ['UG::Europe','UG::Asia','UG::Africa','UG::North_America','UG::South_America','UG::Oceania']), 'World')})
# Conventional study outline. NOAA notes that the region has no official boundary.
deck.append({
    'id':'bermuda-triangle', 'name':'Bermuda Triangle', 'kind':'water', 'region':'North America',
    'geometry':{'type':'Polygon','coordinates':[[[-80.19,25.76],[-66.11,18.47],[-64.75,32.30],[-80.19,25.76]]]},
    'center':[-70.35,25.51], 'aliases':["Devil's Triangle"], 'tags':[],
    'info':'The study outline joins Miami, San Juan and Bermuda. The region has no official boundary.',
    'source':'Conventional study extent; NOAA National Ocean Service', 'small':False, 'approximate':False,
})
# Join the two mainland coastlines before simplification so the country border
# never becomes part of the island outline. Offshore islands have separate rings.
edges = set()
for country in ['Haiti', 'Dominican Republic']:
    unit, = match(land, country)
    mainland = max(polygons(unit), key=lambda poly: area(poly[0]))[0]
    edges.update((tuple(a), tuple(b)) for a, b in zip(mainland, mainland[1:]) if a != b)
coast = {a:b for a,b in edges if (b,a) not in edges}
ring = [min(coast)]
while ring[-1] in coast:
    ring.append(coast.pop(ring[-1]))
if coast or ring[0] != ring[-1]:
    raise ValueError('Could not assemble the Hispaniola coastline')
deck.append({
    'id':'hispaniola', 'name':'Hispaniola', 'kind':'territory', 'region':'North America',
    'geometry':compact({'type':'Polygon','coordinates':[ring]}), 'center':[-71.2,18.9],
    'aliases':['La Española','Island of Hispaniola'], 'tags':['Caribbean'],
    'info':'Haiti occupies the western part of the island and the Dominican Republic the eastern part.',
    'source':'Natural Earth 1:10m', 'small':False, 'approximate':False,
})
def add_continent_islands(deck):
    """Give each continent the islands and mainland of its countries and territories.

    Natural Earth's continent outlines leave out Central America and most islands,
    such as Great Britain, Madagascar, Sumatra, and Cuba, and their coarse
    coastlines cut off land such as the Yucatán Peninsula. Each piece of land that
    lies outside every continent outline joins the continent its place belongs to.
    Smaller places claim land first, so an overseas territory follows its own
    continent rather than its parent country's. A country with most of its land
    inside one continent outline gives its outside pieces to that continent, so
    Azerbaijan's Caspian islands join Asia. Russia's islands west of 70°E, such
    as Novaya Zemlya and Franz Josef Land, join Europe, and those east of it,
    such as Sakhalin and the New Siberian Islands, join Asia.
    """
    names = ['Europe', 'Asia', 'Africa', 'North America', 'South America']
    entry = {p['name']: p for p in deck if p['kind'] == 'region'}
    def shape_of(g): return shapely.make_valid(shape(g))
    outline = {n: shape_of(entry[n]['geometry']) for n in names}
    base = unary_union([outline[n] for n in names] + [shape_of(entry[n]['geometry']) for n in ('Oceania', 'Antarctica')])
    shapely.prepare(base)
    units = sorted((p for p in deck if p['kind'] in ('country', 'territory') and p['region'] in names
                    and p['geometry']['type'] != 'Point'), key=lambda p: shape_of(p['geometry']).area)
    added = {n: [] for n in names}
    claimed = []
    for p in units:
        land = shape_of(p['geometry'])
        shares = {n: outline[n].intersection(land).area for n in names}
        main = max(shares, key=shares.get)
        home = main if shares[main] > .5 * land.area else p['region']
        for poly in polygons(p['geometry']):
            piece = shapely.make_valid(Polygon(poly[0], poly[1:]))
            if piece.is_empty: continue
            outside = piece.difference(base)
            for c in claimed:
                if c.intersects(outside): outside = outside.difference(c)
            island = outside.area > .5 * piece.area
            # A mostly covered piece adds the land a coarse continent coastline cuts
            # off, such as the Yucatán Peninsula, but not thin slivers along its coast.
            for part in getattr(outside, 'geoms', [outside]):
                if part.geom_type != 'Polygon' or part.is_empty or (not island and part.buffer(-.05).is_empty): continue
                target = ('Europe' if part.centroid.x < 70 else 'Asia') if p['name'] == 'Russia' else home
                added[target].append(part)
                claimed.append(part)
    for n in names:
        # Closing by 0.015° removes slivers where separately simplified neighbours meet.
        # Simplifying by 0.02°, as for the Pacific regions, keeps the outline small.
        joined = unary_union([outline[n], *added[n]]).buffer(.015, join_style='mitre').buffer(-.015, join_style='mitre')
        joined = joined.simplify(0.02)
        entry[n]['geometry'] = compact(multipolygon(joined))
        entry[n]['source'] = 'Natural Earth 1:10m continent outline, with the islands and mainland of its countries and territories'
add_continent_islands(deck)
base={'type':'FeatureCollection','features':[{'type':'Feature','properties':{'name':props(f).get('name_long') or props(f).get('name')},'geometry':compact(f['geometry'])} for f in land]}
base['boundaries'] = boundaries(land, simplify)
# Keep studied shorelines visible at every scale, at their actual map size.
lake_bands = {}
for lake in lakes:
    attrs = props(lake)
    if attrs['featurecla'] not in ('Lake', 'Alkaline Lake'):
        continue
    studied = attrs['name'] in ('North Aral Sea', 'South Aral Sea', 'Dead Sea', 'Sea of Galilee')
    zoom = 0 if studied else attrs['min_zoom']
    lake_bands.setdefault(zoom, []).extend(compact(lake['geometry'])['coordinates'])
# The lakes the maps draw from zoom 3, where a country's states fill the map, such as the
# Great Lakes. The state and province outlines end at their shores.
state_lakes = unary_union([shapely.make_valid(shape({'type': 'MultiPolygon', 'coordinates': polygons}))
                           for zoom, polygons in lake_bands.items() if zoom <= 3])
base['subdivisionBorders'], packs = prepare_subdivisions(read('admin-1'), state_lakes)
# Natural Earth keeps these breakaway regions inside the map unit of the country that claims
# them, so the base map draws no line around them. The maps draw their edges inside that
# country as internal borders.
breakaway_parents = {'Abkhazia':'Georgia', 'South Ossetia':'Georgia', 'Transnistria':'Moldova'}
def breakaway_borders():
    lines = []
    for name, parent in breakaway_parents.items():
        region = shapely.make_valid(shape(next(p for p in deck if p['name'] == name)['geometry']))
        country = unary_union([shapely.make_valid(shape(compact(f['geometry']))) for f in match(land, parent, ('admin',))])
        # The country's own border and coast are drawn already: keep only the edge inside it.
        inside = region.boundary.intersection(country).difference(country.boundary.buffer(.01))
        if inside.geom_type == 'MultiLineString': inside = shapely.line_merge(inside)
        # Pieces shorter than about 2 km are places where the region's outline strays from the border.
        for line in getattr(inside, 'geoms', [inside]):
            if line.geom_type == 'LineString' and line.length >= .02:
                lines.append([[round(x, 5), round(y, 5)] for x, y in line.coords])
    return lines
base['breakawayBorders'] = breakaway_borders()
for filename, places in packs.items():
    (ROOT/'server'/f'{filename}.json').write_text(json.dumps(places,separators=(',',':')))
base['lakes'] = [
    {'minZoom': zoom, 'geometry': {'type': 'MultiPolygon', 'coordinates': polygons}}
    for zoom, polygons in sorted(lake_bands.items())
]
(ROOT/'public/data/world.json').write_text(json.dumps(base,separators=(',',':')))
(ROOT/'data/places.json').write_text(json.dumps(deck,ensure_ascii=False,separators=(',',':')))
lake_cards = prepare_lake_cards(lakes, regions, compact, deck)
(ROOT/'server/lake-places.json').write_text(json.dumps(lake_cards,ensure_ascii=False,separators=(',',':')))
print('Prepared',len(lake_cards),'named lake places')
print('Prepared',len(deck),'places;',sum(x['approximate'] for x in deck),'approximate locations')
print('Approximate:',[x['name'] for x in deck if x['approximate']])
