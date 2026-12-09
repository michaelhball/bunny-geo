"""The countries a river or a mountain range lies in, which its countries card asks for."""
import shapely
from shapely.geometry import shape
import deserts

# A card asks for every listed country that holds at least REQUIRED_SHARE of the river's length
# or of the range's area. A listed country with a smaller share, such as Liechtenstein in the
# Alps, is not wrong, and neither is another country holding at least ACCEPTED_SHARE.
REQUIRED_SHARE = 0.01
ACCEPTED_SHARE = 0.001
# A river along a border counts for the countries on both banks: a country holds the stretches
# of the river within BANK_KM of its outline.
BANK_KM = 3


def outlines(places):
    """Each country's outline, by id. A countries card offers countries only, not territories
    such as England or Alaska."""
    return {i: shapely.make_valid(shape(p["geometry"])) for i, p in places.items()
            if p["kind"] == "country" and p["geometry"]["type"] in ("Polygon", "MultiPolygon")}


def shares(geometry, countries):
    """Each country's share of a line's length, or of an area's area."""
    forward, _ = deserts.equal_area((geometry.bounds[0] + geometry.bounds[2]) / 2)
    flat = forward(geometry)
    line = geometry.geom_type in ("LineString", "MultiLineString")
    total = flat.length if line else flat.area
    near = shapely.box(*geometry.bounds).buffer(1)
    out = {}
    for cid, country in countries.items():
        if not country.intersects(near):
            continue
        outline = forward(country)
        share = flat.intersection(outline.buffer(BANK_KM)).length / total if line else flat.intersection(outline).area / total
        if share > 0:
            out[cid] = share
    return out


def add_countries(place, listed, countries):
    """Sets a river's or range's countries and accepted countries from its listed countries."""
    for cid in listed:
        assert cid in countries, (place["name"], cid)
    held = shares(shapely.make_valid(shape(place["geometry"])), countries)
    required = sorted(cid for cid in listed if held.get(cid, 0) >= REQUIRED_SHARE)
    accepted = sorted({*listed, *(cid for cid, share in held.items() if share >= ACCEPTED_SHARE)} - set(required))
    unlisted = {cid: round(share, 3) for cid, share in held.items() if share >= REQUIRED_SHARE and cid not in listed}
    print(place["name"], required, accepted, "unlisted:" if unlisted else "", unlisted or "")
    if required:
        place["countries"] = required
    if required and accepted:
        place["acceptedCountries"] = accepted
