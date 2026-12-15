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
// Whether a place lists the countries it lies in, which a countries card asks for.
export const hasCountries = place => Array.isArray(place.countries) && place.countries.length > 0;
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

// The deserts' maps before scripts/deserts.py corrected seven outlines, moved every centre to the
// middle of its desert and added the fields below.
const reshapedDeserts = {
  "desert-sahara":"dbb8b0a86e551f1c6d07bf48b54ba27fe29132f7d128bcf969558de977fbed06",
  "desert-gobi-desert":"4a8f77038b7851d36f66d268487373488dbec24a18738363c7cba2ff68f4af69",
  "desert-kalahari-desert":"321ab0a4bb71534281a620dca4b35d6c9ce8fa60c0afa963181045444c5f74e6",
  "desert-namib":"ccdb23a9d06c647c58b8043d55422645c9cdede8604ef48b38ceeeb8321dccb3",
  "desert-atacama-desert":"9f45ace7d7b75813398a46f7f679d43f0481ea0d1273e82e0f85ee29311e0b74",
  "desert-sonoran-desert":"076ba825e3389c205b583ec0740203c6ba98e4b7b15e8849fa982b1392cba90c",
  "desert-chihuahuan-desert":"c5f449c00ab5b02560d428cde2f2f603ff581fa304abc859a3e5063d3ec520b5",
  "desert-thar-desert":"3e59fb4125d5ee87503af186a4c39ba39cb12a14da74415c073953ed2f37ef9f",
  "desert-taklamakan":"3121d2fe20b70ce0d1b0efd4ddc32e25217248914c30af638489898fd33b678d",
  "desert-great-victoria-desert":"e0b45792a088d9d4e13f7fb2c7c7284a70127ad208a25807813d0767fa0ec745",
  "desert-great-sandy-desert":"60b43c1bb0e9d58d0fdaa75290e1bad9a560f5b61b22ee970694842e7b999b09",
  "desert-gibson-desert":"f73258b914f6a04568d90a40d42d8173e087c879117ba03342bff43ad15590fb",
  "desert-simpson-desert":"a5cd79a74ee741058e601e18376bcb81084eccc04d3bb90ff1e24eb5ed36ee01",
  "desert-tanami-desert":"2b099a1d0fdcebd2e399db35cba289a6c8c68c778be481cacc8d1c6f5a608e26",
  "desert-syrian-desert":"81ba85408d7bad88264e72752eb023b0820dcf172bfaf008006e74e5d48707d7",
  "desert-karakum-desert":"fdba7d22a23e7ba32f68ea629cde0669187ed0a0afc63e46acbbf28dce679ff2",
  "desert-dasht-e-kavir":"9269e38ba034e4cc90a8d4bdb42d6d818f49b74567f48c52988e37b6ca40a71b",
  "desert-dasht-e-lut":"fff845eedf6004f315c33d052bda6ebff7647c7c529e88c5878e387412614009",
  "desert-rub-al-khali":"3e51f37f28a8b936feeca0c303f1d2f54d3fc9ba5bd4d0b0b0f900f54ff22628",
  "desert-nubian-desert":"c95bdcd5dad17082100597c86f661821b24abe4f2ee992a4c1a6b11c5f479432",
  "desert-libyan-desert":"3e8dc3b77a642d3e5302ff89c2d8b82debbf964a1f56c147926e112912b15d5f",
  "desert-danakil-desert":"46447c2e1307e184a7e2b3f2c0d193aa5f1d747b1e02c32b5331df478f43d365",
  "desert-registan-desert":"d0837639de3d5f3e2c44f8f5495df6211de791a1b950cfabdb9d0cdb62a01f4a",
  "desert-kyzyl-kum":"5c706f604d4c377776139fc8535b7a6ea7d7a162ca797596395414c70b6f973d",
};
const desertFields = ["source", "countries", "acceptedCountries", "pinRadiusKm"];

