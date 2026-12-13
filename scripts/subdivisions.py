"""Build the study polygons and shared interior borders from one Natural Earth layer."""
from collections import defaultdict
import shapely
from shapely.geometry import Polygon
from shapely.ops import unary_union
from map_boundaries import boundaries

PACKS = {
    'USA': ('us-states', 'usState', 'North America', 'us-state-', 50),
    'CAN': ('canada-provinces', 'canadaProvince', 'North America', 'ca-province-', 13),
    'AUS': ('australia-states', 'australiaState', 'Oceania', 'au-state-', 8),
}


def polygon_parts(geometry):
    if geometry.geom_type == 'Polygon':
        return [geometry]
    return [part for member in getattr(geometry, 'geoms', []) for part in polygon_parts(member)]


def without_edge_lakes(polygons, lakes):
    """The polygons less the lakes that their outline crosses or touches, such as the Great Lakes,
    so that the shape ends at the shore the maps draw. Natural Earth's polygons run out to the
    borders in the middle of such lakes. A lake wholly inside the polygons stays part of them."""
    region = shapely.make_valid(unary_union([Polygon(polygon[0], polygon[1:]) for polygon in polygons]))
    if not region.intersects(lakes):
        return polygons
    parts = []
    for part in polygon_parts(shapely.make_valid(region.difference(lakes))):
        # A hole that the region covered is a lake inside it, which stays part of the region.
        holes = [ring for ring in part.interiors if not region.contains(Polygon(ring).representative_point())]
        parts.append(Polygon(part.exterior, holes))
    clipped = unary_union(parts)
    if clipped.equals(region):
        return polygons
    def ring(r): return [[round(x, 5), round(y, 5)] for x, y in r.coords]
    return [[ring(part.exterior), *map(ring, part.interiors)] for part in polygon_parts(clipped)]


def prepare_subdivisions(features, lakes):
    """lakes is the water that the study polygons leave out where their edges cross or touch it."""
    borders, packs = {}, {}
    for country, (filename, kind, region, prefix, count) in PACKS.items():
        units = [f for f in features if f['properties']['adm0_a3'] == country]
        group, = boundaries(units, lambda line: line, country_key='adm0_a3')
        borders[country] = group['inner']
        parts = defaultdict(list)
        places = {}
        for f in units:
            p = f['properties']
            if country == 'USA' and p['type_en'] != 'State':
                continue
            code = p['iso_3166_2'].split('-')[-1]
            # Natural Earth lists these offshore parts separately from their states.
            if country == 'AUS' and p['name'] == 'Macquarie Island':
                code = 'TAS'
            if country == 'AUS' and code not in ('NSW','QLD','SA','TAS','VIC','WA','ACT','NT'):
                continue
            g = f['geometry']
            polygons = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
            parts[code].extend([[[round(x,5),round(y,5)] for x,y in ring] for ring in polygon]
                               for polygon in polygons)
            if country == 'AUS' and p['name'] in ('Lord Howe Island','Macquarie Island'):
                continue
            name = p['name_en']
            place_id = name.lower() if country == 'USA' and code in ('AK','HI') else prefix + code.lower()
            places[code] = {'id':place_id, 'name':name, 'kind':kind, 'region':region,
                            'countryCode':p['iso_a2'], 'aliases':[], 'tags':[], 'info':'',
                            'source':'Natural Earth 1:10m', 'geometry':{'type':'MultiPolygon','coordinates':without_edge_lakes(parts[code], lakes)},
                            'center':[p['longitude'],p['latitude']], 'approximate':False, 'small':False}
        if len(places) != count or set(places) != set(parts) or not borders[country]:
            raise ValueError(f'Incomplete subdivision data for {country}')
        packs[filename] = sorted(places.values(), key=lambda s:s['name'])
    return borders, packs
