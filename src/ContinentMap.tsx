import {useEffect, useRef, type ReactNode} from "react";
import L from "leaflet";
import {booleanPointInPolygon} from "@turf/boolean-point-in-polygon";
import {Maximize, Minus, Plus} from "lucide-react";
import type {Geometry} from "geojson";
import {trackpadZoom} from "./trackpadZoom";
import contextUrl from "./assets/game-context.svg?url";
import {answerParts} from "./answerRings";
import {crossesDateLine, outlineWithoutCuts} from "./dateLine";

export type GameCountry = {id:string; center:[number,number]; geometry:Extract<Geometry, {type:"Polygon" | "MultiPolygon"}>};
// A region's frame from the server: west, south, east and north, in degrees.
export type Bounds = [number, number, number, number];
const frame = ([west, south, east, north]: Bounds): [L.LatLngTuple, L.LatLngTuple] => [[south, west], [north, east]];
const neutral = {color:"#175c69", fillColor:"#9bd3d9", weight:1.45, fillOpacity:1};
const selectedStyle = {color:"#804b11", fillColor:"#f6c56a", weight:2.4, fillOpacity:1};
const solvedStyle = {color:"#4e6d50", fillColor:"#a8bb98", weight:1.1, fillOpacity:1};
const hoverFill = new Map([[neutral, "#c8e8eb"], [solvedStyle, "#c9d6bd"]]);
// A country's colour on a desert's countries card: tapped, or after the check right, missed
// (in the desert but not tapped), wrong (tapped but not in the desert) or other (neither, in
// grey so the answer stands out).
export type CountryTone = "selected" | "right" | "missed" | "wrong" | "other";
const toneStyles: Record<CountryTone, typeof neutral> = {
  selected:selectedStyle,
  right:{color:"#307058", fillColor:"#76a489", weight:2, fillOpacity:1},
  missed:{color:"#b33838", fillColor:"#f09d94", weight:2.6, fillOpacity:1},
  wrong:{color:"#8e2a2a", fillColor:"#c9524c", weight:2.4, fillOpacity:1},
  other:{color:"#b8c2bb", fillColor:"#e1e4dc", weight:1.1, fillOpacity:1},
};

const text = (name:string) => Object.assign(document.createElement("span"),{textContent:name});

