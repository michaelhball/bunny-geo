// The cards each kind of place can have, and the places the optional packs add.
import {createHash} from "node:crypto";
import vocabulary from "../data/vocabulary.json" with {type:"json"};
import australiaStates from "./australia-states.json" with {type:"json"};
import canadaProvinces from "./canada-provinces.json" with {type:"json"};
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import usStates from "./us-states.json" with {type:"json"};
export const subdivisionPacks = {usState:usStates, canadaProvince:canadaProvinces, australiaState:australiaStates};
export const subdivisionBounds = {
  usState:[-125,24,-66,50], alaska:[-190,50,-129,72], hawaii:[-161.5,18.5,-154.3,22.8],
  canadaProvince:[-141,41,-52,84], australiaState:[111,-45,155,-9],
};
export const vocabularyModes = ["term", "define"];
const vocabularyId = term => "vocab-" + term.replaceAll(" ", "-");
const vocabularyExamples = new Map(vocabulary.map(({term, example}) => [term, example]));
export function vocabularyExample(place, hideTerm = false) {
  if (place.kind !== "vocabulary" || place.id !== vocabularyId(place.name)) return undefined;
  return vocabularyExamples.get(place.name)?.replace("{term}", hideTerm ? "____" : place.name);
}
export const vocabularyPlaces = vocabulary.map(({term, definition, group, aliases = []}) => ({
  id: vocabularyId(term), kind: "vocabulary", name: term, info: definition,
  region: group, aliases, tags: [], source: "bunnygeo vocabulary", geometry: null, center: null,
  approximate: false, small: false, archived: false,
}));
export const optionalModes = { capital: "capital", fromCapital: "capital", flag: "flag", fromFlag: "flag" };
// Alaska and Hawaii already have cards in the original territory collection.
export function subdivisionKind(p) {
  if (p.kind === "territory" && (p.id === "alaska" || p.id === "hawaii")) return "usState";
  return Object.hasOwn(subdivisionPacks, p.kind) ? p.kind : null;
}
export function defaultCardModes(kind) {
  if (kind === "population") return ["population"];
  return kind === "vocabulary" ? vocabularyModes : ["locate", "identify"];
}
export const textOnly = kind => kind === "vocabulary" || kind === "population";
export function hasCountryOutline(place) {
  return place.kind === "country" && ["Polygon", "MultiPolygon"].includes(place.geometry?.type);
}
export function flagChoices(id, token) {
  const rank = key => createHash("sha256").update(token + key).digest("hex");
  const candidates = Object.keys(capitalsAndFlags).filter(key => key !== id && capitalsAndFlags[key].flag && capitalsAndFlags[key].flag !== capitalsAndFlags[id].flag);
  const others = candidates.sort((a,b) => rank(a).localeCompare(rank(b))).slice(0,3);
  return [...others,id].sort((a,b) => rank("order"+a).localeCompare(rank("order"+b)))
    .map(key => ({ id: key, flag: capitalsAndFlags[key].flag }));
}
