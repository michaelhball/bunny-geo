// Map answers: pins against outlines, and the outlines of the bundled seas, regions and continents.
import test from "node:test";
import assert from "node:assert/strict";
import { checkAnswer, rangeAlong, rangeInside, rangeMarginKm } from "../server/answers.mjs";
import { questionWords } from "../server/card-modes.mjs";
import { simplifiedGeometry, validateGeometry } from "../server/geometry.mjs";
import { atlas, square, openCollection } from "./fixtures/collection.mjs";

test("a traced line counts when it covers most of the river and stays near it", () => {
  // A straight river 1,112 km long, so a line may stray 135 km from it.
  const river = {name:"Test", geometry:{type:"MultiLineString", coordinates:[[[0, 0], [10, 0]]]}};
  const trace = path => checkAnswer(river, "locate", {path});
  const close = trace([[0, 0.1], [10, 0.1]]);
  assert.equal(close.correct, true);
  assert.deepEqual([close.trace.toleranceKm, close.trace.covered, close.trace.onRiver, close.trace.off, close.trace.missed], [135, 100, 100, [], []]);
  assert.equal(close.message, "That’s right. Your line covers 100% of the Test. 100% of your line is within 135 km of it.");
  // Half the river: the rest of it comes back as one missed stretch.
  const half = trace([[0, 0], [5, 0]]);
  assert.equal(half.correct, false);
  assert.ok(half.trace.covered > 55 && half.trace.covered < 70, half.trace.covered);
  assert.equal(half.trace.missed.length, 1);
  assert.ok(half.trace.missed[0][0][0] > 5 && half.trace.missed[0].at(-1)[0] === 10);
  assert.match(half.message, / Each needs 75%\.$/);
  // A detour 5° off the river covers all of it but strays for about 40% of its own length.
  const detour = trace([[0, 0], [5, 0], [5, 5], [5, 0], [10, 0]]);
  assert.equal(detour.trace.covered, 100);
  assert.ok(detour.trace.onRiver < 75, detour.trace.onRiver);
  assert.equal(detour.correct, false);
  assert.equal(detour.trace.off.length, 1);
  // Two strokes drawn in either order count as two lines, with no line joining them.
  const strokes = checkAnswer(river, "locate", {paths:[[[5, 0], [10, 0]], [[0, 0.2], [5.2, 0.2]]]});
  assert.deepEqual([strokes.correct, strokes.trace.covered, strokes.trace.onRiver], [true, 100, 100]);
  assert.throws(() => checkAnswer(river, "locate", {paths:[[[0, 0]]]}), /Invalid line/);
  // A parallel line 2° away covers none of it.
  assert.deepEqual([trace([[0, 2], [10, 2]]).trace.covered, trace([[0, 2], [10, 2]]).trace.onRiver], [0, 0]);
  assert.throws(() => trace([[0, 0]]), /Invalid line/);
});