// cut marks a country stored as pieces cut at 180°, whose outline is lines that leave the cuts out.
type CountryLayer = {id:string; shape:L.GeoJSON; dots:L.LayerGroup; parts:ReturnType<typeof answerParts>; cut:boolean};
// With names, every country in the round can be selected, and hovering shows its name. Tones,
// when given, colour each country in place of the game's colours; outline draws a place over the
// countries; legend replaces the game's map key. onTap, when given, receives every target under
// a tap, smallest first, in place of selecting one. focus, when given, moves the map to that frame.
export function ContinentMap({bounds,countries,selected,solved,names,onSelect,onTap,hint,tones,outline,legend,focus}: {
  hint:{id:string; name:string} | null; names:Map<string,string> | null;
  bounds:Bounds; countries:GameCountry[]; selected:string | null; solved:{id:string}[]; onSelect:(id:string, overlaps:boolean)=>void;
  onTap?:(ids:string[])=>void; tones?:Map<string, CountryTone>; outline?:Geometry | null; legend?:ReactNode; focus?:Bounds | null;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<CountryLayer[]>([]);
  const current = useRef({selected,solved,names,onSelect,onTap,tones});
  current.current = {selected,solved,names,onSelect,onTap,tones};
  function style(id:string) {
    if (current.current.tones) {
      const tone = current.current.tones.get(id);
      return tone ? toneStyles[tone] : neutral;
    }
    if (current.current.selected === id) return selectedStyle;
    if (current.current.solved.some(p => p.id === id)) return solvedStyle;
    return neutral;
  }
  function fit() {
    map.current?.fitBounds(frame(bounds), {padding:[16,16],animate:false});
  }
  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current,{crs:L.CRS.EPSG4326,renderer:L.canvas({tolerance:5}),zoomControl:false,attributionControl:false,
      scrollWheelZoom:false,zoomAnimation:false,zoomSnap:0,zoomDelta:0.75,minZoom:0,maxZoom:12});
    map.current=m;
    fit();
    const stopZoom = trackpadZoom(m);
    const center = L.latLngBounds(frame(bounds)).getCenter().lng;
    const wrap = (lon:number) => lon + 360*Math.round((center-lon)/360);
    for (const shift of [-360, 0, 360]) {
      L.imageOverlay(contextUrl, [[-90,-180+shift],[90,180+shift]], {pane:"tilePane", interactive:false}).addTo(m);
    }
    const entries = countries.map(country => {
      const g = country.geometry;
      const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      const parts = answerParts(polygons.map(p => p[0]));
      const shape = L.geoJSON();
      const cut = crossesDateLine(polygons);
      for (const polygon of polygons) {
        const firstLon = polygon[0][0][0];
        const offset = wrap(firstLon) - firstLon;
        const place = (point:number[]) => L.latLng(point[1],point[0] + offset);
        L.geoJSON({type:"Polygon",coordinates:polygon} as Geometry, {
          style:{...style(country.id), stroke:!cut}, coordsToLatLng:place,
        }).eachLayer(layer => shape.addLayer(layer));
        if (cut) shape.addLayer(L.polyline(outlineWithoutCuts(polygon).map(line => line.map(place)), style(country.id)));
      }
      shape.on("click", (event:L.LeafletMouseEvent) => pickAt(country.id,event));
      const entry = {id:country.id, geometry:g, shape, parts, dots:L.layerGroup(), cut};
      shape.on("mouseover", (event:L.LeafletMouseEvent) => showName(entry,shape,event));
      shape.on("mouseout", () => hideName(entry,shape));
      return entry;
    }).sort((a,b) => b.parts[0].span - a.parts[0].span);
    // Hovering names a country the way browse does. A tap selects it instead.
    const hoverable = matchMedia("(hover: hover) and (pointer: fine)").matches;
    function paint(entry:CountryLayer, hovered:boolean) {
      const base = style(entry.id);
      const fill = hovered ? hoverFill.get(base) ?? base.fillColor : base.fillColor;
      entry.shape.setStyle({...base, fillColor:fill});
      entry.dots.eachLayer(dot => (dot as L.CircleMarker).setStyle({...base, fillColor:fill, weight:entry.id===current.current.selected ? 3 : 2.2}));
    }
    function showName(entry:CountryLayer, layer:L.Layer, event:L.LeafletMouseEvent) {
      const name = current.current.names?.get(entry.id);
      if (!hoverable || !name || entry.id === current.current.selected) return;
      paint(entry,true);
      layer.bindTooltip(text(name),{sticky:true,className:"map-tooltip"}).openTooltip(event.latlng);
    }
    function hideName(entry:CountryLayer, layer:L.Layer) {
      if (!layer.getTooltip()) return;
      layer.unbindTooltip();
      paint(entry,false);
    }
    // A single click can hit both an island and a country, or two nearby island markers.
    // Repeated clicks cycle the unanswered targets under that point.
    const smallestFirst = [...entries].reverse();
    function pickAt(first:string, event:L.LeafletMouseEvent) {
      const pixel = m.mouseEventToContainerPoint(event.originalEvent);
      const position = m.containerPointToLatLng(pixel).wrap();
      const point:[number,number] = [position.lng, position.lat];
      const hits = new Set<string>();
      const markerHits: {id:string; distance:number}[] = [];
      for (const entry of smallestFirst) {
        if (booleanPointInPolygon(point,entry.geometry)) hits.add(entry.id);
      }
      for (const entry of entries) {
        entry.dots.eachLayer(layer => {
          const dot = layer as L.CircleMarker;
          const distance = m.latLngToContainerPoint(dot.getLatLng()).distanceTo(pixel);
          if (distance <= dot.getRadius()+5) markerHits.push({id:entry.id,distance});
        });
      }
      for (const marker of markerHits.sort((a,b)=>a.distance-b.distance)) hits.add(marker.id);
      hits.add(first);
      if (current.current.onTap) { current.current.onTap([...hits]); return; }
      const choices = [...hits].filter(id=>current.current.names || !current.current.solved.some(p=>p.id===id));
      if (!choices.length) return;
      const index = choices.findIndex(id=>id===current.current.selected);
      current.current.onSelect(choices[(index+1)%choices.length],choices.length>1);
    }
    layers.current=entries;
    for (const entry of entries) { entry.shape.addTo(m); entry.dots.addTo(m); }
    function showSmallCountries() {
      const scale = m.project([0,1]).x - m.project([0,0]).x;
      for (const entry of entries) {
        entry.dots.clearLayers();
        // One symbol per small target, anchored to its largest island.
        const part = entry.parts[0];
        if (part && part.span * scale < 19) {
          const anchor = L.latLng(part.lat,wrap(part.lon));
          const dot = L.circleMarker(anchor,{...style(entry.id),weight:entry.id===current.current.selected ? 3 : 2.2,radius:7})
            .on("click",(event:L.LeafletMouseEvent)=>pickAt(entry.id,event)).addTo(entry.dots);
          dot.on("mouseover",(event:L.LeafletMouseEvent)=>showName(entry,dot,event)).on("mouseout",()=>hideName(entry,dot));
        }
      }
    }
    showSmallCountries();
    m.on("zoomend",showSmallCountries);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current);
    return () => {observer.disconnect();stopZoom();m.remove();map.current=null;layers.current=[];};
  },[countries,bounds]);
  useEffect(() => {
    for (const {id,shape,dots} of layers.current) {
      shape.unbindTooltip();
      shape.setStyle(style(id));
      dots.eachLayer(dot => {
        dot.unbindTooltip();
        (dot as L.CircleMarker).setStyle({...style(id), weight:id===selected ? 3 : 2.2});
      });
    }
    // Trace the selection above overlapping land.
    // Keep the overlay click-through so the next click can still select either country.
    const entry = layers.current.find(e=>e.id===selected);
    if (!map.current || !entry) return;
    const outline = L.geoJSON(entry.shape.toGeoJSON(), {
      filter:feature => !entry.cut || feature.geometry.type !== "Polygon",
      interactive:false, style:{color:selectedStyle.color, weight:2.5, fill:false},
    }).addTo(map.current);
    return () => {outline.remove();};
  },[selected,solved,countries,tones]);
  useEffect(() => {
    const m = map.current;
    if (!m || !outline) return;
    const layer = L.geoJSON(outline, {
      interactive:false, style:{color:"#5b3c11", weight:2.5, dashArray:"6 5", fillColor:"#98763c", fillOpacity:0.3},
    }).addTo(m);
    return () => {layer.remove();};
  },[outline,countries,bounds]);
  useEffect(() => {
    if (focus) map.current?.fitBounds(frame(focus), {padding:[16,16],animate:false});
  },[focus]);
  useEffect(() => {
    const m = map.current;
    const country = hint && countries.find(p=>p.id===hint.id);
    if (!m || !country || !hint) return;
    const [lon,lat] = country.center;
    const meridian = L.latLngBounds(frame(bounds)).getCenter().lng;
    const anchor = L.latLng(lat,lon+360*Math.round((meridian-lon)/360));
    m.panInside(anchor,{padding:[65,35],animate:false});
    const label = L.tooltip({direction:"auto",offset:[6,0],opacity:1,className:"map-tooltip"})
      .setLatLng(anchor).setContent(text(hint.name)).addTo(m);
    return () => {label.remove();};
  },[hint,countries,bounds]);
  return <div className="atlas continent-map">
    <div className="map-canvas" ref={host} aria-label="Unlabeled country map" />
    <div className="game-map-key" aria-label="Map legend">
      {legend ?? <>
        {solved.length < countries.length && <span><i className="playable"/>{names ? "Not named" : "To name"}</span>}
        <span><i className="outside"/>Outside round</span>
        {selected && <span><i className="picked"/>Selected</span>}
        {solved.length > 0 && <span><i className="named"/>Named</span>}
      </>}
    </div>
    <div className="map-tools">
      <button aria-label="Zoom in" onClick={()=>map.current?.zoomIn()}><Plus size={18}/></button>
      <button aria-label="Zoom out" onClick={()=>map.current?.zoomOut()}><Minus size={18}/></button>
      <button aria-label="Fit region" onClick={fit}><Maximize size={17}/></button>
    </div>
  </div>;
}