// The rivers' maps before scripts/rivers.py routed each river as one line from its source to its
// mouth, and the Drakensberg's and Cordillera Blanca's before scripts/ranges.py redrew them.
const reshapedLines = {
  "river-nile":"60500bc747cdc12c76d16d388a6ba691498907f3694a8b17de0d3ebcab38b6a7",
  "river-white-nile":"8c96200ed582efa5c0dd26043a5ec6563b50e084de80d84954b45623361e41a8",
  "river-blue-nile":"1cdd1c924df19e5ef62907dd0afdbef63ce9eb6dbf643da27c19551cdc37fd2a",
  "river-congo":"91b290186650e34c0d1c079670b6bbf48c9be3242695bd8dfe45f022d8b599fe",
  "river-niger":"1029c80e4bee89a885529bd3ae9b04aac558a3e0995164e5847188863b84068c",
  "river-zambezi":"d46ca2ca4dc7e58519a22e52e4e6bb6c5be8e13eafe48f15c6e9dbf4add0b528",
  "river-orange":"a5562dba13f118fe7ad8b875825b6a64cf9336ce00de89cec4a1d542591c31ef",
  "river-limpopo":"76b41763fd14c29acb3c6ef646e5addf91cb91dc6affd1db369312aff586342f",
  "river-yangtze":"c4cd274c76abe6e2f9c8e34e19db1030e0a735e788a3a54aba9684d7e9aa4b81",
  "river-yellow-river":"bdd4c389958b852c555d8c6ebdb6be615718b4532d3f159640d64d0324832a54",
  "river-mekong":"41e0745e4cb11b4811d958fb50ac1be7ef551891ebc7ab7b505e63969c524808",
  "river-ganges":"e7a11aadf921ef1d1567cc1ca573f133fb78376395b3bfd9836b06aca860f739",
  "river-indus":"5482ff231e7c8c2034328539482f9273623fd513c2c1f834e46468096a8e502d",
  "river-brahmaputra":"2088fe655d5766e6924484c4ec59cba828d4ed327a9330595658bfbbfbfdc7f5",
  "river-irrawaddy":"d5398ee58a9cbc23d1550fc760dfa3f8192221ff0281f65e68b43d41246eabfc",
  "river-amur":"9ab0fc7c3679bfd7647fc13ec80dc25c5764213fea570a025b0c109bf1a11061",
  "river-lena":"6cdae5b50829edd2fc68e96a8aa839712919f4db4d9a4a381709462eea5d839f",
  "river-ob":"eb53685bb81265241471b749c574e7848b9f11c862de86ced0191fa3398f3f15",
  "river-irtysh":"901ec22a1b4b9fc43a44f2f76a25ae266d248e92faa759e98bf2065f24350f2a",
  "river-euphrates":"ce8ed109bfdc0b1679b9c65ce6597bae5a310998872e8cadfeefbb2cc67c1973",
  "river-tigris":"7bf42521e3cf483dabaed35a6baa7594190fd3dabfff65e073208392b6cf30ae",
  "river-danube":"6f404fed488bda80666561c109794b0ed27a81de24b103bf34381f13e5852083",
  "river-rhine":"449fc003d0ad1aa9c3151a05917b4b2e71e6b1650261525e21efef33a64b42a3",
  "river-volga":"ff43b73cd7273def58c8ca8f4524c1705b35b8e2b747eb8024394212e9c0c268",
  "river-seine":"cc5e600e648be9b850302b43300b28f75b680b1fd5bf80f3f3b001dddc545b85",
  "river-thames":"f48a5ff908a4ffcf6aaf26ae454e9e305dcb4348c074ddf18e5a32706724436f",
  "river-elbe":"0d74e7eba341cefb8e174a791b8e66f25e1319b0e927d22b4d6e369b30742fd2",
  "river-po":"e80193ece26e72374c7db64a43309e1f922f736b6a831041c35ab1eb6eddfbf7",
  "river-dnieper":"aead7f62205be423e97abecdc4ed1478bc1e52144e74c51189022388a474e763",
  "river-don":"f1e4230ed084e9e0aa972ef22cca41c96370bb76ac57ae82f86250358740aa35",
  "river-mississippi":"99c6799bd8c6982ede94c228f2c81e8cfe495efc7dd605f35ace98704fc65966",
  "river-missouri":"4611252f49f79e4b0a138f0498ecd41ec7035c1743f21a7847544b0f99f4c6dd",
  "river-ohio":"83683fd30870d0b5acba247098c3136df5ee026bb9b6729079b2124a10a99a41",
  "river-columbia":"f5c05ba76a7856f438185443a0c6f1a26e9fbf6497b11e7c648c0e0643046d49",
  "river-mackenzie":"c5279f1c38b60974048614a8318f3d8c4600eed771b0facc61c5d77a96c3d7a9",
  "river-yukon":"2dccfeb18243c897bdd8407676c4c12703e8e998f552f9d6c7dcbdf7b5ba9706",
  "river-st-lawrence":"11da1a977f72893a64e752d5170e044747e7087aee2bfaaf601c7df3ee856edc",
  "river-rio-grande":"e5dae8d39f4bcc155ba837bbd54e371b1859ae40aee04c724378f5e0c36eb103",
  "river-colorado":"983f0b8e8887ede6cec0530227ef0e3f3420a73652e129025109d81fd3d8fdb1",
  "river-amazon":"fe754577fa50209711af32d4ac47ca4deed1c3371fbd747fad1ac31394fc50c6",
  "river-parana":"7764dc83600b686a877c5580f9693540618d27e63a9dd900a742b7bb83c585f9",
  "river-orinoco":"7b40fa70c571487220bd87f84737096b0ac5aef11874dc5ce5dc1118c220260f",
  "river-madeira":"acf36acd1ad6bbd05dabc3944f3eb5f4802502d427b7220f2f3c383dcc43e595",
  "river-murray":"474cf5a63fe405689f12d20566e26efa97bacdfee533ef79d68abbaae068781d",
  "river-darling":"80f031152cc33e587a1a7e1399b79ebd7ce92e6e9e94dd0a7acbe970a63bd38d",
  "range-drakensberg":"6efda751e3aab58d52f70b4923c6a13151077ffefa6126af5a17645ab3cef864",
  "range-cordillera-blanca":"aef12c143a2bb818ebe3d636c7e424e4c0128390f85cfe6ecdcb3b53b3b2162e",
};