test("a line drawn along a range counts when it runs along most of the range and stays inside it or within 25 km of it", () => {
  // A range 1,112 km long and 111 km wide, with its middle line along the equator.
  const range = {name:"Test Range", geometry:{type:"Polygon", coordinates:[[[0, -0.5], [10, -0.5], [10, 0.5], [0, 0.5], [0, -0.5]]]},
    crest:{type:"MultiLineString", coordinates:[[[0.2, 0], [9.8, 0]]]}};
  const line = path => checkAnswer(range, "locate", {path});
  const middle = line([[0.2, 0], [9.8, 0]]);
  assert.deepEqual([middle.correct, middle.trace.covered, middle.trace.onRiver, middle.trace.off, middle.trace.missed], [true, 100, 100, [], []]);
  assert.deepEqual(middle.trace.crest, range.crest.coordinates);
  assert.equal(middle.message, "That’s right. Your line runs along 100% of the Test Range, and 100% of it lies inside the range or within 25 km of it.");
  // A line near one edge still lies inside the range and runs along all of it.
  assert.equal(line([[0.3, 0.4], [9.7, 0.4]]).correct, true);
  // Half the range: the rest of the middle line comes back as one missed stretch.
  const half = line([[0.2, 0], [5, 0]]);
  assert.deepEqual([half.correct, half.trace.onRiver, half.trace.missed.length], [false, 100, 1]);
  assert.ok(half.trace.covered < 75, half.trace.covered);
  assert.match(half.message, / Those need to be at least 75% and 70%\.$/);
  // A line that turns off the range for its last quarter runs along most of it but leaves it.
  const veers = line([[0.2, 0], [7.5, 0], [10, 4]]);
  assert.equal(veers.correct, false);
  assert.ok(veers.trace.covered >= 75 && veers.trace.onRiver < 70, `${veers.trace.covered} ${veers.trace.onRiver}`);
  assert.equal(veers.trace.off.length, 1);
  // A parallel line 22 km outside the range is close enough to count.
  assert.deepEqual([line([[0.2, 0.7], [9.8, 0.7]]).correct, line([[0.2, 0.7], [9.8, 0.7]]).trace.off], [true, []]);
  // A line with a short detour, a quarter of its length outside the range, counts.
  const detour = line([[0.2, 0], [5, 0], [5, 2.5], [5.2, 0], [9.8, 0]]);
  assert.ok(detour.correct && detour.trace.onRiver >= 70 && detour.trace.onRiver < 80, detour.trace.onRiver);
  // A parallel line 55 km outside the range is too far from it and runs along none of it.
  assert.deepEqual([line([[0.2, 1], [9.8, 1]]).trace.covered, line([[0.2, 1], [9.8, 1]]).trace.onRiver], [0, 0]);
  assert.throws(() => line([[0, 0]]), /Invalid line/);
  // The card's instructions give the same two shares and the same margin.
  const instructions = questionWords({mode:"locate", kind:"range", trace:true, name:"Test Range"}).instructions;
  assert.match(instructions, new RegExp(`run along ${rangeAlong * 100}% of the range, with ${rangeInside * 100}% of the line inside the range or within ${rangeMarginKm} km of it\\.$`));
});

test("a pin on a range counts inside its outline or within 25 km of it", () => {
  // A range 111 km long and 22 km wide along the equator.
  const range = {name:"Test Range", kind:"range", geometry:{type:"Polygon", coordinates:[[[0, 0], [1, 0], [1, 0.2], [0, 0.2], [0, 0]]]}};
  const pin = point => checkAnswer(range, "locate", {point});
  assert.deepEqual(pin([0.5, 0.1]), {correct:true, distanceKm:0, message:"That’s the right place."});
  assert.deepEqual([pin([0.5, 0.3]).correct, pin([0.5, 0.3]).distanceKm], [true, 11]);
  assert.deepEqual(pin([0.5, 0.6]), {correct:false, distanceKm:44, message:"Your pin was 44 km from the Test Range. Within 25 km counts."});
  // The card's instructions give the same margin.
  assert.equal(questionWords({mode:"locate", kind:"range", name:"Test Range"}).instructions,
    `Place a pin on the range. A pin within ${rangeMarginKm} km of it counts.`);
});

test("a range line across 180° is measured the short way round, as the maps draw it", () => {
  // A range from 170°E to 170°W along the equator, its outline and middle line split at 180°.
  const range = {name:"Date Line Range", geometry:{type:"MultiPolygon", coordinates:[
    [[[170, -0.5], [180, -0.5], [180, 0.5], [170, 0.5], [170, -0.5]]],
    [[[-180, -0.5], [-170, -0.5], [-170, 0.5], [-180, 0.5], [-180, -0.5]]]]},
    crest:{type:"MultiLineString", coordinates:[[[170.2, 0], [180, 0]], [[-180, 0], [-170.2, 0]]]}};
  const line = path => checkAnswer(range, "locate", {path});
  // Two points either side of 180° join across it, and the line runs along the whole range.
  const across = line([[170.2, 0], [-170.2, 0]]);
  assert.deepEqual([across.correct, across.trace.covered, across.trace.onRiver], [true, 100, 100]);
  // A line on the far side of the world at the same latitude lies outside the range.
  assert.deepEqual([line([[-5, 0.3], [5, 0.3]]).trace.onRiver, line([[-5, 0.3], [5, 0.3]]).correct], [0, false]);
});

