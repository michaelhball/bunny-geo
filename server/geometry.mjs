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
    if (!Array.isArray(g.coordinates) || !g.coordinates.length || !g.coordinates.every(line => Array.isArray(line) && line.length >= 2 && line.every(pos))) throw Error("Invalid line.");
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
// Degrees east from longitude a to longitude b, the short way round: between -180 and 180.
export const eastOf = (a, b) => (b - a + 540) % 360 - 180;

// Kilometres from a point to the nearest point on a ring's edges. Edges are measured on a
// flat map centred on the point, which is accurate for the few kilometres that matter here.
// Each edge runs the short way round from its first end, also across 180°.
export function distanceToRing(point, ring) {
  const km = 6371 * Math.PI / 180, across = Math.cos(point[1] * Math.PI / 180);
  let nearest = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const a = ring[i - 1], b = ring[i], east = eastOf(point[0], a[0]);
    const ax = east * across * km, ay = (a[1] - point[1]) * km;
    const bx = (east + eastOf(a[0], b[0])) * across * km, by = (b[1] - point[1]) * km;
    const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
    const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
    nearest = Math.min(nearest, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return nearest;
}


// How far a traced line may stray from a river and still count: 12% of the diagonal of the
// river's bounding box, in steps of 5 km, and at least 10 km.
export function traceToleranceKm(geometry) {
  const points = geometry.coordinates.flat();
  const lons = points.map(q => q[0]), lats = points.map(q => q[1]);
  const extent = distance([Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]);
  return Math.max(10, Math.round(extent * 0.12 / 5) * 5);
}

// Distance in degrees from point p to the segment from a to b, on a flat longitude and latitude grid.
function segmentDistance([x, y], [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / length)) : 0;
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

// A closed ring reduced to the points that move its outline by more than tolerance degrees
// (Douglas and Peucker's method), with coordinates rounded to 0.001°. Returns null when fewer
// than four points remain.
function simplifiedRing(ring, tolerance) {
  const keep = new Uint8Array(ring.length), last = ring.length - 1;
  // The first and last points coincide, so the ring splits at the point farthest from them.
  let far = 1;
  for (let i = 2; i < last; i++)
    if (Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]) > Math.hypot(ring[far][0] - ring[0][0], ring[far][1] - ring[0][1])) far = i;
  keep[0] = keep[far] = keep[last] = 1;
  const spans = [[0, far], [far, last]];
  while (spans.length) {
    const [a, b] = spans.pop();
    let index = -1, largest = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = segmentDistance(ring[i], ring[a], ring[b]);
      if (d > largest) { largest = d; index = i; }
    }
    if (index >= 0) { keep[index] = 1; spans.push([a, index], [index, b]); }
  }
  const points = ring.filter((_, i) => keep[i]).map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
  return points.length >= 4 ? points : null;
}

// A Polygon or MultiPolygon with every ring simplified to tolerance degrees, as a MultiPolygon.
// Polygons and holes too small to keep four points drop out, except the polygon with the most
// points, which keeps its outer ring as it is. With within, a box of west, south, east and north,
// only the polygons that reach into the box stay, or the polygon with the most points if none does.
export function simplifiedGeometry(geometry, tolerance, within) {
  const all = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  const main = all.reduce((a, b) => b[0].length > a[0].length ? b : a);
  const reaches = polygon => {
    const xs = polygon[0].map(([x]) => x), ys = polygon[0].map(([, y]) => y);
    return Math.min(...xs) <= within[2] && Math.max(...xs) >= within[0] && Math.min(...ys) <= within[3] && Math.max(...ys) >= within[1];
  };
  const near = within ? all.filter(reaches) : all;
  const polygons = near.length ? near : [main];
  const coordinates = polygons.flatMap(polygon => {
    const outer = simplifiedRing(polygon[0], tolerance) ?? (polygon === main ? polygon[0] : null);
    return outer ? [[outer, ...polygon.slice(1).map(ring => simplifiedRing(ring, tolerance)).filter(Boolean)]] : [];
  });
  return {type:"MultiPolygon", coordinates};
}