// The maps of the US states, Canadian provinces, and Australian states whose outlines ran out
// to the borders in the middle of the lakes on their edges, such as the Great Lakes, before
// scripts/subdivisions.py ended them at the shore.
const reshapedSubdivisions = {
  "us-state-ca":"3f25f915339c99061c43c062e647f484f788dc81d6c0f213a92d10667cc48e57",
  "us-state-il":"c76b48d27f4d3262027946a89476f10380a9735c582262c0ba8b2bffe4925d7d",
  "us-state-in":"8bafb23f044b659d919310649c79f1f7f95e219970b3e9bbcec432163af7340c",
  "us-state-mi":"69061bce7bc71772b3ff625ef78b3190569f4ba1476bc0e7a04e246934c03362",
  "us-state-mn":"f119d1b7df15ba68d8bc3c4821367dca44e0ea429eee3ab83b29bc8e53f1a1ea",
  "us-state-nv":"663dc376128e871dd150d84906ccba3f1330c0a2869646714001e6408bd747df",
  "us-state-ny":"ac91a3da3dc4f7b5d76c4fd4704605f826a6a199f83f43aa05bcd8a5bedaad73",
  "us-state-oh":"9337317a9bc943d13ad6a2e0c659da07ce6592a3588826424a8f78c3315d8edb",
  "us-state-pa":"adf5fdb6aabce50d3bf4419fe5f43939e6fd1e14ad2c46a61e34821877c0b81c",
  "us-state-vt":"42c0e0f921ed23db265aa5c38ae9bff82053ef7f858e6daae5c51176b5bfdb17",
  "us-state-wi":"97e8bdb307f57c99dd4ae1b964cc268aaf242e58adace6b602c6e9a2086ec785",
  "ca-province-ab":"8bed1d5e499377e2f5bc912b456b23f0aefc0348ef4ae4055da9fb55f2e5fef3",
  "ca-province-mb":"f5fda291dcbee24404d3d5d02f2cc7d12c3e462c9572da46b28e10b0a51ba2d9",
  "ca-province-nt":"f71a2cceb43e7b94860c2d5cc6b8733c37766e9faeca7370d59093680bb8d1fe",
  "ca-province-nu":"160edd1c9a0cf4537564b3f5a460a05e3b34b39f4134ad1fc538ad3c83b14e0b",
  "ca-province-on":"66d43bd81b31ee7c29062d4d41a750abeb60e9c41fa4fbaea7f53f9446b02303",
  "ca-province-qc":"b589b87c5b0b4e72b938a622c8fd9c9ee4665b3c43211bd44bfb3728331901e0",
  "ca-province-sk":"c56d950af31f4954f45b3fab65e609743b2453771237290adaea685fe1350d85",
  "au-state-nt":"58f316f494023460d24c5466396f9d8b8d4928d580db51afdd95688160d63577",
  "au-state-wa":"68eeaa4275002465c9310338845dd87f244a2ae4e39d2466b3dcc734e179e7a4",
};

