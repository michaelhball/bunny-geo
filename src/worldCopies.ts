import L from "leaflet";

// The map can show the world three times side by side, so a view across the date line has land on both sides.
export const worldOffsets = [-360, 0, 360];
// Places a GeoJSON [longitude, latitude] pair in the copy of the world shifted east by offset degrees.
export const shiftCoordinates = (offset: number) => (c: number[]) =>
  L.latLng(c[1], c[0] + offset);
