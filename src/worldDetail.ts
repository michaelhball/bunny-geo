import L from "leaflet";

type Coordinates = L.LatLng[] | Coordinates[];
const levels = [3, 5, 7];
const cache = new WeakMap<object, Map<number, Coordinates[]>>();

function simplify(coordinates: Coordinates, tolerance: number): Coordinates {
  if (Array.isArray(coordinates[0])) {
    return (coordinates as Coordinates[]).map((ring) =>
      simplify(ring, tolerance),
    );
  }
  const ring = coordinates as L.LatLng[];
  const reduced = L.LineUtil.simplify(
    ring.map((p) => L.point(p.lng, p.lat)),
    tolerance,
  );
  // Keep small islands and holes even when they are smaller than a pixel.
  return reduced.length < 3 ? ring : reduced.map((p) => L.latLng(p.y, p.x));
}

export function worldDetail(map: L.Map, layer: L.Polygon, feature: object, offset: number) {
  let copies = cache.get(feature);
  if (!copies) cache.set(feature, copies = new Map());
  let cached = copies.get(offset);
  if (!cached) {
    cached = [];
    cached[levels.length] = layer.getLatLngs() as Coordinates;
    copies.set(offset, cached);
  }
  const variants = cached;
  let current = -1;
  const update = () => {
    const found = levels.findIndex(level => map.getZoom() <= level);
    const next = found < 0 ? levels.length : found;
    if (next === current) return;
    // Keep the full coastline and compute each display resolution only when visited.
    variants[next] ??= simplify(variants[levels.length], (0.75 * 180) / (256 * 2 ** levels[next]));
    layer.setLatLngs(variants[next] as L.LatLng[][][]);
    current = next;
  };
  update();
  return update;
}
