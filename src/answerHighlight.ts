import L from "leaflet";
import { answerParts, answerRings } from "./answerRings";
import type { CountryBoundary } from "./mapBoundaries";
import { shiftCoordinates, worldOffsets } from "./worldCopies";

type Answer = {
  geometry: any;
  name?: string;
  small?: boolean;
  revealed?: boolean;
  color: string;
  fillColor: string;
  relief: boolean;
  // Finds the whole country whose polygons these are, so its outline leaves out internal borders.
  boundaryOf?: ((polygons: number[][][][]) => CountryBoundary | undefined) | null;
};

// A shape that crosses the date line is stored as pieces cut along a meridian
// next to 180°. Natural Earth places some cuts slightly short of it, such as
// 179.99989° or -179.9751°. A cut edge keeps one longitude, the piece's extreme.
function seamEdges(ring: number[][]) {
  const lons = ring.map(point => point[0]);
  const east = Math.max(...lons), west = Math.min(...lons);
  const edges = new Set<number>();
  for (let i = 1; i < ring.length; i++) {
    const lon = ring[i][0];
    if (lon === ring[i - 1][0] && 180 - Math.abs(lon) < 0.1 && lon === (lon > 0 ? east : west)) edges.add(i);
  }
  return edges;
}

// Draws a highlighted place into group on map m: its shape, the same shape in the world copies
// to the east and west once the view reaches them, rings around parts too small to see and,
// once the answer is revealed, a name label. Returns a function that stops following the map's moves.
export function drawAnswer(m: L.Map, group: L.LayerGroup, {geometry, name, small, revealed, color, fillColor, relief, boundaryOf}: Answer) {
  const polygons: number[][][][] = geometry.type === "MultiPolygon"
    ? geometry.coordinates : [];
  const boundary = boundaryOf?.(polygons);
  const split = [-1, 1].every(side => polygons.some(poly =>
    [...seamEdges(poly[0])].some(i => Math.sign(poly[0][i][0]) === side)
  ));
  const drawCopy = (offset: number) => {
    const shift = shiftCoordinates(offset);
    const shape = L.geoJSON(geometry, {
      coordsToLatLng: shift,
      pane: "answers",
      interactive: false,
      style: {
        color, stroke: !split && !boundary, weight: 2, fillColor,
        fillOpacity: relief ? 0.13 : 0.72,
      },
      pointToLayer: (_f, latlng) => L.circleMarker(latlng, {
        pane: "answers", radius: 12, color, weight: 2, fillColor, fillOpacity: 0.7,
      }),
    }).addTo(group);
    if (boundary) {
      L.polyline(boundary.outer.map(line => line.map(shift)), {
        pane: "answers", interactive: false, color, weight: 2,
      }).addTo(group);
    } else if (split) {
      for (const polygon of polygons) for (const ring of polygon) {
        const lines: L.LatLng[][] = [[]];
        const seams = seamEdges(ring);
        for (let i = 0; i < ring.length; i++) {
          if (seams.has(i)) lines.push([]);
          lines[lines.length - 1].push(shift(ring[i]));
        }
        L.polyline(lines, { pane: "answers", interactive: false, color, weight: 2 }).addTo(group);
      }
    }
    return shape.getBounds();
  };
  const bounds = drawCopy(0);
  const pendingCopies = new Set([-360, 360]);
  const drawNearbyCopies = () => {
    if (!pendingCopies.size || !bounds.isValid()) return;
    const view = m.getBounds().pad(0.1);
    for (const offset of pendingCopies) {
      if (bounds.getEast() + offset < view.getWest() || bounds.getWest() + offset > view.getEast()) continue;
      drawCopy(offset);
      pendingCopies.delete(offset);
    }
  };
  drawNearbyCopies();
  m.on("move", drawNearbyCopies);
  // Keep tiny territories visible in the wider question view without
  // replacing their actual outline or forcing the map to zoom closer.
  if (geometry.type !== "Point") {
    const g = geometry;
    const lines = g.type === "MultiPolygon" ? polygons.map(polygon => polygon[0])
      : g.type === "Polygon" ? [g.coordinates[0]] : [g.coordinates.flat()];
    const parts = answerParts(lines);
    const rings = L.layerGroup().addTo(group);
    const labelText = document.createElement("strong");
    labelText.textContent = name ?? "";
    const label = L.tooltip({direction: "auto", offset: [9, 0], opacity: 1, className: "answer-label"})
      .setContent(labelText);
    let anchors: L.LatLng[] = [];
    const positionLabel = () => {
      if (!revealed || !name) return;
      const bounds = m.getBounds();
      const anchor = anchors.find(point => bounds.contains(point));
      if (anchor) label.setLatLng(anchor).addTo(group);
      else group.removeLayer(label);
    };
    const updateRings = () => {
      rings.clearLayers();
      anchors = [];
      const pixelsPerDegree = m.project([0,1]).x - m.project([0,0]).x;
      for (const target of answerRings(parts, pixelsPerDegree, !!small)) {
        for (const offset of worldOffsets) {
          const anchor = L.latLng(target.lat, target.lon + offset);
          anchors.push(anchor);
          L.circleMarker(anchor, {
            pane: "answers", radius: 7, color, weight: 2, fill: false, interactive: false,
          }).addTo(rings);
        }
      }
      positionLabel();
    };
    updateRings();
    m.on("zoomend", updateRings);
    m.on("moveend", positionLabel);
    return () => {
      m.off("move", drawNearbyCopies);
      m.off("zoomend", updateRings);
      m.off("moveend", positionLabel);
    };
  }
  return () => { m.off("move", drawNearbyCopies); };
}
