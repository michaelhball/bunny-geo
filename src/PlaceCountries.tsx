import {useMemo} from "react";
import type {Geometry} from "geojson";
import {ContinentMap, type Bounds, type CountryTone, type GameCountry} from "./ContinentMap";

// A frame around a place after a check on the whole world: its box with a margin, at least 60°
// wide and 40° tall, so the country around a small place shows whole.
function frameAround(geometry:Geometry): Bounds {
  const points: number[][] = [];
  const collect = (value:unknown): void => {
    if (!Array.isArray(value)) return;
    if (typeof value[0] === "number") points.push(value as number[]);
    else value.forEach(collect);
  };
  collect("coordinates" in geometry ? geometry.coordinates : []);
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  const [west, south, east, north] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const margin = Math.max(2, 0.12 * Math.max(east - west, north - south));
  const widen = Math.max(0, (60 - (east - west + 2 * margin)) / 2), heighten = Math.max(0, (40 - (north - south + 2 * margin)) / 2);
  return [west - margin - widen, Math.max(-85, south - margin - heighten), east + margin + widen, Math.min(85, north + margin + heighten)];
}

export type CountryChoice = GameCountry & {name:string};
type Checked = {
  revealed?:boolean;
  place:{geometry:Geometry; countries?:string[]; acceptedCountries?:string[]};
};

// The map of a desert's, river's or range's countries card. Tapping a country selects it or
// clears it. After the check, the map colours the place's countries and the tapped ones, greys
// the rest, and draws the place. A card on the whole world then moves in to the place.
export function PlaceCountriesMap({card, tapped, result, onTap}: {
  card:{kind:string; mapBounds:Bounds; countryChoices:CountryChoice[]}; tapped:string[]; result:Checked | null; onTap:(id:string) => void;
}) {
  const names = useMemo(() => new Map(card.countryChoices.map(c => [c.id, c.name])), [card]);
  const tones = useMemo(() => {
    const tones = new Map<string, CountryTone>();
    if (!result) {
      for (const id of tapped) tones.set(id, "selected");
      return tones;
    }
    const required = result.place.countries ?? [], accepted = new Set(result.place.acceptedCountries ?? []);
    for (const id of required) tones.set(id, result.revealed || tapped.includes(id) ? "right" : "missed");
    for (const id of tapped) if (!required.includes(id)) tones.set(id, accepted.has(id) ? "right" : "wrong");
    for (const {id} of card.countryChoices) if (!tones.has(id)) tones.set(id, "other");
    return tones;
  }, [result, tapped, card]);
  const world = card.mapBounds[2] - card.mapBounds[0] >= 360;
  const focus = useMemo(() => world && result ? frameAround(result.place.geometry) : null, [world, result]);
  const shown = [...tones.values()];
  const river = card.kind === "river", word = card.kind === "range" ? "range" : "desert";
  const legend = !result
    ? (tapped.length ? <span><i className="picked"/>Tapped</span> : <span><i className="playable"/>Tap a country</span>)
    : <>
      <span><i className="right"/>{!result.revealed ? "Found" : river ? "Along the river" : `In the ${word}`}</span>
      {shown.includes("missed") && <span><i className="missed"/>Missed</span>}
      {shown.includes("wrong") && <span><i className="wrong"/>{river ? "Not along the river" : `Not in the ${word}`}</span>}
      <span><i className={river ? "river" : "desert"}/>{river ? "River course" : word === "range" ? "Range outline" : "Desert outline"}</span>
    </>;
  return <ContinentMap bounds={card.mapBounds} countries={card.countryChoices} selected={null} solved={[]}
    names={names} hint={null} onSelect={id => { if (!result) onTap(id); }}
    tones={tones} outline={result?.place.geometry ?? null} legend={legend} focus={focus} />;
}

// The names of the tapped countries, in the order they were tapped.
export const tappedNames = (choices:CountryChoice[], tapped:string[]) =>
  tapped.map(id => choices.find(c => c.id === id)?.name ?? id).join(", ");