test("a locate result reuses an offline outline only while its card version matches", () => {
  const {store:s} = openCollection(1);
  try {
    s.setSettings({modes:["locate"]});
    const q = s.question({offline:true});
    const answer = {point:[5,5]};
    const options = {checkId:"pin", questionGeometryVersion:q.card.version};
    assert.deepEqual(q.offlinePlace.geometry,square);
    assert.deepEqual(s.upcoming(q.token,"session",0,true), {prompts:[],pinGeometry:{version:q.card.version,geometry:square}});
    assert.deepEqual(s.check(q.token,answer,{checkId:"pin"}).place.geometry,square);
    const cached = s.check(q.token,answer,options);
    assert.equal(cached.correct,true);
    assert.equal(cached.reuseQuestionGeometry,true);
    assert.equal(cached.place.geometry,undefined);
    const replacement = {type:"Point",coordinates:[5,5]};
    s.updatePlace("alpha",{geometry:replacement});
    assert.deepEqual(s.upcoming(q.token,"session",0,true), {prompts:[]});
    const edited = s.check(q.token,answer,options);
    assert.equal(edited.reuseQuestionGeometry,undefined);
    assert.deepEqual(edited.place.geometry,replacement);
  } finally { s.db.close(); }
});

test("misplaced pins respect polygon boundaries, holes and edits to disjoint islands", () => {
  const {store:s} = openCollection(2);
  try {
    const square = (x,y,w) => [[x,y],[x+w,y],[x+w,y+w],[x,y+w],[x,y]];
    s.updatePlace("bravo",{geometry:{type:"MultiPolygon",coordinates:[
      [square(40,40,8),square(42,42,2)], [square(-170,30,2)],
    ]}});
    const q=s.question({practice:true,placeId:"alpha",mode:"locate"});
    const at = point => s.check(q.token,{point}).message.includes("bravo");
    assert.ok(at([40,40]));
    assert.ok(at([-169,31]));
    assert.equal(at([43,43]),false);
    assert.equal(at([-160,31]),false);
    s.updatePlace("bravo",{geometry:{type:"Polygon",coordinates:[square(-160,30,2)]}});
    assert.equal(at([-169,31]),false);
    assert.ok(at([-159,31]));
  } finally { s.db.close(); }
});

test("batch pin outlines use the exact current versions without starting or checking a card", () => {
  const {store:s} = openCollection();
  try {
    s.setSettings({modes:["locate"]});
    const q=s.question(), batch=s.upcoming(q.token,"session");
    const cards=batch.map(({card}) => ({id:card.id,version:card.version}));
    assert.equal(cards.length,4);
    const edited = s.getCard(cards[0].id);
    s.updatePlace(edited.place_id,{geometry:{type:"Point",coordinates:[1,2]}});
    const outlines = s.pinOutlines(cards);
    assert.deepEqual(outlines, cards.slice(1).map(card => ({...card,geometry:square})));
    assert.deepEqual(s.pinOutlines([{id:"missing:locate",version:0}]),[]);
    assert.throws(() => s.pinOutlines([...cards,cards[0]]), /up to four/);
    assert.equal(s.studyLog({}).total,1);
    assert.equal(s.stats().reviews,0);
  } finally {s.db.close();}
});

test("all bundled places have usable geometry and unique independent IDs", () => {
  assert.equal(atlas.length, 321);
  assert.equal(new Set(atlas.map((p) => p.id)).size, atlas.length);
  for (const p of atlas) validateGeometry(p.geometry);
  assert.deepEqual(atlas.filter(p => p.approximate).map(p => p.id), ["bering-strait"]);
});

