// Every deck, card mode and place type, with the words the apps show for them. The website
// and the iOS app import this module, the Android app reads it as labels.json, and the study
// engine adds each card's question and answer words to the replies it sends.

// A card's id is its place id and its mode.
export const modes = ["locate", "identify", "capital", "fromCapital", "flag", "fromFlag", "term", "define", "population", "outline", "countries"];

// Decks in the order settings show them. A deck's defaults, when it lists them, are the
// directions settings fall back to when a reader would leave no direction switched on.
export const decks = [
  {id:"geography", name:"Geography", modes:["locate", "identify", "countries"], defaults:["locate", "identify"]},
  {id:"outlines", name:"Country outlines", modes:["outline"]},
  {id:"flags", name:"Flags", modes:["flag", "fromFlag"]},
  {id:"capitals", name:"Capitals", modes:["capital", "fromCapital"]},
  {id:"populations", name:"City populations", modes:["population"]},
  {id:"vocabulary", name:"Geography vocabulary", modes:["term", "define"]},
];
export const deckOf = mode => decks.find(deck => deck.modes.includes(mode))?.id;

// Whether a desert's or range's name is plural, such as the Alps. A range's first name decides:
// the Southern Alps/Kā Tiritiri o te Moana are plural. No desert's name ends in s.
export const pluralName = name => /s$/.test(name.split("/")[0]);

/** @type {Record<string, string>} */
export const modeNames = {
  locate:"Place → map", identify:"Map → place", capital:"Place → capital", fromCapital:"Capital → place",
  flag:"Place → flag", fromFlag:"Flag → place", term:"Definition → word", define:"Word → definition",
  population:"City → population", outline:"Outline → country", countries:"Place → countries",
};

// Place types in the order lists show them: "one" names a single place's type, "many" names
// the type in a list of choices. Settings offer the selectable types for study.
export const kinds = [
  {id:"country", one:"Country", many:"Countries", selectable:true},
  {id:"territory", one:"Territory / island", many:"Territories / islands", selectable:true},
  {id:"water", one:"Ocean, sea or gulf", many:"Oceans, seas & gulfs", selectable:true},
  {id:"lake", one:"Inland lake", many:"Inland lakes", selectable:true},
  {id:"smallLake", one:"Small lake", many:"Small lakes", selectable:true},
  {id:"river", one:"River", many:"Rivers", selectable:true},
  {id:"range", one:"Mountain range", many:"Mountain ranges", selectable:true},
  {id:"desert", one:"Desert", many:"Deserts", selectable:true},
  {id:"region", one:"Region / continent", many:"Regions / continents", selectable:true},
  {id:"usState", one:"US state", many:"US states", selectable:true},
  {id:"canadaProvince", one:"Canadian province / territory", many:"Canadian provinces and territories", selectable:true},
  {id:"australiaState", one:"Australian state / territory", many:"Australian states and territories", selectable:true},
  {id:"city", one:"City", many:"Cities", selectable:false},
  {id:"population", one:"City population", many:"City populations", selectable:false},
  {id:"vocabulary", one:"Vocabulary", many:"Geography vocabulary", selectable:false},
];
export const selectableKinds = kinds.filter(kind => kind.selectable).map(kind => kind.id);
export const kindName = (id, count = "one") => kinds.find(kind => kind.id === id)?.[count] ?? id;

export const ratingQuestion = "How well did you remember?";
export const ratings = ["Again", "Hard", "Good", "Easy"];
// The words on the study screen's button for rating 1: the single button after a wrong or shown
// answer moves on, and among several buttons the button says the player missed the card.
export const ratingButtons = {next:"Next", missed:"Missed"};
// The ratings, from 1 for Again to 4 for Easy, that each kind of answer offers: Again alone after
// a wrong or shown answer, Hard, Good, and Easy after a right one, Again, Hard, and Good after a
// close spelling, and all four after an answer the app cannot grade, which the player judges.
export const ratingOffers = {wrong:[1], right:[2, 3, 4], closeSpelling:[1, 2, 3], selfGraded:[1, 2, 3, 4]};
// The ratings an answer's result offers. A result without a grade counts as self-graded.
export function ratingChoices(result) {
  const kind = result.correct == null ? "selfGraded" : result.spellingHint ? "closeSpelling"
    : result.correct && !result.revealed ? "right" : "wrong";
  return ratingOffers[kind];
}
// The word on the button for rating `grade` when an answer offers `choices`. Ratings 2 to 4 keep
// their names.
export function ratingButton(grade, choices) {
  if (grade !== 1) return ratings[grade - 1];
  return choices.length === 1 ? ratingButtons.next : ratingButtons.missed;
}

