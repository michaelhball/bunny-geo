// A place that crosses the 180° meridian is stored as pieces cut along a meridian next to 180°.
// Natural Earth places some cuts slightly short of it, such as 179.99989° or -179.9751°. The maps
// fill each piece and leave the cut edges out of the outline.

type Ring = number[][];
type Polygon = Ring[];

// Finds the cut edges of a ring. Edge i joins point i - 1 to point i. A cut edge runs along one
// longitude within 0.1° of 180°, and that longitude is the ring's farthest on its side.
export function cutEdges(ring: Ring) {
  const lons = ring.map(point => point[0]);
  const east = Math.max(...lons), west = Math.min(...lons);
  const edges = new Set<number>();
  for (let i = 1; i < ring.length; i++) {
    const lon = ring[i][0];
    if (lon === ring[i - 1][0] && 180 - Math.abs(lon) < 0.1 && lon === (lon > 0 ? east : west)) edges.add(i);
  }
  return edges;
}

// Tells whether a place has cut pieces on both sides of 180°. A place cut on one side only, such
// as Asia, keeps the edge, because the edge is the place's border.
export function crossesDateLine(polygons: Polygon[]) {
  return [-1, 1].every(side => polygons.some(polygon =>
    [...cutEdges(polygon[0])].some(i => Math.sign(polygon[0][i][0]) === side)));
}

// Splits the rings of a polygon into lines that leave the cut edges out.
export function outlineWithoutCuts(polygon: Polygon) {
  const lines: Ring[] = [];
  for (const ring of polygon) {
    const cuts = cutEdges(ring);
    let line: Ring = [];
    for (let i = 0; i < ring.length; i++) {
      if (cuts.has(i)) {
        if (line.length > 1) lines.push(line);
        line = [];
      }
      line.push(ring[i]);
    }
    if (line.length > 1) lines.push(line);
  }
  return lines;
}
