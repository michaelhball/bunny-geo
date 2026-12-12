// Match complete words so an English spelling rule cannot change part of a proper name.
const regionalSpellings = new Map([
  ["centre", "center"], ["centres", "centers"],
  ["colour", "color"], ["colours", "colors"],
  ["grey", "gray"],
  ["harbour", "harbor"], ["harbours", "harbors"],
  ["metre", "meter"], ["metres", "meters"],
  ["kilometre", "kilometer"], ["kilometres", "kilometers"],
  ["sulphur", "sulfur"],
  ["theatre", "theater"], ["theatres", "theaters"],
]);

export const normalizePlaceName = (s) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/^the\s+/, "")
    .replace(/\brepublic\s+of\s+the\b/g, "republic of")
    .replace(/\b[a-z]+\b/g, word => regionalSpellings.get(word) ?? word)
    .replaceAll("&", "and")
    .replace(/[^a-z0-9]/g, "");

// A typed name may add or leave off the word a kind of place carries, at the end or, for lakes
// and rivers, at the start: "Victoria" for Lake Victoria, "Sahara Desert" for the Sahara, "Gobi"
// for the Gobi Desert, "River Thames", "the Mediterranean", "Andes Mountains".
const kindWords = {
  lake: /^lake\s+|\s+(lake|sea)$/gi,
  water: /\s+(sea|ocean)$/i,
  desert: /\s+desert$/i,
  river: /^river\s+|\s+river$/gi,
  range: /\s+(mountains|mountain range|range)$/i,
};

// The name without its kind's word, normalized, or null for a kind without one.
function bareName(kind, text) {
  const words = kindWords[kind];
  return words ? normalizePlaceName(text.trim().replace(/^the\s+/i, "").replace(words, "")) : null;
}

// Whether a typed text names the place: its name or an alias, with or without its kind's word.
export function namesPlace(place, text) {
  const guess = normalizePlaceName(text), bare = bareName(place.kind, text);
  return [place.name, ...place.aliases].some(name =>
    normalizePlaceName(name) === guess || (bare !== null && bareName(place.kind, name) === bare));
}

// Vocabulary variants apply to terms. Savannah, for example, is also a city name.
const termSpellings = new Map([
  ["dike", "dyke"], ["fiord", "fjord"], ["savannah", "savanna"], ["veldt", "veld"],
]);

export function normalizeTerm(text) {
  const term = normalizePlaceName(text);
  return termSpellings.get(term) ?? term;
}

// Count inserting, deleting, replacing, or swapping adjacent letters as one edit.
function closeSpelling(guess, name) {
  const limit = name.length >= 8 ? 2 : 1;
  if (name.length < 4 || Math.abs(guess.length - name.length) > limit) return false;
  let previous = Array.from({length:name.length+1}, (_,i)=>i);
  let older = previous;
  for (let i=1; i<=guess.length; i++) {
    const row = [i];
    for (let j=1; j<=name.length; j++) {
      row[j] = Math.min(previous[j]+1, row[j-1]+1, previous[j-1]+Number(guess[i-1]!==name[j-1]));
      if (i>1 && j>1 && guess[i-1]===name[j-2] && guess[i-2]===name[j-1]) {
        row[j] = Math.min(row[j], older[j-2]+1);
      }
    }
    older=previous;
    previous=row;
  }
  return previous[name.length] <= limit;
}

export function placeSpellingHint(text, target, otherPlaces) {
  if (text.length > 160) return false;
  const guess = normalizePlaceName(text);
  const bare = bareName(target.kind, text);
  if (guess.length < 3 || ![target.name,...target.aliases].some(n=>closeSpelling(guess,normalizePlaceName(n)) ||
    (bare !== null && closeSpelling(bare,bareName(target.kind,n))))) return false;
  return !otherPlaces().some(p => p.id !== target.id && namesPlace(p, text));
}
