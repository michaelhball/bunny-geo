// The cards each kind of place can have, and the places the optional packs add.
import vocabulary from "../data/vocabulary.json" with {type:"json"};
import australiaStates from "./australia-states.json" with {type:"json"};
import canadaProvinces from "./canada-provinces.json" with {type:"json"};
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import usStates from "./us-states.json" with {type:"json"};
import cities from "./cities.json" with {type:"json"};
import cityRegions from "./city-regions.json" with {type:"json"};
import lakePlaces from "./lake-places.json" with {type:"json"};
import physicalPlaces from "./physical-places.json" with {type:"json"};
import {randomUUID} from "node:crypto";
import {sha256Hex} from "./digest.mjs";
import {validateGeometry} from "./geometry.mjs";
import {populationPlaces, validatePopulation} from "./population.mjs";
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
  const rank = key => sha256Hex(token + key);
  const candidates = Object.keys(capitalsAndFlags).filter(key => key !== id && capitalsAndFlags[key].flag && capitalsAndFlags[key].flag !== capitalsAndFlags[id].flag);
  const others = candidates.sort((a,b) => rank(a).localeCompare(rank(b))).slice(0,3);
  return [...others,id].sort((a,b) => rank("order"+a).localeCompare(rank("order"+b)))
    .map(key => ({ id: key, flag: capitalsAndFlags[key].flag }));
}

// Places whose map changed after collections moved to the shared catalog, with the map they had
// before, as placeShape gives it. The Pacific and Atlantic, each made of a northern and a southern
// half, became one outline without the edge along the equator.
const reshaped = {
  "pacific-ocean":"0699a9d7d0b8ad525f42736b3b4c82732c08574b1e20b5c330e152ea08a8a2cb",
  "atlantic-ocean":"686360e3bb2568f3432131b4f4de7450442a7d3da12e669e5a3cf86ae4ed2669",
};

// Changes to catalog places made after collections moved to the shared catalog. A collection's
// own copy that still holds a change's old value is the catalog place as it stood before the
// change, so the collection reads the catalog place instead of keeping the copy. A change with
// a shape replaces a copy's outline and centre when the copy still has the old map.
export const catalogChanges = [
  {id:"european-union", field:"aliases", before:[], after:["EU"]},
  ...Object.entries(reshaped).map(([id, shape]) => ({id, shape})),
];

export const placeKinds = ["country", "territory", "water", "region", "river", "range", "desert", "lake", "city",
  ...Object.keys(subdivisionPacks), "vocabulary", "population"];
// A place as a collection stores it: the input over the place it replaces, with defaults for
// the fields neither gives. Throws unless the result is a valid place.
export function placeRecord(input, existing) {
  const p = {
    id: existing?.id ?? input.id ?? randomUUID(),
    name: "", info: "", kind: "territory", region: "World", aliases: [], tags: [],
    small: false, approximate: false, source: "Personal collection",
    ...existing,
    ...input,
  };
  if (typeof p.id !== "string" || !/^[\w-]{1,100}$/.test(p.id) || typeof p.name !== "string" ||
      !p.name.trim() || p.name.length > 160)
    throw Error("A valid ID and name (1–160 characters) are required.");
  if (!placeKinds.includes(p.kind) || !Array.isArray(p.aliases) || p.aliases.some(a => typeof a !== "string") ||
      !Array.isArray(p.tags) || p.tags.some(a => typeof a !== "string") || typeof p.info !== "string" ||
      typeof p.region !== "string" || typeof p.source !== "string")
    throw Error("Invalid place fields.");
  if (existing && existing.kind !== p.kind && (textOnly(existing.kind) || textOnly(p.kind))) throw Error("Cannot change the type of a text-only entry.");
  if (textOnly(p.kind)) {
    if (p.kind === "population") validatePopulation(p);
    if (p.kind === "vocabulary" && !p.info.trim()) throw Error("A vocabulary definition is required.");
    p.geometry = p.center = null;
    p.approximate = false;
  } else {
    validateGeometry(p.geometry);
    if (!p.center)
      p.center = p.geometry.type === "Point" ? p.geometry.coordinates
        : p.geometry.type === "Polygon" ? p.geometry.coordinates[0][0] : p.geometry.coordinates[0][0][0];
    validateGeometry({type: "Point", coordinates: p.center});
    p.approximate = p.kind !== "city" && (!!p.approximate || p.geometry.type === "Point");
  }
  p.small = !!p.small;
  return p;
}
// A country's cities, from the Natural Earth populated places.
const cityPack = country => cities[country].map(([id, name, lon, lat]) => ({
  id: "city-" + id, name, countryCode: country, kind: "city", region: cityRegions[country] || "World",
  aliases: [], tags: [], small: false, approximate: false, archived: false,
  source: "Natural Earth populated places", info: "",
  geometry: {type: "Point", coordinates: [lon, lat]}, center: [lon, lat],
}));
// The places the optional packs add for the given settings, as a collection stores them.
export function packPlaces(s) {
  return [
    ...s.kinds.flatMap(kind => subdivisionPacks[kind] ?? []),
    ...(s.modes.some(mode => vocabularyModes.includes(mode)) ? vocabularyPlaces : []),
    ...(s.modes.includes("population") ? populationPlaces : []),
    ...physicalPlaces.filter(p => s.kinds.includes(p.kind)),
    ...(s.kinds.some(k => k === "lake" || k === "smallLake") ? lakePlaces : []),
    ...s.cityCountries.flatMap(cityPack),
  ];
}
// Every place any pack can add.
export const everyPackPlace = () => packPlaces({
  kinds: [...Object.keys(subdivisionPacks), "river", "range", "desert", "lake"],
  modes: [...vocabularyModes, "population"], cityCountries: Object.keys(cities),
});
// What a card's map shows of a place. A catalog change to it gives the place's cards a new version.
export const placeShape = p => sha256Hex(JSON.stringify([p.geometry ?? null, p.center ?? null]));
// A collection reads its places through these views, which take each place from the catalog
// unless the collection keeps its own copy. One statement each: the phones run one per call.
export const placeViews = [
  `CREATE TEMP VIEW IF NOT EXISTS places AS
    SELECT a.id AS id, coalesce(a.data, c.data) AS data, coalesce(a.archived, c.archived) AS archived
    FROM main.account_places a LEFT JOIN catalog.places c ON c.id = a.id
    WHERE a.data IS NOT NULL OR c.id IS NOT NULL`,
  // The fields the study queue and the totals read, without parsing a catalog place.
  `CREATE TEMP VIEW IF NOT EXISTS place_index AS
    SELECT a.id AS id, coalesce(a.archived, c.archived) AS archived,
      CASE WHEN a.data IS NULL THEN c.kind ELSE json_extract(a.data,'$.kind') END AS kind,
      CASE WHEN a.data IS NULL THEN c.region ELSE json_extract(a.data,'$.region') END AS region,
      CASE WHEN a.data IS NULL THEN c.country_code ELSE json_extract(a.data,'$.countryCode') END AS countryCode,
      CASE WHEN a.data IS NULL THEN c.polygon
        ELSE json_extract(a.data,'$.geometry.type') IN ('Polygon','MultiPolygon') END AS polygon
    FROM main.account_places a LEFT JOIN catalog.places c ON c.id = a.id
    WHERE a.data IS NOT NULL OR c.id IS NOT NULL`,
];
