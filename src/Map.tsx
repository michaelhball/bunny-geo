import {
  lazy, Suspense, useEffect,
  useRef,
  useState,
} from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./map.css";
import { trackpadZoom } from "./trackpadZoom";
import { countryFrame } from "./countryFrame";
import { indexCountryBoundaries, type CountryBoundary } from "./mapBoundaries";
import { crossesDateLine, outlineWithoutCuts } from "./dateLine";
import { worldDetail } from "./worldDetail";
import { Plus, Minus, Maximize, LocateFixed } from "lucide-react";

import type { TerrainView } from "./Terrain";
import { atlasRequested, loadAtlas, overviewUrl, worldUrl } from "./atlasFiles";
import { drawAnswer } from "./answerHighlight";
import { continuous, shiftCoordinates, worldOffsets } from "./worldCopies";
import terrainTable from "../data/terrain.json";
const Terrain = lazy(() => import("./Terrain"));

type Props = {
  geometry?: any;
  trace?: number[][];
  point?: number[] | null;
  onSelect?: (point: number[]) => void;
  active?: boolean;
  explore?: boolean;
  small?: boolean;
  name?: string;
  kind?: string;
  studyBounds?: [number, number, number, number];
  resetKey?: string;
  revealed?: boolean;
  correct?: boolean | null;
  // A large desert's centre and the distance from it a pin may land, drawn with the answer.
  target?: { center: number[]; radiusKm: number };
  // A checked river line: the stretches of the line too far from the river and the stretches
  // of the river the line did not cover.
  traceResult?: { off: number[][][]; missed: number[][][]; crest?: number[][][] };
};
// The player's line is brown. After a check, a wide amber band marks the stretches of the line
// too far from the river and the stretches of the river the line missed.
const traceColors = { drawn: "#a45631", apart: "#e3a336", crest: "#2f4f5c" };
const highlightStyles = {
  correct: { color: "#307058", fillColor: "#76a489", legend: "legend-answer" },
  incorrect: {
    color: "#bc4141",
    fillColor: "#df7771",
    legend: "legend-revealed",
  },
  neutral: { color: "#98763c", fillColor: "#d7bf8d", legend: "legend-neutral" },
};
const worldView = L.latLngBounds([-60, -180], [84, 180]);
const worldPadding = L.point(16, 16);