// The maps of the two broad ranges that take a pin near their centre, before
// scripts/prepare-physical.py moved each centre to the middle of its range and added the pin radius.
const recentredRanges = {
  "range-ethiopian-highlands":"c55fbe2fee9dae5cdc77885dd3160617a39932cfd974286aecdee0e1e355049f",
  "range-hindu-kush":"6688ad9d55e344bf846422ad847edb856c9668b454d213e127ef81e95766fb2b",
};

// Changes to catalog places made after collections moved to the shared catalog. A collection's
// own copy that still holds a change's old value is the catalog place as it stood before the
// change, so the collection reads the catalog place instead of keeping the copy. A change with
// a shape gives a copy that still has the old map the catalog's outline, centre and fields.
export const catalogChanges = [
  {id:"european-union", field:"aliases", before:[], after:["EU"]},
  {id:"gulf-of-california", field:"aliases", before:["Golfo de California"], after:["Golfo de California", "Sea of Cortez"]},
  ...Object.entries(reshaped).map(([id, shape]) => ({id, shape, fields:[]})),
  ...Object.entries(reshapedDeserts).map(([id, shape]) => ({id, shape, fields:desertFields})),
  ...Object.entries(reshapedLines).map(([id, shape]) => ({id, shape, fields:[]})),
  ...Object.entries(reshapedSubdivisions).map(([id, shape]) => ({id, shape, fields:[]})),
  ...Object.entries(recentredRanges).map(([id, shape]) => ({id, shape, fields:["pinRadiusKm"]})),
  // Rivers and ranges list the countries they lie in, for their countries cards, and the long,
  // narrow ranges have a crest line (their middle line), for a drawn line. A collection's own copy
  // of one, made before these fields, takes them from the catalog.
  ...physicalPlaces.filter(p => ["river", "range"].includes(p.kind)).flatMap(p =>
    ["countries", "acceptedCountries", "crest"].filter(field => p[field]).map(field => ({id:p.id, field, before:undefined, after:p[field]}))),
  // Rivers, ranges and deserts take other names from data/physical-aliases.json. A copy made
  // before the names has none; the Southern Alps had its name from the start.
  ...physicalPlaces.filter(p => p.aliases.length && p.id !== "range-southern-alps-ka-tiritiri-o-te-moana")
    .map(p => ({id:p.id, field:"aliases", before:[], after:p.aliases})),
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
