// A country outline as SVG paths, for outline cards. The engine sends it with every outline
// question, and the website and the phone apps draw it as it comes.
/** @typedef {number[][][]} Polygon */
/** @typedef {{type:"Polygon", coordinates:Polygon} | {type:"MultiPolygon", coordinates:Polygon[]}} OutlineGeometry */

/**
 * viewBox frames every part of the country. focusedViewBox, when it is not null, frames the
 * main land closer and leaves out tiny outlying islands.
 * @param {OutlineGeometry} geometry
 */
export function outlineShape(geometry) {
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  /** @type {number[]} */
  const longitudes = [];
  let south = Infinity, north = -Infinity;
  for (const [outer] of polygons) {
    for (const [lon, lat] of outer) {
      longitudes.push(lon);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
  }
  // Put the longitude seam in the largest empty gap, keeping date-line islands together.
  longitudes.sort((a, b) => a - b);
  let west = longitudes[0], largestGap = west + 360 - longitudes[longitudes.length - 1];
  for (let i = 1; i < longitudes.length; i++) {
    const gap = longitudes[i] - longitudes[i - 1];
    if (gap > largestGap) {
      west = longitudes[i];
      largestGap = gap;
    }
  }

  const longitudeScale = Math.cos((north + south) / 2 * Math.PI / 180);
  const width = (360 - largestGap) * longitudeScale;
  const height = north - south;
  // Normalize before rounding so even a microstate retains its coastline detail.
  const scale = 1000 / (Math.max(width, height) || 1);
  const unwrap = (/** @type {number} */ lon) => lon - west + (lon < west ? 360 : 0);
  // Tiny outlying islands can otherwise shrink a mainland to a speck. Keep every
  // path, but offer a closer initial framing when virtually all land fits in it.
  const parts = polygons.map(([outer]) => {
    let area = 0, left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
    for (let i = 1; i < outer.length; i++) {
      const [lon, lat] = outer[i], [prevLon, prevLat] = outer[i - 1];
      const x = unwrap(lon) * longitudeScale * scale;
      const y = (north - lat) * scale;
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
      area += unwrap(prevLon) * (lat - south) - unwrap(lon) * (prevLat - south);
    }
    return {area: Math.abs(area), left, right, top, bottom};
  });
  const largest = Math.max(...parts.map(part => part.area));
  const main = parts.filter(part => part.area >= largest * 0.01);
  const sumArea = (/** @type {typeof parts} */ group) => group.reduce((sum, part) => sum + part.area, 0);
  const left = Math.min(...main.map(part => part.left)), right = Math.max(...main.map(part => part.right));
  const top = Math.min(...main.map(part => part.top)), bottom = Math.max(...main.map(part => part.bottom));
  const mainWidth = right - left, mainHeight = bottom - top;
  const inside = parts.filter(part => part.left >= left && part.right <= right && part.top >= top && part.bottom <= bottom);
  const canFocus = sumArea(inside) >= sumArea(parts) * 0.98 &&
    (width * scale > mainWidth * 1.5 || height * scale > mainHeight * 1.5);
  const focusedViewBox = canFocus ? `${left - 12} ${top - 12} ${mainWidth + 24} ${mainHeight + 24}` : null;
  const paths = polygons.map(polygon => polygon.map(ring => ring.slice(0, -1).map(([lon, lat], i) => {
    const x = unwrap(lon) * longitudeScale * scale;
    const y = (north - lat) * scale;
    return (i === 0 ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2);
  }).join("") + "Z").join(""));
  return { viewBox: `-8 -8 ${width * scale + 16} ${height * scale + 16}`, focusedViewBox, paths };
}
