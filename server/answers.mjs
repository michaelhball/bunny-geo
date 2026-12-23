// Grades an answer to a card: a typed name, a chosen flag or definition, a population
// estimate, a river trace, a map pin or the countries a desert, river or range lies in.
import {booleanPointInPolygon} from "@turf/boolean-point-in-polygon";
import capitalsAndFlags from "./capitals-and-flags.json" with {type:"json"};
import {distance, distanceToRing, eastOf, traceToleranceKm, validateGeometry} from "./geometry.mjs";
import {areaKm2} from "./lake-area.mjs";
import {namesPlace, normalizePlaceName as normalize, normalizeTerm} from "./place-names.mjs";
import {checkPopulation} from "./population.mjs";

// Keeps the one field that carries a submitted answer: a reveal, typed text, a drawn line in one
// path or in several strokes, tapped countries or a pin.
export const submittedAnswer = answer => answer.reveal === true ? {reveal:true}
  : typeof answer.text === "string" ? {text:answer.text}
  : Array.isArray(answer.paths) ? {paths:answer.paths}
  : Array.isArray(answer.path) ? {path:answer.path}
  : Array.isArray(answer.countries) ? {countries:answer.countries} : {point:answer.point};

// A countries card: right when the tapped countries include every country the place lies in and
// no country outside it. A country that holds a sliver of the place, listed in
// acceptedCountries, may be tapped or left out. Missing and extra give the ids that went wrong.
// The result repeats the tapped ids, so an app can colour the map from the result alone.
function checkCountries(p, answer) {
  // Android 0.0.23 and older answer a card mode they do not know with typed text.
  if (typeof answer?.text === "string")
    return {correct:null, message:"This version of the app cannot tap countries. Compare the answer and rate your recall."};
  const tapped = answer?.countries;
  if (!Array.isArray(tapped) || !tapped.length || tapped.length > 100 ||
      tapped.some(id => typeof id !== "string" || id.length > 100) || new Set(tapped).size !== tapped.length)
    throw Error("Tap the countries on the map.");
  const required = p.countries ?? [], accepted = p.acceptedCountries ?? [];
  const allowed = new Set([...required, ...accepted]);
  const missing = required.filter(id => !tapped.includes(id)), extra = tapped.filter(id => !allowed.has(id));
  return {correct:!missing.length && !extra.length, countries:{required, accepted, tapped, missing, extra}};
}

// A traced line counts when it covers this share of the river and this share of the line lies
// near the river.
export const traceShare = 0.75;

// Points every stepKm along a line, from its first point to its last. Each step between two points
// runs the short way round, also across 180°, as the maps draw it.
function alongLine(line, stepKm) {
  const points = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], east = eastOf(a[0], b[0]), parts = Math.max(1, Math.ceil(distance(a, b) / stepKm));
    for (let k = 1; k <= parts; k++) points.push([eastOf(0, a[0] + east * k / parts), a[1] + (b[1] - a[1]) * k / parts]);
  }
  return points;
}

// The stretches of a run of points where the test fails, each widened by one point on either side
// so that it joins the stretches around it. Coordinates are rounded to 0.001°.
function failingStretches(points, passes) {
  const stretches = [];
  let open = null;
  points.forEach((q, i) => {
    if (!passes[i]) {
      if (!open) stretches.push(open = i ? [points[i - 1]] : []);
      open.push(q);
    } else if (open) { open.push(q); open = null; }
  });
  return stretches.filter(s => s.length > 1).map(s => s.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]));
}

// A drawn line, in one or more strokes, each of points joined by straight lines, compared with a
// river. The line counts when it covers traceShare of the river's length and traceShare of its
// own length lies within the tolerance. The result gives both shares and, for the map, the
// stretches of the line that lie too far away ("off") and the stretches of the river the line
// does not cover ("missed").
function checkTrace(p, strokes) {
  validateGeometry({type:"MultiLineString", coordinates:strokes});
  if (strokes.reduce((points, stroke) => points + stroke.length, 0) > 1000) throw Error("Invalid line.");
  const lines = p.geometry.coordinates, toleranceKm = traceToleranceKm(p.geometry);
  const riverKm = lines.reduce((sum, line) => sum + line.slice(1).reduce((km, q, i) => km + distance(line[i], q), 0), 0);
  const step = Math.max(0.5, riverKm / 400);
  const drawn = strokes.map(stroke => alongLine(stroke, step)), river = lines.map(line => alongLine(line, step));
  const drawnNear = drawn.map(points => points.map(q => lines.some(line => distanceToRing(q, line) <= toleranceKm)));
  const riverNear = river.map(points => points.map(q => strokes.some(stroke => distanceToRing(q, stroke) <= toleranceKm)));
  const share = flags => flags.filter(Boolean).length / flags.length;
  const covered = Math.round(share(riverNear.flat()) * 100), onRiver = Math.round(share(drawnNear.flat()) * 100);
  const correct = covered >= traceShare * 100 && onRiver >= traceShare * 100;
  const shares = `Your line covers ${covered}% of the ${p.name}. ${onRiver}% of your line is within ${toleranceKm} km of it.`;
  return {
    correct,
    message: correct ? `That’s right. ${shares}` : `${shares} Each needs ${traceShare * 100}%.`,
    trace:{toleranceKm, covered, onRiver, off:drawn.flatMap((points, i) => failingStretches(points, drawnNear[i])),
      missed:river.flatMap((points, i) => failingStretches(points, riverNear[i]))},
  };
}