test("Celtic Sea grades the sea area, excluding land and adjoining waters", () => {
  const sea = atlas.find(p => p.id === "celtic-sea");
  for (const point of [[-7.5,50], [-10.8,50.4], [-7,48.25]])
    assert.equal(checkAnswer(sea, "locate", {point}).correct, true, String(point));
  for (const point of [
    [-8.47,51.90], [-5.07,50.27], [-4.49,48.39], // Cork, Truro, Brest
    [-5.086,48.464], // Ushant, an island inside the sea
    [-5,53.35], [-3.6,51.2], [-2.2,49.7], [-5,46], // Irish Sea, Bristol Channel, English Channel, Biscay
  ]) assert.equal(checkAnswer(sea, "locate", {point}).correct, false, String(point));
});

test("Oceania covers its land and intervening ocean on both sides of the date line", () => {
  const p = atlas.find((p) => p.id === "oceania");
  assert.equal(p.geometry.type, "MultiPolygon");
  assert.equal(p.approximate, false);
  for (const [point, expected] of [
    [[134, -25], true], // Australia
    [[115.86, -31.95], true], // Perth
    [[147.33, -42.88], true], // Tasmania
    [[174.78, -41.29], true], // Wellington
    [[168.35, -46.41], true], // Southern New Zealand
    [[162, -32.5], true], // Tasman Sea, east of Australia
    [[147.18, -9.48], true], // Papua New Guinea
    [[171.38, 7.09], true], // Marshall Islands
    [[-157.86, 21.31], true], // Hawaii
    [[-149.56, -17.55], true], // Tahiti
    [[-109.35, -27.12], true], // Easter Island
    [[179.9, -20], true], [[-179.9, -20], true], // Date-line seam
    [[106.85, -6.2], false], // Jakarta
    [[120.98, 14.6], false], // Manila
    [[139.69, 35.68], false], // Tokyo
    [[-70.67, -33.45], false], // Chile
    [[0, 0], false], // No accidental polygon across the rest of the world
    [[125.5, -9], false], [[121.5, -8.6], false], // Timor, Flores
    [[128, 1], false], [[129.5, -3.1], false], [[131.3, -7.6], false], // Halmahera, Seram, Tanimbar
    [[-177.37, 28.2], true], [[166.1, -50.7], true], [[158.9, -54.6], true], // Midway, Auckland Islands, Macquarie
  ]) assert.equal(checkAnswer(p, "locate", { point }).correct, expected, point.join(","));
});

test("Pacific regions cover their own islands and meet halfway between neighbours", () => {
  const regions = ["melanesia", "micronesia", "polynesia"].map(id => atlas.find(p => p.id === id));
  for (const [point, expected] of [
    [[147.18, -9.48], "melanesia"], [[140.7, -2.5], "melanesia"], [[134.4, -6.2], "melanesia"], // Port Moresby, Jayapura, Aru
    [[142.22, -10.58], "melanesia"], [[178.44, -18.14], "melanesia"], [[-178.8, -18], "melanesia"], // Torres Strait, Suva, Lau
    [[177.07, -12.5], "melanesia"], [[166.44, -22.27], "melanesia"], // Rotuma, Nouméa
    [[134.48, 7.34], "micronesia"], [[144.79, 13.44], "micronesia"], [[173, 1.45], "micronesia"], // Palau, Guam, Tarawa
    [[166.93, -0.53], "micronesia"], [[166.63, 19.3], "micronesia"], // Nauru, Wake
    [[-157.86, 21.31], "polynesia"], [[-178.3, 28.4], "polynesia"], [[-149.56, -17.55], "polynesia"], // Honolulu, Kure, Tahiti
    [[174.78, -41.29], "polynesia"], [[169.15, -52.55], "polynesia"], [[-176.5, -44], "polynesia"], // Wellington, Campbell, Chatham
    [[179.2, -8.52], "polynesia"], [[-176.2, -13.3], "polynesia"], [[-157.4, 1.87], "polynesia"], // Funafuti, Wallis, Kiritimati
    [[-109.37, -27.12], "polynesia"], [[-105.36, -26.47], "polynesia"], // Easter Island, Sala y Gómez
    [[128, 1], null], [[129.5, -3.1], null], [[132.7, -5.6], null], [[125.5, -9], null], // Halmahera, Seram, Kai, Timor
    [[167.95, -29.03], null], [[151.2, -33.87], null], [[-109.21, 10.3], null], // Norfolk, Sydney, Clipperton
  ]) {
    const found = regions.filter(p => checkAnswer(p, "locate", {point}).correct).map(p => p.id);
    assert.deepEqual(found, expected ? [expected] : [], point.join(","));
  }
});

