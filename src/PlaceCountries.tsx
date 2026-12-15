import {useMemo} from "react";
import type {Geometry} from "geojson";
import {ContinentMap, type Bounds, type CountryTone, type GameCountry} from "./ContinentMap";

export type CountryChoice = GameCountry & {name:string};
type Checked = {
  revealed?:boolean;
  place:{geometry:Geometry; countries?:string[]; acceptedCountries?:string[]};
};

// The map of a desert's, river's or range's countries card. Tapping a country selects it or
// clears it. After the check, the map colours the place's countries and the tapped ones, greys
// the rest, and draws the place.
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
    tones={tones} outline={result?.place.geometry ?? null} legend={legend} />;
}

// The names of the tapped countries, in the order they were tapped.
export const tappedNames = (choices:CountryChoice[], tapped:string[]) =>
  tapped.map(id => choices.find(c => c.id === id)?.name ?? id).join(", ");
