// Checks place outlines and measures distances on the globe, in kilometres.

const encode = JSON.stringify;

// Great-circle kilometres between two [longitude, latitude] points.
export const distance = (a, b) => {
  const r = Math.PI / 180;
  return (
    6371 *
    2 *
    Math.asin(
      Math.min(
        1,
        Math.sqrt(
          Math.sin(((a[1] - b[1]) * r) / 2) ** 2 +
            Math.cos(a[1] * r) *
              Math.cos(b[1] * r) *
              Math.sin(((a[0] - b[0]) * r) / 2) ** 2,
        ),
      ),
    )
  );
};
// Turf uses an inclusive bounding box to skip distant polygons before testing their rings.
export function withPinBounds(geometry) {
  if (geometry.bbox) return geometry;
  const bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      for (const [x,y] of ring) {
        bbox[0] = Math.min(bbox[0], x);
        bbox[1] = Math.min(bbox[1], y);
        bbox[2] = Math.max(bbox[2], x);
        bbox[3] = Math.max(bbox[3], y);
      }
    }
  }
  return {...geometry, bbox};
}
export function validateGeometry(g) {
  if (!g || !["Point", "Polygon", "MultiPolygon","MultiLineString"].includes(g.type))
    throw Error("Geometry must be GeoJSON Point, Polygon, or MultiPolygon.");
  const pos = (p) =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90;
  if (g.type === "MultiLineString") {
    if (!Array.isArray(g.coordinates) || !g.coordinates.length || !g.coordinates.every(line => Array.isArray(line) && line.length >= 2 && line.every(pos))) throw Error("Invalid river path.");
    return g;
  }
  const ring = (r) =>
    Array.isArray(r) &&
    r.length >= 4 &&
    r.every(pos) &&
    encode(r[0]) === encode(r.at(-1));
  const poly = (p) => Array.isArray(p) && p.length > 0 && p.every(ring);
  if (
    !(g.type === "Point"
      ? pos(g.coordinates)
      : g.type === "Polygon"
        ? poly(g.coordinates)
        : Array.isArray(g.coordinates) &&
          g.coordinates.length > 0 &&
          g.coordinates.every(poly))
  )
    throw Error("Invalid coordinates or unclosed polygon ring.");
  return g;
}
// Kilometres from a point to the nearest point on a ring's edges. Edges are measured on a
// flat map centred on the point, which is accurate for the few kilometres that matter here.
export function distanceToRing(point, ring) {
  const km = 6371 * Math.PI / 180, across = Math.cos(point[1] * Math.PI / 180);
  const flat = ([lon, lat]) => [((lon - point[0] + 540) % 360 - 180) * across * km, (lat - point[1]) * km];
  let nearest = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [ax, ay] = flat(ring[i - 1]), [bx, by] = flat(ring[i]);
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return nearest;
}