test("continents cover their islands and Central America, and Scandinavia is Denmark, Norway, and Sweden", () => {
  const places = ["europe", "asia", "africa", "north-america", "south-america", "scandinavia"].map(id => atlas.find(p => p.id === id));
  for (const [point, expected] of [
    [[-0.13, 51.51], ["europe"]], [[-7.94, 53.42], ["europe"]], [[-19, 64.7], ["europe"]], // London, Athlone, inland Iceland
    [[16, 78.6], ["europe"]], [[-25.5, 37.78], ["europe"]], [[55, 73.5], ["europe"]], // Spitsbergen, São Miguel, Novaya Zemlya
    [[12.08, 55.64], ["europe", "scandinavia"]], [[10.75, 59.91], ["europe", "scandinavia"]], [[17.64, 59.86], ["europe", "scandinavia"]], // Roskilde, Oslo, Uppsala
    [[25.73, 66.5], ["europe"]], [[23.76, 61.5], ["europe"]], // Rovaniemi and Tampere lie outside Scandinavia
    [[107.6, -6.9], ["asia"]], [[121, 15.5], ["asia"]], [[80.63, 7.29], ["asia"]], // Bandung, Luzon, Kandy
    [[142.73, 46.96], ["asia"]], [[125.9, -8.8], ["asia"]], [[33.36, 35.17], ["asia"]], // Sakhalin, Timor-Leste, Nicosia
    [[47.52, -18.91], ["africa"]], [[-15.6, 27.95], ["africa"]], [[-23.6, 15.05], ["africa"]], // Antananarivo, Gran Canaria, Santiago (Cape Verde)
    [[-90.51, 14.63], ["north-america"]], [[-80.4, 8.4], ["north-america"]], [[-79, 22], ["north-america"]], // Guatemala City, Panama, Cuba
    [[-89.62, 20.97], ["north-america"]], [[-92.6, 16.7], ["north-america"]], [[-49.5, -1], ["south-america"]], // Mérida, Chiapas, Marajó
    [[-77.3, 18.15], ["north-america"]], [[-61.3, 10.45], ["north-america"]], [[-166.6, 53.85], ["north-america"]], // Jamaica, Trinidad, Unalaska
    [[-58.8, -51.7], ["south-america"]], [[-91.1, -0.8], ["south-america"]], // East Falkland, Isabela (Galápagos)
    [[147.18, -9.48], []], [[140.7, -2.5], []], [[-157.86, 21.31], []], // Port Moresby, Jayapura, and Honolulu stay in Oceania
  ]) {
    const found = places.filter(p => checkAnswer(p, "locate", {point}).correct).map(p => p.id);
    assert.deepEqual(found, expected, point.join(","));
  }
});

test("Denmark Strait covers the water between the IHO limit and Bjargtangar", () => {
  const strait = atlas.find(p => p.id === "denmark-strait");
  for (const [point, expected] of [
    [[-27, 67], true], [[-25.5, 66.6], true], [[-31.5, 67.9], true], // Mid-strait and both sides
    [[-27, 68.3], false], // Greenland Sea, north of Straumnes to Cape Nansen
    [[-28, 65.5], false], // Irminger Sea, south of the Bjargtangar line
    [[-22.5, 66.2], false], [[-30, 69.5], false], // Iceland and Greenland
  ]) assert.equal(checkAnswer(strait, "locate", {point}).correct, expected, point.join(","));
});

