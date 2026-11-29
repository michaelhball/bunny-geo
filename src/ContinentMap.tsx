import {useEffect, useRef} from "react";
import L from "leaflet";
import {booleanPointInPolygon} from "@turf/boolean-point-in-polygon";
import {Maximize, Minus, Plus} from "lucide-react";
import type {Geometry} from "geojson";
import {trackpadZoom} from "./trackpadZoom";
import {answerParts, answerRings} from "./answerRings";

export type GameCountry = {id:string; center:[number,number]; geometry:Extract<Geometry, {type:"Polygon" | "MultiPolygon"}>};
const frames: Record<string,[L.LatLngTuple,L.LatLngTuple]> = {
  americas:[[-56,-169],[84,-12]], europe:[[34,-25],[72,55]], africa:[[-36,-26],[38,64]],
  asia:[[-12,25],[56,146]], pacific:[[-49,110],[29,227]],
};
const neutral = {color:"#80938b", fillColor:"#faf9f2", weight:1, fillOpacity:1};
const selectedStyle = {color:"#976325", fillColor:"#edca85", weight:2, fillOpacity:1};
const solvedStyle = {color:"#4d7761", fillColor:"#9bc0a7", weight:1.2, fillOpacity:1};

type CountryLayer = {id:string; shape:L.GeoJSON; dots:L.LayerGroup; parts:ReturnType<typeof answerParts>};
export function ContinentMap({region,countries,selected,solved,onSelect,revealing,hint}: {
  revealing:boolean; hint:{id:string; name:string} | null;
  region:string; countries:GameCountry[]; selected:string | null; solved:{id:string}[]; onSelect:(id:string, overlaps:boolean)=>void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layers = useRef<CountryLayer[]>([]);
  const current = useRef({selected,solved,onSelect,revealing});
  current.current = {selected,solved,onSelect,revealing};
  function style(id:string) {
    if (current.current.solved.some(p => p.id === id)) return solvedStyle;
    if (current.current.selected === id) return selectedStyle;
    return current.current.revealing ? {color:"#996a3b",fillColor:"#f2ddb8",weight:1.5,fillOpacity:1} : neutral;
  }
  function fit() {
    map.current?.fitBounds(frames[region], {padding:[16,16],animate:false});
  }
  useEffect(() => {
    if (!host.current) return;
    const m = L.map(host.current,{crs:L.CRS.EPSG4326,preferCanvas:true,zoomControl:false,attributionControl:false,
      scrollWheelZoom:false,zoomAnimation:false,zoomSnap:0,zoomDelta:0.75,minZoom:0,maxZoom:12});
    map.current=m;
    fit();
    const stopZoom = trackpadZoom(m);
    const center = L.latLngBounds(frames[region]).getCenter().lng;
    const wrap = (lon:number) => lon + 360*Math.round((center-lon)/360);
    const entries = countries.map(country => {
      const g = country.geometry;
      const polygons = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
      const parts = answerParts(polygons.map(p => p[0]));
      const shape = L.geoJSON(g, {style:style(country.id), coordsToLatLng:([lon,lat]) => L.latLng(lat,wrap(lon))});
      shape.on("click", (event:L.LeafletMouseEvent) => pickAt(country.id,event));
      return {id:country.id, geometry:g, shape, parts, dots:L.layerGroup()};
    }).sort((a,b) => b.parts[0].span - a.parts[0].span);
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
          if (distance <= dot.getRadius()+1) markerHits.push({id:entry.id,distance});
        });
      }
      for (const marker of markerHits.sort((a,b)=>a.distance-b.distance)) hits.add(marker.id);
      hits.add(first);
      const choices = [...hits].filter(id=>!current.current.solved.some(p=>p.id===id));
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
        for (const part of answerRings(entry.parts,scale,false)) {
          L.circleMarker([part.lat,wrap(part.lon)],{...style(entry.id),radius:5})
            .on("click",(event:L.LeafletMouseEvent)=>pickAt(entry.id,event)).addTo(entry.dots);
        }
      }
    }
    showSmallCountries();
    m.on("zoomend",showSmallCountries);
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(host.current);
    return () => {observer.disconnect();stopZoom();m.remove();map.current=null;layers.current=[];};
  },[countries,region]);
  useEffect(() => {
    for (const {id,shape,dots} of layers.current) {
      shape.setStyle(style(id));
      dots.eachLayer(dot => (dot as L.CircleMarker).setStyle(style(id)));
    }
    // Trace the selection above overlapping land (e.g. Hispaniola above Haiti and the DR).
    // Keep the overlay click-through so the next click can still select either country.
    const entry = layers.current.find(e=>e.id===selected);
    if (!map.current || !entry) return;
    const outline = L.geoJSON(entry.shape.toGeoJSON(), {
      interactive:false, style:{color:selectedStyle.color, weight:2.5, fill:false},
    }).addTo(map.current);
    return () => {outline.remove();};
  },[selected,solved,revealing,countries]);
  useEffect(() => {
    const m = map.current;
    const country = hint && countries.find(p=>p.id===hint.id);
    if (!m || !country || !hint) return;
    const [lon,lat] = country.center;
    const meridian = L.latLngBounds(frames[region]).getCenter().lng;
    const anchor = L.latLng(lat,lon+360*Math.round((meridian-lon)/360));
    m.panInside(anchor,{padding:[65,35],animate:false});
    const name = document.createElement("strong");
    name.textContent = hint.name;
    const label = L.tooltip({direction:"auto",offset:[6,0],opacity:1,className:"answer-label"})
      .setLatLng(anchor).setContent(name).addTo(m);
    return () => {label.remove();};
  },[hint,countries,region]);
  return <div className="atlas continent-map">
    <div className="map-canvas" ref={host} aria-label="Unlabeled country map" />
    <div className="map-tools">
      <button aria-label="Zoom in" onClick={()=>map.current?.zoomIn()}><Plus size={18}/></button>
      <button aria-label="Zoom out" onClick={()=>map.current?.zoomOut()}><Minus size={18}/></button>
      <button aria-label="Fit region" onClick={fit}><Maximize size={17}/></button>
    </div>
  </div>;
}
