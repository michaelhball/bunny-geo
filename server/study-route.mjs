import {studyDay} from "./study-day.mjs";

// A card with the study day its review falls on, in the account's time zone. held, from the
// store's heldSiblings, moves a card the queue holds back today to the next study day.
function cardResponse(card, zone, held) {
  let dueDay = card.state === 2 ? studyDay(new Date(card.due), zone) : null;
  if (card.state && held?.places.has(card.place_id) && !held.cards.has(card.id) && (!dueDay || dueDay < held.next))
    dueDay = held.next;
  return {...card, dueDay};
}

function confirmPrompt(prompt, preparedToken) {
  if (prompt?.card?.geometry && prompt.token === preparedToken)
    return {...prompt, card:{...prompt.card, geometry:undefined}, reusePreparedGeometry:true};
  return prompt;
}

export function studyRoute(store, url, m, input, environment = {storage:"local"}) {
  const zone = () => store.settings().timeZone;
  const p = url.pathname;
  if (p === "/api/lake-review" && m === "GET") return store.lakeReview();
  if (p === "/api/health" && m === "GET")
    return {
      ok: true,
      app: "bunny-geo",
      version: 1,
      ...store.health(),
    };
  if (p === "/api/study/overview" && m === "GET") {
    const regions = new Set(store.placeIndex().filter(p => !p.archived && !["population","vocabulary"].includes(p.kind)).map(p => p.region));
    return {...environment, stats:store.stats(), settings:store.settings(), regions:[...regions].sort()};
  }
  if (p === "/api/browse" && m === "GET") {
    const places = store.places().filter(p => !p.archived && !["population","vocabulary"].includes(p.kind))
      .map(({id,name,kind,region,aliases}) => ({id,name,kind,region,aliases}));
    const held = store.heldSiblings();
    const cards = store.db.prepare("SELECT id,place_id,mode,suspended,state,due FROM cards").all()
      .map(card => cardResponse({...card, suspended:!!card.suspended}, zone(), held));
    return {places,cards};
  }
  if (p === "/api/stats" && m === "GET") return store.stats();
  if (p === "/api/analytics" && m === "GET")
    return store.analytics({
      from: url.searchParams.get("from") || undefined,
      to: url.searchParams.get("to") || undefined,
      cardId: url.searchParams.get("cardId") || undefined,
    });
  if (p === "/api/settings") {
    if (m === "GET") return store.settings();
    if (m === "PATCH") return store.setSettings(input);
    throw Object.assign(Error("Method not allowed"), {status:405});
  }
  if (p === "/api/continent-game" && m === "GET") {
    const regions = store.continents.regions();
    if (!url.searchParams.has("region")) return regions;
    const region = regions.find(r => r.id === url.searchParams.get("region")) ?? regions[0];
    return {regions, region, game:store.continents.open(region.id)};
  }
  const game = p.match(/^\/api\/continent-game\/([a-z]+)(?:\/(answer|restart|remaining))?$/);
  if (game) {
    if (m === "GET" && !game[2]) return store.continents.open(game[1]);
    if (m === "GET" && game[2] === "remaining") return store.continents.remaining(game[1]);
    if (m === "POST" && (game[2] === "answer" || game[2] === "restart")) return store.continents[game[2]](game[1], input);
  }
  // The deserts and mountain ranges games.
  const placeGame = p.match(/^\/api\/(desert|range)-game(?:\/(answer|restart))?$/);
  if (placeGame) {
    const game = placeGame[1] === "desert" ? store.deserts : store.ranges;
    if (!placeGame[2] && m === "GET") return game.open();
    if (placeGame[2] && m === "POST") return game[placeGame[2]](input);
  }
  if (p === "/api/state-game" && m === "GET") return store.states.open();
  if (p === "/api/state-game/remaining" && m === "GET") return store.states.remaining();
  const state = p.match(/^\/api\/state-game\/(answer|restart)$/);
  if (state && m === "POST") return store.states[state[1]](input);
  // The country outlines game: the regions, or one region's round, then its answers and restarts.
  if (p === "/api/outline-game" && m === "GET") {
    const regions = store.outlines.regions();
    if (!url.searchParams.has("region")) return regions;
    const region = regions.find(r => r.id === url.searchParams.get("region")) ?? regions[0];
    return {regions, region, game:store.outlines.open(region.id)};
  }
  const outline = p.match(/^\/api\/outline-game\/([a-z]+)\/(answer|restart)$/);
  if (outline && m === "POST") return store.outlines[outline[2]](outline[1], input);
  if (p === "/api/populations" && m === "GET") return store.populations();
  if (p === "/api/vocabulary" && m === "GET") return store.vocabulary();
  if (p === "/api/places" && m === "GET")
    return store
      .places()
      .filter(
        (p) => url.searchParams.get("archived") === "true" || !p.archived,
      )
      .map(({ geometry, ...p }) =>
        url.searchParams.get("geometry") === "true" ? { ...p, geometry } : p,
      );
  const pm = p.match(/^\/api\/places\/([\w-]+)$/);
  if (pm) {
    const id = pm[1];
    if (m === "GET") return store.place(id);
  }
  if (p === "/api/cards" && m === "GET") {
    const held = store.heldSiblings();
    return store
      .cards()
      .filter(
        (c) =>
          !url.searchParams.get("placeId") ||
          c.place_id === url.searchParams.get("placeId"),
      )
      .map(card => cardResponse(card, zone(), held));
  }
  const cm = p.match(/^\/api\/cards\/([^/]+)$/);
  if (cm) {
    const id = decodeURIComponent(cm[1]);
    if (m === "GET") return cardResponse(store.getCard(id), zone(), store.heldSiblings());
    if (m === "PATCH") return cardResponse(store.updateCard(id, input), zone(), store.heldSiblings());
  }
  if (p === "/api/queue" && m === "GET") {
    const q = store.queue();
    return {
      ...q,
      next: q.next ? { id: q.next.id, mode: q.next.mode } : null,
    };
  }
  if (p === "/api/study/offline/exchange" && m === "POST") return store.exchangeOffline(input);
  if (p === "/api/study/offline/pack" && m === "POST") return store.offlinePack(input.shuffle);
  if (p === "/api/study/offline/review" && m === "POST") return store.syncOffline(input);
  if (p === "/api/study/upcoming" && m === "POST")
    return store.upcoming(input.token, input.shuffle, input.limit, input.includePinGeometry === true, input.heldTokens, input.startKey);
  if (p === "/api/study/pin-outlines" && m === "POST")
    return store.pinOutlines(input.cards);
  if (p === "/api/study/opening" && m === "POST") return store.previewOpening(input);
  if (p === "/api/study/next" && m === "POST")
    return confirmPrompt(store.question(input), input.preparedToken);
  if (p === "/api/study/check" && m === "POST")
    return store.check(input.token, input.answer, input);
  if (p === "/api/study/rate" && m === "POST") {
    const saved = input.nextShuffle === undefined
      ? store.review(input.token, input.rating)
      : store.advance(input.token, input.rating, input.nextShuffle, input.offline);
    if (saved.next) saved.next = confirmPrompt(saved.next, input.preparedToken);
    return saved.card ? { ...saved, card: cardResponse(saved.card, zone()) } : saved;
  }
  if (p === "/api/study/log" && m === "GET")
    return store.studyLog({
      cardId: url.searchParams.get("cardId") || undefined,
      limit: Number(url.searchParams.get("limit") || 100),
      offset: Number(url.searchParams.get("offset") || 0),
      includePractice: url.searchParams.get("includePractice") === "true",
    });
  if (p === "/api/reviews" && m === "GET") return store.history();
  if (p === "/api/reviews/undo" && m === "POST") return store.undo();
}
