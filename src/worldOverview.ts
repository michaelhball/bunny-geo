// Display geometry for the world view. Keep the original data for close zooms.
type Line = number[][];
type Geometry = { type: string; coordinates: Line[][] };
type AtlasData = {
  features: { geometry: Geometry }[];
  boundaries: { members: number[] }[];
  subdivisionBorders: Record<string, Line[]>;
  // The edges of breakaway regions, such as Transnistria, inside the country that claims them.
  breakawayBorders: Line[];
  lakes: { minZoom: number; geometry: Geometry }[];
};

function simplify(line: Line, closed: boolean) {
  if (line.length < 5) return line;
  // Half a screen pixel at Leaflet zoom 3 on the EPSG:4326 map.
  const tolerance = 0.5 * 180 / (256 * 2 ** 3);
  const keep = new Uint8Array(line.length);
  keep[0] = keep[line.length - 1] = 1;
  const segments = [[0, line.length - 1]];
  while (segments.length) {
    const [first, last] = segments.pop()!;
    const [x, y] = line[first];
    const dx = line[last][0] - x, dy = line[last][1] - y, length = dx * dx + dy * dy;
    let farthest = -1, max = tolerance * tolerance;
    for (let i = first + 1; i < last; i++) {
      const px = line[i][0] - x, py = line[i][1] - y;
      const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
      const distance = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (distance > max) { max = distance; farthest = i; }
    }
    if (farthest !== -1) {
      keep[farthest] = 1;
      segments.push([first, farthest], [farthest, last]);
    }
  }
  const short = line.filter((_, i) => keep[i]);
  return closed && short.length < 4 ? line : short;
}

export function worldOverview(world: AtlasData) {
  const members = new Set(world.boundaries.flatMap(b => b.members));
  const polygon = (geometry: Geometry) => ({
    ...geometry, coordinates: geometry.coordinates.map(p => p.map(r => simplify(r, true))),
  });
  return {
    ...world,
    // These few countries are matched to study cards by exact constituent rings.
    features: world.features.map((f, i) => members.has(i) ? f : {...f, geometry: polygon(f.geometry)}),
    lakes: world.lakes.filter(b => b.minZoom <= 3).map(b => ({...b, geometry:polygon(b.geometry)})),
    subdivisionBorders: Object.fromEntries(Object.entries(world.subdivisionBorders)
      .map(([id, lines]) => [id, lines.map(line => simplify(line, false))])),
    breakawayBorders: world.breakawayBorders.map(line => simplify(line, false)),
  };
}
