// Grades an answer to a card: a typed name, a chosen flag or definition, a population
// estimate, a river trace or a map pin.
import {booleanPointInPolygon} from "@turf/boolean-point-in-polygon";
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import {distance, distanceToRing, validateGeometry} from "./geometry.mjs";
import {normalizePlaceName as normalize, normalizeTerm} from "./place-names.mjs";
import {checkPopulation} from "./population.mjs";
function lakeName(value) {
  const name = value.trim().replace(/^the\s+/i, "");
  return normalize(name.replace(/^lake\s+|\s+lake$/gi, ""));
}

// Keeps the one field that carries a submitted answer: a reveal, typed text, a traced path or a pin.
export const submittedAnswer = answer => answer.reveal === true ? {reveal:true}
  : typeof answer.text === "string" ? {text:answer.text}
  : Array.isArray(answer.path) ? {path:answer.path} : {point:answer.point};

export function matchesPlaceName(place, text) {
  const normalizeName = place.kind === "vocabulary" ? normalizeTerm : normalize;
  const guess = normalizeName(text);
  const lake = place.kind === "lake" && lakeName(text);
  return [place.name, ...place.aliases].some(name =>
    normalizeName(name) === guess || (lake && lakeName(name) === lake));
}

export function checkAnswer(p, mode, answer) {
  if (answer?.reveal)
    return {
      correct: false,
      revealed: true,
      message: "Answer revealed. Use Again if you did not recall it.",
    };
  if (mode === "population") return checkPopulation(p, answer);
  if (mode !== "locate") {
    if (typeof answer?.text !== "string" || !answer.text.trim())
      throw Error("Enter a name, or reveal the answer.");
    const cityList = value => value.split(",").map(normalize).sort().join(",");
    const correct = mode === "define" ? answer.text === p.info : mode === "capital" ? cityList(capitalsAndFlags[p.id].capital) === cityList(answer.text)
      : mode === "flag" ? answer.text === p.id
      : matchesPlaceName(p, answer.text);
    return {
      correct,
      message: correct
        ? "That’s right."
        : "Compare your answer below. You can still rate your recall if it was a spelling variation.",
    };
  }
  if (p.geometry.type === "MultiLineString") {
    validateGeometry({type:"MultiLineString", coordinates:[answer?.path]});
    return {correct:null, message:"Compare your trace with the river and rate your recall."};
  }
  const point = answer?.point;
  if (
    !Array.isArray(point) ||
    point.length !== 2 ||
    point.some((x) => !Number.isFinite(x)) ||
    Math.abs(point[0]) > 180 ||
    Math.abs(point[1]) > 90
  )
    throw Error("Select a location on the map.");
  // A large desert takes a pin near its middle: within pinRadiusKm of its centre.
  if (p.pinRadiusKm && p.center) {
    const km = distance(point, p.center);
    return {
      correct: km <= p.pinRadiusKm,
      distanceKm: Math.round(km),
      message: `Your pin was ${Math.round(km)} km from the centre of ${p.name}. Within ${p.pinRadiusKm} km counts.`,
    };
  }
  if (p.kind === "city" && p.geometry.type === "Point") {
    const km = distance(point, p.geometry.coordinates);
    return { correct:km <= 25, message:`Your pin was ${Math.round(km)} km from the city center (25 km tolerance).` };
  }
  if (p.approximate || p.geometry.type === "Point")
    return {
      correct: null,
      message:
        "This location has an approximate study marker. Compare your pin and rate your recall.",
    };
  let correct = booleanPointInPolygon(point, p.geometry);
  // Small places accept a pin within 3 km of any coast or boundary, as the study screen says.
  if (!correct && p.small) {
    const polys =
      p.geometry.type === "MultiPolygon"
        ? p.geometry.coordinates
        : [p.geometry.coordinates];
    correct = polys.some((poly) => poly.some((ring) => distanceToRing(point, ring) <= 3));
  }
  return {
    correct,
    message: correct
      ? "That’s the right place."
      : "Your pin is outside the mapped area. Take a look at the highlighted answer.",
  };
}
