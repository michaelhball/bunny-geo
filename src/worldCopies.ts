import L from "leaflet";

// The map can show the world three times side by side, so a view across the date line has land on both sides.
export const worldOffsets = [-360, 0, 360];
// Places a GeoJSON [longitude, latitude] pair in the copy of the world shifted east by offset degrees.
export const shiftCoordinates = (offset: number) => (c: number[]) =>
  L.latLng(c[1], c[0] + offset);
// A line's [longitude, latitude] points with each longitude moved by whole turns to lie within 180°
// of the point before it, so the map joins two points the short way round, also across 180°.
export const continuous = (line: number[][]) => {
  const out: number[][] = [];
  for (const [x, y] of line) {
    const previous = out.length ? out[out.length - 1][0] : x;
    out.push([x + 360 * Math.round((previous - x) / 360), y]);
  }
  return out;
};