test("Balkan Peninsula is a regional outline and accepts its common name", () => {
  const p = atlas.find((p) => p.id === "balkan-peninsula");
  assert.equal(p.geometry.type, "MultiPolygon");
  assert.equal(p.approximate, false);
  assert.equal(p.small, false);
  assert.equal(checkAnswer(p, "identify", { text: "Balkans" }).correct, true);
  assert.equal(checkAnswer(p, "identify", { text: "Bulgaria" }).correct, false);
  for (const [point, expected] of [
    [[23.32, 42.7], true], // Sofia
    [[20.46, 44.7], true], // Serbia, south of Belgrade
    [[19.82, 41.33], true], // Tirana
    [[23.73, 37.98], true], // Athens
    [[26.55, 41.67], true], // Edirne, European Turkey
    [[26.1, 44.43], false], // Bucharest, north of the Danube
    [[32.85, 39.93], false], // Ankara, outside the peninsula
    [[12.5, 41.9], false], // Rome
  ]) assert.equal(checkAnswer(p, "locate", { point }).correct, expected, point.join(","));
});

test("representative map matches include constituent countries, territories, islands, water, and the date line", () => {
  const samples = [
    ["England", [-1, 52], true],
    ["England", [-4, 57], false],
    ["United Kingdom", [-4, 57], true],
    ["Serbia", [19.83, 45.27], true],
    ["Belgium", [4.35, 50.85], true],
    ["Bosnia and Herzegovina", [17.19, 44.77], true],
    ["Bali", [115.2, -8.4], true],
    ["Java", [110, -7], true],
    ["Hispaniola", [-72.34, 18.55], true], // Port-au-Prince, Haiti
    ["Hispaniola", [-69.92, 18.49], true], // Santo Domingo, Dominican Republic
    ["Hispaniola", [-72.81, 20.06], false], // Tortuga, offshore Haiti
    ["Hispaniola", [-68.70, 18.15], false], // Saona, offshore Dominican Republic
    ["French Guiana", [-53, 4], true],
    ["Mediterranean Sea", [12, 35], true],
    ["Mediterranean Sea", [12.5, 41.9], false],
    ["Pacific Ocean", [-150, 0], true],
    ["Pacific Ocean", [160, 0], true],
    ["North America", [-100, 40], true],
  ];
  for (const [name, point, expected] of samples)
    assert.equal(
      checkAnswer(
        atlas.find((p) => p.name === name),
        "locate",
        { point },
      ).correct,
      expected,
      name,
    );
});

test("a simplified outline keeps closed rings near the original and drops tiny pieces", () => {
  // A wavy square of 400 points and a dot of an island beside it.
  const wave = Array.from({length:400}, (_, i) => {
    const t = i / 400, side = Math.floor(t * 4), f = t * 4 - side, bump = 0.001 * Math.sin(i);
    return [[f, bump], [1 + bump, f], [1 - f, 1 + bump], [bump, 1 - f]][side];
  });
  const geometry = {type:"MultiPolygon", coordinates:[
    [[...wave, wave[0]]],
    [[[2, 2], [2.001, 2], [2.001, 2.001], [2, 2]]],
  ]};
  const simple = simplifiedGeometry(geometry, 0.01);
  validateGeometry(simple);
  assert.equal(simple.coordinates.length, 1);
  const [ring] = simple.coordinates[0];
  assert.ok(ring.length >= 5 && ring.length < 20, `${ring.length} points`);
  assert.deepEqual(ring[0], ring.at(-1));
  for (const corner of [[0, 0], [1, 0], [1, 1], [0, 1]])
    assert.ok(ring.some(([x, y]) => Math.hypot(x - corner[0], y - corner[1]) < 0.01), String(corner));
});

test("a wrong typed answer repeats what the player typed, since the apps hide the answer field", () => {
  const place = {id:"chad", name:"Chad", aliases:[], kind:"country", geometry:square};
  assert.equal(checkAnswer(place, "identify", {text:" Niger "}).message, "Your answer was “Niger”.");
  assert.equal(checkAnswer(place, "identify", {text:"chad"}).message, "That’s right.");
});
