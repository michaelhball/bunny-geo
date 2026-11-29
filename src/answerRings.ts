// EPSG:4326 uses the same number of pixels per degree on both axes.
export function answerParts(lines: number[][][]) {
  return lines.map(line => {
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [lon, lat] of line) {
      west = Math.min(west, lon); east = Math.max(east, lon);
      south = Math.min(south, lat); north = Math.max(north, lat);
    }
    return {lon:(west + east) / 2, lat:(south + north) / 2, span:Math.max(east-west, north-south)};
  }).sort((a,b) => b.span - a.span);
}

export function answerRings(parts: ReturnType<typeof answerParts>, pixelsPerDegree: number, small: boolean) {
  const diameter = 14;
  if (!parts.length || (!small && parts[0].span * pixelsPerDegree >= diameter)) return [];
  const visible: typeof parts = [];
  for (const part of parts) {
    if (part.span * pixelsPerDegree >= diameter) continue;
    const overlaps = visible.some(other => {
      const dx = Math.abs(part.lon - other.lon);
      return Math.hypot(Math.min(dx, 360 - dx), part.lat - other.lat) * pixelsPerDegree < diameter;
    });
    if (!overlaps) visible.push(part);
  }
  return visible;
}