// A line drawn along a range counts when rangeInside of it lies inside the range's outline, or
// within rangeMarginKm of it, and it runs along rangeAlong of the range's middle line (its
// crest). A point of the middle line counts when a part of the line that close to the range passes
// within the range's mean width of it, and at least 50 km. The range instructions in card-modes.mjs
// repeat both shares and the margin. The result gives both shares and, for the map, the stretches
// of the line too far from the range ("off"), the stretches of the middle line the line does not
// run along ("missed"), and the middle line.
export const rangeInside = 0.7, rangeAlong = 0.75;
export const rangeMarginKm = 25;

function checkRangeLine(p, strokes) {
  validateGeometry({type:"MultiLineString", coordinates:strokes});
  if (strokes.reduce((points, stroke) => points + stroke.length, 0) > 1000) throw Error("Invalid line.");
  const lines = p.crest.coordinates;
  const lineKm = lines.reduce((sum, line) => sum + line.slice(1).reduce((km, q, i) => km + distance(line[i], q), 0), 0);
  const step = Math.max(0.5, lineKm / 400), reachKm = Math.max(50, areaKm2(p.geometry) / lineKm);
  const polygons = p.geometry.type === "MultiPolygon" ? p.geometry.coordinates : [p.geometry.coordinates];
  const inRange = q => booleanPointInPolygon(q, p.geometry) || polygons.some(rings => rings.some(ring => distanceToRing(q, ring) <= rangeMarginKm));
  const drawn = strokes.map(stroke => alongLine(stroke, step)), middle = lines.map(line => alongLine(line, step));
  const drawnInside = drawn.map(points => points.map(inRange));
  const inside = drawn.flatMap((points, i) => points.filter((_, k) => drawnInside[i][k]));
  const middleNear = middle.map(points => points.map(q => inside.some(d => distance(q, d) <= reachKm)));
  const share = flags => flags.filter(Boolean).length / flags.length;
  const along = Math.round(share(middleNear.flat()) * 100), within = Math.round(share(drawnInside.flat()) * 100);
  const correct = along >= rangeAlong * 100 && within >= rangeInside * 100;
  const shares = `Your line runs along ${along}% of the ${p.name}, and ${within}% of it lies inside the range or within ${rangeMarginKm} km of it.`;
  return {
    correct,
    message: correct ? `That’s right. ${shares}`
      : `${shares} Those need to be at least ${rangeAlong * 100}% and ${rangeInside * 100}%.`,
    trace:{covered:along, onRiver:within, off:drawn.flatMap((points, i) => failingStretches(points, drawnInside[i])),
      missed:middle.flatMap((points, i) => failingStretches(points, middleNear[i])), crest:lines},
  };
}

export function matchesPlaceName(place, text) {
  if (place.kind !== "vocabulary") return namesPlace(place, text);
  const guess = normalizeTerm(text);
  return [place.name, ...place.aliases].some(name => normalizeTerm(name) === guess);
}

export function checkAnswer(p, mode, answer) {
  if (answer?.reveal)
    return {
      correct: false,
      revealed: true,
      message: "Answer revealed.",
    };
  if (mode === "population") return checkPopulation(p, answer);
  if (mode === "countries") return checkCountries(p, answer);
  if (mode !== "locate") {
    if (typeof answer?.text !== "string" || !answer.text.trim())
      throw Error("Enter a name, or reveal the answer.");
    const cityList = value => value.split(",").map(normalize).sort().join(",");
    const correct = mode === "define" ? answer.text === p.info : mode === "capital" ? cityList(capitalsAndFlags[p.id].capital) === cityList(answer.text)
      : mode === "flag" ? answer.text === p.id
      : matchesPlaceName(p, answer.text);
    return {
      correct,
      // The message repeats a wrong typed answer, since the apps do not show the answer field
      // after a check.
      message: correct ? "That’s right."
        : mode === "flag" ? "That is not the flag. The right one is shown."
        : `Your answer was “${answer.text.trim()}”.`,
    };
  }
  if (p.geometry.type === "MultiLineString" || p.crest) {
    const strokes = Array.isArray(answer?.paths) ? answer.paths : [answer?.path];
    return p.crest ? checkRangeLine(p, strokes) : checkTrace(p, strokes);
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
  const polygons = p.geometry.type === "MultiPolygon" ? p.geometry.coordinates : [p.geometry.coordinates];
  // A pin on a range counts inside its outline or within rangeMarginKm of it, as a line does.
  if (p.kind === "range") {
    const km = booleanPointInPolygon(point, p.geometry) ? 0
      : Math.min(...polygons.flatMap(rings => rings.map(ring => distanceToRing(point, ring))));
    const correct = km <= rangeMarginKm;
    return {
      correct,
      distanceKm: Math.round(km),
      message: correct ? "That’s the right place."
        : `Your pin was ${Math.round(km)} km from the ${p.name}. Within ${rangeMarginKm} km counts.`,
    };
  }
  let correct = booleanPointInPolygon(point, p.geometry);
  // Small places accept a pin within 3 km of any coast or boundary, as the study screen says.
  if (!correct && p.small)
    correct = polygons.some((poly) => poly.some((ring) => distanceToRing(point, ring) <= 3));
  return {
    correct,
    message: correct
      ? "That’s the right place."
      : "Your pin is outside the mapped area. Take a look at the highlighted answer.",
  };
}