const typeName = "Type the name, then check your answer.";
const highlighted = {
  usState:"Name the highlighted US state",
  canadaProvince:"Name the highlighted province or territory",
  australiaState:"Name the highlighted state or territory",
  desert:"Name the highlighted desert",
  river:"Name the highlighted river",
  range:"Name the highlighted mountain range",
};
// A river's, range's or desert's name takes "the": the Thames, the Alps, the Sahara.
const theName = card => (["river", "range", "desert"].includes(card.kind) ? "the " : "") + card.name;
const questions = {
  locate:card => ({
    prompt:`Find ${theName(card)}`,
    instructions:card.trace && card.kind === "range"
      ? "Mark points along the middle of the whole range, from one end to the other, then check your line." +
        " Your line needs to run along 75% of the range, with 70% of the line inside the range or within 25 km of it."
      : card.trace ? "Mark points along the river from end to end, then check your line." +
        (card.traceToleranceKm ? ` Your line needs to cover 75% of the river and stay within ${card.traceToleranceKm} km of it.` : "")
      : card.pinRadiusKm ? `Place a pin in the middle of it. A pin within ${card.pinRadiusKm} km of the centre counts.`
      : card.kind === "range" ? "Place a pin on the range. A pin within 25 km of it counts."
      : "Place a pin on the map. Drag the pin to adjust your answer.",
    check:card.trace ? "Check line" : "Check pin",
  }),
  identify:card => ({prompt:highlighted[card.kind] ?? "Name the highlighted place", instructions:typeName, placeholder:"Place name"}),
  capital:() => ({prompt:"Name the capital", instructions:typeName, placeholder:"Capital"}),
  fromCapital:() => ({prompt:"Which place has this capital?", instructions:typeName, placeholder:"Place name"}),
  flag:card => ({prompt:`Choose the flag of ${card.name}`, instructions:"Select a flag, then check your answer."}),
  fromFlag:() => ({prompt:"Which place uses this flag?", instructions:typeName, placeholder:"Place name"}),
  term:() => ({prompt:"What is the word?", placeholder:"Word"}),
  define:() => ({prompt:"Which definition fits?"}),
  population:() => ({prompt:"About how many people lived here?",
    instructions:"An estimate within 25% counts. You can enter 250k or 1.5 million.", placeholder:"Population"}),
  outline:() => ({prompt:"Which country is this?", placeholder:"Country name"}),
  countries:card => card.kind === "river"
    ? {prompt:`Which countries does the ${card.name} flow through?`,
      instructions:"Tap every country it flows through or along, then check your answer.", check:"Check countries"}
    : {prompt:`Which countries ${pluralName(card.name) ? "are" : "is"} the ${card.name} in?`,
      instructions:"Tap every country it lies in, then check your answer.", check:"Check countries"},
};

// The words a question shows: its heading, how to answer (null when the question needs no
// help), the label of the typed answer (null when the answer is a pin or a choice) and the
// check button's label. The card carries its mode, kind, name, whether it is a trace and, for a
// large desert, how far from its centre a pin may land.
export function questionWords(card) {
  return {instructions:null, placeholder:null, check:"Check answer", ...questions[card.mode](card)};
}

// The answer's heading and the line under it. capitalAndFlag holds a country's capital and
// flag notes (server/capitals-and-flags.json); population is the population answer, if any.
export function answerWords(mode, place, capitalAndFlag, population) {
  const flagMode = mode === "flag" || mode === "fromFlag";
  return {
    title:population ? `About ${population.label} people` : mode === "capital" ? capitalAndFlag.capital : place.name,
    note:(capitalAndFlag && (flagMode ? capitalAndFlag.flag_similarity : capitalAndFlag.capital_info)) || null,
    flag:(flagMode && capitalAndFlag?.flag) || null,
  };
}

// The words of a question that highlights a country on the map and asks its name, which
// the continent game asks too.
export const nameCountry = questionWords({mode:"identify", kind:"country"});
// The words of the US states game's question, which highlights a state and asks its name.
export const nameState = questionWords({mode:"identify", kind:"usState"});

// The map games, in the order the games pages list them. The US states game leaves out Alaska
// and Hawaii.
export const games = [
  {id:"continents", name:"Countries by continent"},
  {id:"states", name:`Contiguous ${kindName("usState", "many")}`},
  {id:"deserts", name:kindName("desert", "many")},
  {id:"ranges", name:kindName("range", "many")},
];
export const gameName = id => games.find(game => game.id === id).name;

// Everything above that a list or label shows, for the apps' labels.json.
export const labels = {modes, decks, modeNames, kinds, ratingQuestion, ratings, ratingOffers, ratingButtons, nameCountry, nameState, games};