export function Atlas(props: Props) {
  const element = useRef<HTMLDivElement>(null),
    map = useRef<L.Map | null>(null),
    countryBoundary = useRef<ReturnType<typeof indexCountryBoundaries> | null>(null),
    answer = useRef<L.LayerGroup | null>(null),
    pin = useRef<L.LayerGroup | null>(null),
    latest = useRef(props);
  const [error, setError] = useState(""),
    [ready, setReady] = useState(false);
  const [relief, setRelief] = useState(false);
  const [regionalZoom, setRegionalZoom] = useState(false);
  const [terrain, setTerrain] = useState<TerrainView | null>(null);
  useEffect(() => { setTerrain(null); }, [props.resetKey]);
  latest.current = props;
  const tone =
    !props.revealed || props.correct === true
      ? "correct"
      : props.correct === false
        ? "incorrect"
        : "neutral";
  const home = () =>
    map.current?.fitBounds(worldView, { padding: worldPadding, animate: false });
  const framePlace = (context = false) => {
    const m = map.current,
      g = latest.current.geometry;
    if (!m || !g) return;
    if (g.type === "Point") {
      m.setView([g.coordinates[1], g.coordinates[0]], context ? 3 : 4, {
        animate: false,
      });
      return;
    }
    if (g.type === "MultiLineString") {
      const bounds = L.latLngBounds(g.coordinates.flat().map(([x,y]:number[]) => [y,x]));
      m.fitBounds(context ? bounds.pad(0.5) : bounds, {padding:[45,45],maxZoom:7});
      return;
    }
    const polys = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
    // Pacific regions can span both edges of the map at the date line.
    if (latest.current.kind === "region") {
      const allBounds = L.latLngBounds([]);
      const pacific = L.latLngBounds([]);
      for (const polygon of polys) for (const [lon,lat] of polygon[0]) {
        allBounds.extend([lat,lon]);
        pacific.extend([lat,lon < 0 ? lon + 360 : lon]);
      }
      if (allBounds.isValid() && allBounds.getEast() - allBounds.getWest() > 180) {
        const fit = pacific.getEast() - pacific.getWest() < 180 ? pacific : allBounds;
        m.fitBounds(context ? fit.pad(0.75) : fit, {
          padding: context ? [80, 80] : [48, 48],
          maxZoom: context ? 4 : 7,
          animate: false,
        });
        return;
      }
    }
    const frame = countryFrame(polys.map((p: number[][][]) => p[0]));
    const bounds = L.latLngBounds([frame.south, frame.west], [frame.north, frame.east]);
    m.fitBounds(context ? bounds.pad(0.75) : bounds, {
      padding: [80, 80],
      maxZoom: context ? 4 : 7,
      animate: false,
    });
  };
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !relief) return;
    const options: L.TileLayerOptions = {
      pane: "relief", tileSize: 256, maxZoom: 12, keepBuffer: 3,
      updateWhenIdle: false, updateWhenZooming: false,
    };
    // One layer per tile set in data/terrain.json, drawn in the table's order. A layer shows from
    // its set's lowest zoom and scales its most detailed tiles up beyond its highest zoom. A
    // regional set loads tiles only inside its extent; the world set has no bounds, so it also
    // fills the copies of the world to the east and west.
    const layers = Object.entries(terrainTable.tiles).map(([name, set]) => {
      const [west, south, east, north] = set.extent;
      const regional = west > -180 || east < 180;
      return L.tileLayer(`/data/terrain/${name}/{z}/{x}/{y}.webp`, {
        ...options, minZoom: set.minZoom, minNativeZoom: set.minZoom, maxNativeZoom: set.maxZoom,
        ...(regional && {bounds: [[south, west], [north, east]] as L.LatLngBoundsLiteral}),
      }).addTo(m);
    });
    return () => { layers.forEach(layer => layer.remove()); };
  }, [ready, relief]);
  const focus = () => framePlace();
  // Moves the map as little as possible so the answer and the player's pin show in full.
  // The map zooms out only when they cannot fit at the current zoom, and never zooms in.
  const showAnswer = () => {
    const m = map.current, g = latest.current.geometry;
    if (!m || !g) return;
    const parts: number[][][] =
      g.type === "Point" ? [[g.coordinates]]
      : g.type === "Polygon" ? [g.coordinates[0]]
      : g.type === "MultiPolygon" ? g.coordinates.map((polygon: number[][][]) => polygon[0])
      : g.type === "LineString" ? [g.coordinates]
      : g.type === "MultiLineString" ? g.coordinates : [];
    if (latest.current.point) parts.push([latest.current.point]);
    if (latest.current.trace?.length) parts.push(continuous(latest.current.trace));
    const middle = m.getCenter().lng, box = L.latLngBounds([]);
    for (const part of parts) {
      // Use the copy of each part nearest the centre of the view.
      const lon = part.reduce((sum, [x]) => sum + x, 0) / part.length;
      const shift = 360 * Math.round((middle - lon) / 360);
      for (const [x, y] of part) box.extend([y, x + shift]);
    }
    if (!box.isValid()) return;
    const margin = L.point(28, 28), view = m.getPixelBounds();
    const inner = L.bounds(view.min!.add(margin), view.max!.subtract(margin));
    const min = m.project(box.getNorthWest()), max = m.project(box.getSouthEast());
    if (max.x - min.x > inner.getSize().x || max.y - min.y > inner.getSize().y) {
      m.fitBounds(box, { padding: margin, maxZoom: m.getZoom(), animate: false });
      return;
    }
    const dx = min.x < inner.min!.x ? min.x - inner.min!.x : max.x > inner.max!.x ? max.x - inner.max!.x : 0;
    const dy = min.y < inner.min!.y ? min.y - inner.min!.y : max.y > inner.max!.y ? max.y - inner.max!.y : 0;
    if (dx || dy) m.panBy([dx, dy], { animate: false });
  };
  useEffect(() => {
    if (!element.current) return;
    const m = L.map(element.current, {
      crs: L.CRS.EPSG4326,
      zoomControl: false,
      attributionControl: false,
      minZoom: 0.5,
      maxZoom: 12,
      zoomSnap: 0,
      zoomDelta: 0.5,
      zoomAnimation: false,
      preferCanvas: true,
      maxBounds: [
        [-90, -360],
        [90, 360],
      ],
      maxBoundsViscosity: 0.85,
      scrollWheelZoom: false,
      doubleClickZoom: false,
    });
    map.current = m;
    home();
    const removeTrackpadZoom = trackpadZoom(m);
    m.createPane("grid");
    m.getPane("grid")!.style.zIndex = "210";
    m.on("zoomend", () => setRegionalZoom(m.getZoom() >= 3));
    m.createPane("relief");
    m.getPane("relief")!.style.zIndex = "410";
    m.getPane("relief")!.style.pointerEvents = "none";
    m.createPane("lakes");
    m.getPane("lakes")!.style.zIndex = "415";
    m.getPane("lakes")!.style.pointerEvents = "none";
    m.createPane("answers");
    m.getPane("answers")!.style.zIndex = "420";
    const divisions = m.createPane("divisions");
    divisions.style.zIndex = "425";
    divisions.style.pointerEvents = "none";
    // Measure from the fitted world view so phones and wide screens open equally cleanly.
    const subdivisionThreshold = () =>
      m.getBoundsZoom(worldView, false, worldPadding.multiplyBy(2)) + 0.5;
    let subdivisionZoom = subdivisionThreshold();
    const updateDivisions = () => { divisions.hidden = m.getZoom() < subdivisionZoom; };
    m.on("zoom", updateDivisions);
    m.on("resize", () => {
      subdivisionZoom = subdivisionThreshold();
      updateDivisions();
    });
    updateDivisions();
    m.createPane("pins");
    m.getPane("pins")!.style.zIndex = "450";
    for (let lon = -540; lon <= 540; lon += 30)
      L.polyline(
        [
          [-90, lon],
          [90, lon],
        ],
        {
          pane: "grid",
          color: "#c5d8dc",
          weight: 0.7,
          opacity: 0.6,
          interactive: false,
        },
      ).addTo(m);
    for (let lat = -60; lat <= 60; lat += 30)
      L.polyline(
        [
          [lat, -540],
          [lat, 540],
        ],
        {
          pane: "grid",
          color: "#c5d8dc",
          weight: 0.7,
          opacity: 0.6,
          interactive: false,
        },
      ).addTo(m);
    answer.current = L.layerGroup().addTo(m);
    pin.current = L.layerGroup().addTo(m);
    let mounted = true;
    let removeBase: (() => void) | undefined;
    let full = false, upgrading = false;
    const showWorld = (world: any, detailed: boolean) => {
      removeBase?.();
      const base = L.layerGroup().addTo(m);
      countryBoundary.current = indexCountryBoundaries(world);
      const groups: CountryBoundary[] = world.boundaries;
      const subdivisionBorders = Object.values<number[][][]>(world.subdivisionBorders).flat();
      const breakawayBorders: number[][][] = world.breakawayBorders;
      const grouped = new Set(groups.flatMap(group => group.members.map(i => world.features[i])));
      // Countries cut at 180° get their outline from lines that leave the cuts out.
      const cut = new Set<any>(world.features.filter((feature: any) =>
        !grouped.has(feature) && crossesDateLine(feature.geometry.coordinates)));
      const details: (() => void)[] = [];
      // Update detail before the renderer projects the next settled view.
      const updateDetail = () => details.forEach(update => update());
      m.on("zoomend", updateDetail);
      const drawn = new Set<number>();
      const drawVisibleWorlds = () => {
        const bounds = m.getBounds().pad(0.10);
        for (const offset of worldOffsets) {
          if (drawn.has(offset) || offset + 180 < bounds.getWest() || offset - 180 > bounds.getEast()) continue;
          drawn.add(offset);
          drawWorld(offset);
        }
      };
      function drawWorld(offset: number) {
        L.geoJSON(world, {
          coordsToLatLng: shiftCoordinates(offset),
          style: feature => ({
            stroke: !grouped.has(feature) && !cut.has(feature),
            color: "#8d9a93",
            weight: 0.65,
            fillColor: "#faf9f2",
            fillOpacity: 1,
          }),
          onEachFeature: (feature, layer) => {
            if (detailed && layer instanceof L.Polygon)
              details.push(worldDetail(m, layer, feature, offset));
            layer.on("mouseover", () => {
              if (latest.current.explore) {
                (layer as L.Path).setStyle({ fillColor: "#dce4d9" });
                layer
                  .bindTooltip(feature.properties.name, {
                    sticky: true,
                    className: "map-tooltip",
                  })
                  .openTooltip();
              }
            });
            layer.on("mouseout", () => {
              (layer as L.Path).setStyle({ fillColor: "#faf9f2" });
              layer.unbindTooltip();
            });
          },
        }).addTo(base);
        for (const feature of cut) {
          const lines = feature.geometry.coordinates.flatMap(outlineWithoutCuts);
          L.polyline(lines.map((line: number[][]) => line.map(shiftCoordinates(offset))), {
            interactive: false, color: "#8d9a93", weight: 0.65,
          }).addTo(base);
        }
        for (const band of world.lakes) {
          let lakeLayer: L.GeoJSON | undefined;
          const updateLakes = () => {
            if (m.getZoom() < band.minZoom) { if (lakeLayer) base.removeLayer(lakeLayer); return; }
            lakeLayer ??= L.geoJSON(band.geometry, {
            coordsToLatLng: shiftCoordinates(offset),
            pane: "lakes", interactive: false,
            style: { color: "#96abb0", weight: 0.65, fillColor: "#d9eaf2", fillOpacity: 1 },
            });
            base.addLayer(lakeLayer);
          };
          details.push(updateLakes);
          updateLakes();
        }
        L.polyline(subdivisionBorders.map(line => line.map(shiftCoordinates(offset))), {
          pane: "divisions", interactive: false, color: "#78857c",
          weight: 0.9, opacity: 0.75, dashArray: "3 3",
        }).addTo(base);
        for (const boundary of groups) {
          const project = shiftCoordinates(offset);
          L.polyline(boundary.outer.map(line => line.map(project)), {
            interactive: false, color: "#8d9a93", weight: 0.85,
          }).addTo(base);
          L.polyline(boundary.inner.map(line => line.map(project)), {
            pane: "divisions", interactive: false, color: "#718078",
            weight: 1, opacity: 0.65, dashArray: "3 4",
          }).addTo(base);
        }
        // Breakaway regions take the style of a country's internal borders.
        L.polyline(breakawayBorders.map(line => line.map(shiftCoordinates(offset))), {
          pane: "divisions", interactive: false, color: "#718078",
          weight: 1, opacity: 0.65, dashArray: "3 4",
        }).addTo(base);
      }
      drawVisibleWorlds();
      m.on("moveend", drawVisibleWorlds);
      removeBase = () => {
        m.off("zoomend", updateDetail);
        m.off("moveend", drawVisibleWorlds);
        base.remove();
      };
      setReady(true);
    };
    const loadDetail = () => {
      if (!removeBase || full || upgrading || m.getZoom() <= 3) return;
      upgrading = true;
      loadAtlas(worldUrl).then(world => {
        if (mounted) { showWorld(world, true); full = true; setError(""); }
      }).catch(() => {
        // Keep the overview interactive. A subsequent zoom retries the download.
      }).finally(() => { upgrading = false; });
    };
    const first = atlasRequested(worldUrl) ? worldUrl : overviewUrl;
    loadAtlas(first).then(world => {
      if (!mounted) return;
      full = first === worldUrl;
      showWorld(world, full);
      loadDetail();
    }).catch(e => mounted && setError(e.message));
    m.on("zoomend", loadDetail);
    m.on("click", (event: L.LeafletMouseEvent) => {
      if (latest.current.active)
        latest.current.onSelect?.([
          event.latlng.wrap().lng,
          event.latlng.lat,
        ]);
    });
    const resize = new ResizeObserver(() => m.invalidateSize());
    resize.observe(element.current);
    return () => {
      mounted = false;
      resize.disconnect();
      removeBase?.();
      removeTrackpadZoom();
      m.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const group = answer.current;
    if (!group) return;
    group.clearLayers();
    const m = map.current;
    if (!props.geometry || !m) return;
    const { color, fillColor } = highlightStyles[tone];
    const stop = drawAnswer(m, group, {
      geometry: props.geometry, name: props.name, small: props.small, revealed: props.revealed,
      color, fillColor, relief, boundaryOf: countryBoundary.current,
    });
    const target = props.revealed && props.target;
    if (target) {
      const [lon, lat] = target.center;
      L.circle([lat, lon], {
        pane: "answers", interactive: false, radius: target.radiusKm * 1000, color, weight: 2, dashArray: "6 5", fill: false,
      }).addTo(group);
      L.circleMarker([lat, lon], {
        pane: "answers", interactive: false, radius: 5, color, weight: 2, fillColor: color, fillOpacity: 1,
      }).addTo(group);
    }
    return stop;
  }, [props.geometry, props.small, props.name, props.revealed, props.target?.center, props.target?.radiusKm, tone, relief, ready]);
  useEffect(() => {
    // Reveal keeps the player's view and selection unless the answer or the pin is cut off.
    // The focus control remains available for deliberate zooming.
    if (props.revealed) { showAnswer(); return; }
    if (props.studyBounds) {
      const [west, south, east, north] = props.studyBounds;
      map.current?.fitBounds([[south,west],[north,east]], {padding:[22,22], animate:false});
    } else if (props.geometry) framePlace(!props.explore);
    else home();
  }, [props.geometry, props.resetKey, props.revealed, props.explore, props.studyBounds, ready]);
  useEffect(() => {
    const group = pin.current,
      m = map.current;
    group?.clearLayers();
    if ((props.trace?.length || props.traceResult) && group) {
      const checked = props.traceResult, last = (props.trace?.length ?? 0) - 1;
      for (const offset of worldOffsets) {
        const shift = shiftCoordinates(offset), path = continuous(props.trace ?? []).map(shift);
        for (const stretch of checked ? [...checked.missed, ...checked.off] : [])
          L.polyline(continuous(stretch).map(shift),{pane:"answers",interactive:false,color:traceColors.apart,weight:12,opacity:0.55,lineCap:"round"}).addTo(group);
        for (const crest of checked?.crest ?? [])
          L.polyline(continuous(crest).map(shift),{pane:"pins",interactive:false,color:traceColors.crest,weight:2,dashArray:"2 5"}).addTo(group);
        if (!path.length) continue;
        L.polyline(path,{pane:"pins",interactive:false,color:traceColors.drawn,weight:checked ? 2.5 : 3,dashArray:"5 4"}).addTo(group);
        path.forEach((point, i) => L.circleMarker(point,{pane:"pins",interactive:false,radius:!checked && i === last ? 4.5 : 3,
          weight:2,color:traceColors.drawn,fillColor:!checked && i === last ? traceColors.drawn : "#fff",fillOpacity:1}).addTo(group));
      }
    }
    if (props.point && group && m) {
      const [lon, lat] = props.point;
      const markers = worldOffsets.map(offset => L.marker([lat, lon + offset], {
        pane: "pins",
        icon: L.divIcon({
          className: "selection-marker",
          html: '<span class="selection-marker-dot"></span>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        }),
        interactive: !!props.active,
        draggable: !!props.active,
        keyboard: false,
      }).addTo(group));
      for (const marker of markers) marker.on("dragend", () => {
        const point = marker.getLatLng().wrap();
        if (latest.current.active) latest.current.onSelect?.([point.lng, Math.max(-90, Math.min(90, point.lat))]);
      });
      // A separate DOM marker stays anchored and scales on every zoom frame
      // without redrawing the detailed map. Keep a small visible minimum.
      const resizePin = () => {
        const scale = Math.max(0.35, Math.min(1, 2 ** ((m.getZoom() - 7) / 3)));
        for (const marker of markers) marker.getElement()?.style.setProperty("--pin-scale", String(scale));
      };
      resizePin();
      m.on("zoom", resizePin);
      return () => {
        m.off("zoom", resizePin);
      };
    }
  }, [props.point, props.trace, props.traceResult, props.active]);
  return (
    <div className={"atlas " + (props.active ? "selectable" : "")}>
      <div
        ref={element}
        className="map-canvas"
        aria-label="Interactive world map. Drag to pan; scroll or use plus and minus to zoom."
        tabIndex={0}
      />
      {props.explore && <div className="terrain-controls">
        {relief && regionalZoom && <button aria-pressed={!!terrain} onClick={() => {
          const m = map.current;
          if (terrain || !m) { setTerrain(null); return; }
          const center = m.getCenter().wrap(), bounds = m.getBounds();
          setTerrain({lon:center.lng, lat:center.lat, width:bounds.getEast()-bounds.getWest()});
        }}>Tilt 3D</button>}
        <button aria-pressed={relief} onClick={() => {setTerrain(null); setRelief(!relief);}}>Terrain</button>
      </div>}
      {terrain && <Suspense fallback={<div className="terrain-panel">Loading terrain…</div>}><Terrain view={terrain} /></Suspense>}
      <div className="map-tools" style={terrain ? {display:"none"} : undefined}>
        <button
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => map.current?.zoomIn()}
        >
          <Plus size={18} />
        </button>
        <button
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => map.current?.zoomOut()}
        >
          <Minus size={18} />
        </button>
        <span />
        <button aria-label="Show world" title="Show world" onClick={home}>
          <Maximize size={17} />
        </button>
        {props.geometry && (
          <button
            aria-label="Show highlighted place"
            title="Show highlighted place"
            onClick={focus}
          >
            <LocateFixed size={18} />
          </button>
        )}
      </div>
      {props.active && (
        <button
          className="center-select"
          onClick={() => {
            const c = map.current?.getCenter();
            if (c) props.onSelect?.([c.wrap().lng, c.lat]);
          }}
        >
          Select map center
        </button>
      )}
      <div className="map-legend">
        <span
          className={
            props.geometry ? highlightStyles[tone].legend : "legend-land"
          }
        />
        {props.geometry ? props.name || "Highlighted place" : "Unlabeled map"}
        {props.revealed && props.geometry && (
          <button className="legend-focus" onClick={focus}>Show on map</button>
        )}
        {props.point && (
          <>
            <span className="legend-pin" />
            Your selection
          </>
        )}
        {props.trace && props.trace.length > 0 && (
          <>
            <span className="legend-line" />
            Your line
          </>
        )}
        {props.traceResult?.crest && (
          <>
            <span className="legend-crest" />
            Crest
          </>
        )}
        {props.traceResult && props.traceResult.off.length + props.traceResult.missed.length > 0 && (
          <>
            <span className="legend-apart" />
            Too far apart
          </>
        )}
      </div>
      <div className="attribution">
        {relief && <><a href="https://doi.org/10.25921/fd45-gt74" target="_blank" rel="noreferrer">NOAA ETOPO</a> · </>}
        <a
          href="https://www.naturalearthdata.com/"
          target="_blank"
          rel="noreferrer"
        >
          Natural Earth
        </a>{" "}
        ·{" "}
        <a href="https://leafletjs.com" target="_blank" rel="noreferrer">
          Leaflet
        </a>
      </div>
      {!ready && !error && <div className="map-loading">Loading map…</div>}
      {error && <div className="map-loading error">{error}</div>}
    </div>
  );
}
