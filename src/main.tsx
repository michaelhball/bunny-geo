import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Check,
  SpellCheck,
  X,
  Search,
  Pause,
  Play,
  SlidersHorizontal,
  MapPin,
  ExternalLink,
  CheckCircle2,
} from "lucide-react";
import cityCountries from "./cityCountries.json";
import { ContinentGame } from "./ContinentGame";
import { CountryOutline } from "./CountryOutline";
import { DismissKeyboard, StudyLayout, usePhonePortrait, useTabletOrientation } from "./StudyLayout";
import { Atlas } from "./Map";
import { useUpcomingStudy } from "./useUpcomingStudy";
import { gatedFetch } from "./signInGate";
import { Statistics } from "./Statistics";
import "./style.css";
let studyAccount: string | null = null;
let previewAccounts = false;
async function api(route: string, method = "GET", data?: any, signal?: AbortSignal) {
  const r = await gatedFetch("/api" + route, {
    method, signal,
    ...(["/study/opening","/study/upcoming","/study/pin-outlines"].includes(route) && {priority:"low" as const}),
    ...(route === "/study/rate" && {keepalive:true}),
    headers: { "Content-Type": "application/json", ...(studyAccount && {"X-Bunny-Geo-Account":studyAccount}) },
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
  // A gateway in front of the server can answer with a page instead of JSON.
  const result = await r.json().catch(() => {
    throw Object.assign(Error("The server could not be reached. Try again."), {status:r.status, retry:true});
  });
  if (!r.ok) throw Object.assign(Error(result.error || "Request failed."), {status:r.status, retry:result.retry});
  const account = r.headers.get("X-Bunny-Geo-Account");
  if (studyAccount && account !== studyAccount) throw Error("Your signed-in account changed. Reload this page.");
  if (account) studyAccount = account;
  if (route === "/study/overview") previewAccounts = r.headers.get("X-Bunny-Geo-Preview") === "accounts";
  return result;
}
// The original unscoped keys belong to the owner on this origin.
function ratingPrefix() {
  return studyAccount && studyAccount !== "owner"
    ? "bunny-geo.account." + studyAccount + ".pending-rating." : "bunny-geo.pending-rating.";
}
function pendingStore() {
  try { return window.localStorage; } catch { return undefined; }
}
function rememberRating(token:string, rating:number) {
  try {
    const store = pendingStore(), key = ratingPrefix() + token;
    const existing = Number(store?.getItem(key));
    if ([1,2,3,4].includes(existing)) return existing;
    store?.setItem(key, String(rating));
  } catch { /* Storage restrictions still allow an online, acknowledged rating. */ }
  return rating;
}
function forgetRating(token:string) {
  try { pendingStore()?.removeItem(ratingPrefix() + token); } catch { /* Online save has completed. */ }
}
async function recoverRatings() {
  const store = pendingStore();
  if (!store) return 0;
  let count = 0;
  const pendingPrefix = ratingPrefix();
  for (const key of Object.keys(store).filter(key => key.startsWith(pendingPrefix))) {
    const token = key.slice(pendingPrefix.length), rating = Number(store.getItem(key));
    // Another tab can receive its acknowledgement while this tab is opening.
    if (!rating) continue;
    try {
      await api("/study/rate", "POST", {token,rating});
      count++;
    } catch (error:any) {
      // Keep the rating unless the server says sending it again can never succeed.
      if (error.retry === false) forgetRating(token);
      throw error;
    }
    forgetRating(token);
  }
  return count;
}
const reviewShuffle = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
const modeNames: Record<string,string> = {
  locate: "Place → map", identify: "Map → place", capital: "Place → capital",
  outline:"Outline → country", population:"City → population", term:"Definition → word", define:"Word → definition",
  fromCapital: "Capital → place", flag: "Place → flag", fromFlag: "Flag → place",
};
const mapModes = ["locate", "identify"];
const mapDeck = {id: "geography", name: "Geography", modes: mapModes};
const vocabularyModes = ["term", "define"];
const studyDecks = [
  { id: "outlines", name: "Country outlines", modes: ["outline"] },
  { id: "flags", name: "Flags", modes: ["flag", "fromFlag"] },
  { id: "capitals", name: "Capitals", modes: ["capital", "fromCapital"] },
  { id: "populations", name: "City populations", modes: ["population"] },
  { id: "vocabulary", name: "Geography vocabulary", modes: vocabularyModes },
];
const kindNames: any = {
  country: "Country",
  territory: "Territory / island",
  water: "Oceans, seas & gulfs",
  lake: "Inland lakes",
  river:"River", range:"Mountain range", desert:"Desert",
  region: "Region / continent", usState: "US state",
  canadaProvince: "Canadian province / territory", australiaState: "Australian state / territory",
};
const countryNames = new Intl.DisplayNames(["en"], {type:"region"});
const cityOptions = cityCountries.map(code=>({code,name:countryNames.of(code) || code})).sort((a,b)=>a.name.localeCompare(b.name));
const states = ["New", "Learning", "Review", "Relearning"];
function interval({ seconds, days }: { seconds: number; days: number | null }) {
  if (days !== null) return `${days} day${days === 1 ? "" : "s"}`;
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${Math.round(seconds / 3600)} hr`;
}
function plain(s: string) {
  return s.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&");
}
const pagePaths: Record<string, string> = {
  study: "/", browse: "/browse", settings: "/settings", stats: "/stats", games: "/games", continents: "/games/continents",
};

function currentTab() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/statistics") return "stats";
  if (path === "/study/continents") return "continents";
  return Object.keys(pagePaths).find(tab => pagePaths[tab] === path) ?? "study";
}

function subscribeNavigation(update: () => void) {
  window.addEventListener("popstate", update);
  return () => window.removeEventListener("popstate", update);
}

function navigate(tab: string) {
  const path = pagePaths[tab];
  if (!path || location.pathname === path) return;
  history.pushState(null, "", path);
  window.dispatchEvent(new Event("popstate"));
}

function LocalAccountControls() {
  const [available, setAvailable] = useState(previewAccounts);
  const [signOutError, setSignOutError] = useState("");
  useEffect(() => {
    // Let an existing preview opened before capability headers finish its session.
    if (previewAccounts || location.port !== "4392") return;
    const controller = new AbortController();
    // The local chooser advertises its session actions as HTML forms.
    // A regular server may return the SPA shell for this URL.
    fetch("/preview/accounts", {signal:controller.signal, cache:"no-store"})
      .then(async response => {
        if (!response.ok || response.redirected) return;
        const doc = new DOMParser().parseFromString(await response.text(),"text/html");
        if (!controller.signal.aborted) setAvailable(!!doc.querySelector('form[method="post"][action="/preview/sign-out"]'));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!available) return null;
  return <section className="settings-section">
    <h2>Local test account</h2>
    <div className="account-actions">
      <a className="secondary" href="/preview/accounts">Switch account</a>
      <button className="secondary" onClick={async () => {
        try {
          // A native form from the app's no-referrer page sends an opaque Origin.
          const response = await fetch("/preview/sign-out", {method:"POST",referrerPolicy:"same-origin"});
          if (!response.ok) throw Error();
          location.replace("/preview/accounts");
        } catch { setSignOutError("Could not sign out. Try again."); }
      }}>Sign out</button>
    </div>
    {signOutError && <p role="alert">{signOutError}</p>}
  </section>;
}

function App() {
  const tab = useSyncExternalStore(subscribeNavigation, currentTab);
  const tabletOrientation = useTabletOrientation();
  const phonePortrait = usePhonePortrait();
  const [bottomInLandscape, setBottomInLandscape] = useState(() => {
    try { return localStorage.getItem("bunnygeo.landscapeDock") !== "side"; } catch { return true; }
  });
  const section = tab === "continents" ? "games" : tab;
  const [storage, setStorage] = useState<"local" | "cloud" | "test" | null>(null);
  const [linkedSignIn, setLinkedSignIn] = useState(false);
  const [stats, setStats] = useState<any>(null),
    [settings, setSettings] = useState<any>(null),
    [regions, setRegions] = useState<string[]>([]),
    [places, setPlaces] = useState<any[]>([]),
    [cards, setCards] = useState<any[]>([]);
  const [savedQuestion, setQuestion] = useState<any>(null),
    [savedResult, setResult] = useState<any>(null),
    [trace, setTrace] = useState<number[][]>([]),
    [point, setPoint] = useState<number[] | null>(null),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [prepared, setPrepared] = useState<any>(null);
  const [openFact, setOpenFact] = useState<any>(null);
  const [savingRating, setSavingRating] = useState(0);
  const question = prepared ?? savedQuestion;
  const result = prepared ? null : savedResult;
  const enterRatesGood = result?.correct === true && !result.revealed && !result.selfGrade;
  const [search, setSearch] = useState(""),
    [kind, setKind] = useState("all"),
    [selected, setSelected] = useState<any>(null);
  const lock = useRef(false);
  async function refresh() {
    const overview = await api("/study/overview");
    setStorage(overview.storage);
    setLinkedSignIn(overview.linkedSignIn === true);
    setStats(overview.stats);
    setSettings(overview.settings);
    setRegions(overview.regions);
  }
  const [catalogRevision, setCatalogRevision] = useState(0);
  const [catalogStatus, setCatalogStatus] = useState("loading");
  useEffect(() => {
    if (tab !== "browse") return;
    let active = true;
    setCatalogStatus("loading");
    api("/browse").then(catalog => {
      if (!active) return;
      setPlaces(catalog.places);
      setCards(catalog.cards);
      setCatalogStatus("ready");
    }).catch(e => {
      if (active) { setCatalogStatus("error"); setError(e.message); }
    });
    return () => { active = false; };
  }, [tab, catalogRevision]);
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function connect() {
    await refresh();
    if (await recoverRatings()) {
      await refresh();
      setNotice("Your pending ratings are saved.");
    }
  }
  useEffect(() => {
    run(connect);
  }, []);
  useEffect(() => {
    if (!stats?.nextDayAt) return;
    const boundary = +new Date(stats.nextDayAt);
    let timer: ReturnType<typeof setTimeout>;
    const rollover = () => {
      if (Date.now() < boundary) return;
      if (lock.current) {
        timer = setTimeout(rollover, 1000);
        return;
      }
      run(async () => {
        await refresh();
        if (question && !question.card) setQuestion(null);
      });
    };
    timer = setTimeout(rollover, Math.max(0, boundary - Date.now()) + 100);
    window.addEventListener("focus", rollover);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", rollover);
    };
  }, [stats?.nextDayAt, question]);
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(t);
  }, [notice]);
  useEffect(() => {
    if (tab !== "study" || question?.card || !question?.nextLearningAt) return;
    const ms = Math.max(
      1000,
      new Date(question.nextLearningAt).getTime() - Date.now(),
    );
    const t = setTimeout(
      () => {
        run(async () => {
          setQuestion(await api("/study/next", "POST", { shuffle: reviewShuffle }));
          await refresh();
        });
      },
      Math.min(ms, 60000),
    );
    return () => clearTimeout(t);
  }, [question, tab]);
  async function next() {
    const q = await api("/study/next", "POST", { shuffle: reviewShuffle });
    showQuestion(q);
    navigate("study");
  }
  function showQuestion(q: any) {
    setQuestion(q);
    setResult(null);
    setPoint(null);
    setTrace([]);
    setText("");
  }
  const totalDue = stats ? stats.counts.new + stats.counts.review + stats.counts.learning : 0;
  const [opening, setOpening] = useState<{key:string; prompt:any} | null>(null);
  const openingRequest = useRef<AbortController | null>(null);
  useEffect(() => {
    setOpening(null);
    if (tab !== "study" || savedQuestion || !totalDue) return;
    const request = new AbortController();
    openingRequest.current = request;
    const key = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,"0")).join("");
    api("/study/opening","POST",{startKey:key,shuffle:reviewShuffle},request.signal).then(prompt => {
      if (!request.signal.aborted && prompt.card) setOpening({key,prompt});
    }).catch(() => { /* Start can always issue a fresh scheduled question. */ });
    return () => { request.abort(); openingRequest.current = null; };
  }, [tab, savedQuestion, stats]);
  const upcoming = useUpcomingStudy(tab === "study", savedQuestion ?? opening?.prompt, reviewShuffle, api, opening?.key);
  function acceptQuestion(actual:any, preview?:any) {
    if (preview && preview.token === actual.token) {
      if (actual.reusePreparedGeometry) actual.card.geometry = preview.card.geometry;
      setQuestion(actual);
      setResult(null);
    } else {
      showQuestion(actual);
      if (preview) setNotice("The study queue changed. Showing the current question.");
    }
  }
  const start = () => run(async () => {
    if (!opening) {
      openingRequest.current?.abort();
      await next();
      return;
    }
    setText(""); setTrace([]); setPoint(null);
    setPrepared(opening.prompt);
    try {
      const actual = await api("/study/next","POST", {
        startKey:opening.key, shuffle:reviewShuffle, preparedToken:opening.prompt.token,
      });
      acceptQuestion(actual, opening.prompt);
    } finally { setPrepared(null); }
  });
  const hasAnswer = question?.card?.mode === "locate"
    ? question.card.trace ? trace.length >= 2 : Boolean(point)
    : Boolean(text.trim());
  const [heldAnswer, setHeldAnswer] = useState<{token:string; send:()=>Promise<void>} | null>(null);
  const checkLocked = !!heldAnswer || (busy && !prepared);
  function check(reveal = false) {
    if (checkLocked) return;
    const send = async () => {
      const cached = upcoming.prompts.get(question.token);
      const geometry = question.card.mode === "locate" ? upcoming.outlineForCheck(question.token) : question.card.geometry;
      const checked = await api("/study/check", "POST", {
        token: question.token, previewShuffle: reviewShuffle, preparedToken:cached?.token,
        ...(geometry && {questionGeometryVersion:question.card.version}),
        answer: reveal ? {reveal:true} : question.card.mode === "locate"
          ? question.card.trace ? {path:trace} : {point} : {text},
      });
      if (cached && checked.preparedToken === cached.token) checked.prepared = cached;
      if (checked.reuseQuestionGeometry) checked.place.geometry = geometry;
      setResult(checked);
    };
    if (prepared) setHeldAnswer(current => current ?? {token:question.token, send});
    else run(send);
  }
  useEffect(() => {
    if (!heldAnswer || (busy && tab === "study")) return;
    setHeldAnswer(null);
    if (question?.token === heldAnswer.token && !result && tab === "study") run(heldAnswer.send);
  }, [heldAnswer,busy,question?.token,result,tab]);
  const rate = (rating: number) =>
    run(async () => {
      const preview = result.prepared;
      const submitted = rememberRating(question.token, rating);
      setSavingRating(submitted);
      if (preview) { setPrepared(preview); setText(""); setTrace([]); setPoint(null); }
      try {
        const saved = await api("/study/rate", "POST", {
          token: question.token, rating:submitted, nextShuffle: reviewShuffle, preparedToken:preview?.token,
        });
        forgetRating(question.token);
        if (saved.next && saved.stats) {
          acceptQuestion(saved.next, preview);
          setStats(saved.stats);
        } else {
          await next();
          setStats(await api("/stats"));
        }
      } catch (e:any) {
        if (e.retry === false) forgetRating(question.token);
        setText(text); setTrace(trace); setPoint(point);
        throw e;
      } finally {
        setPrepared(null);
        setSavingRating(0);
      }
    });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (tab !== "study" || !question?.card || e.defaultPrevented || e.isComposing) return;
      if (e.key === "Enter" && e.repeat) {
        e.preventDefault();
        return;
      }
      if (
        (e.target as HTMLElement).matches("input,textarea,select") ||
        checkLocked || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey
      )
        return;
      if (result && ["1", "2", "3", "4"].includes(e.key)) {
        e.preventDefault();
        rate(Number(e.key));
      } else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button,a,[role=button],[contenteditable=true]")) {
        if (result && !enterRatesGood) return;
        e.preventDefault();
        if (enterRatesGood) rate(3);
        else check(!hasAnswer);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tab, busy, checkLocked, question, result, point, text, trace, hasAnswer, enterRatesGood]);
  const openPlace = (id: string) =>
    run(async () => {
      setSelected(await api("/places/" + id));
      navigate("browse");
    });
  const saveSettings = (patch: any) =>
    run(async () => {
      setSettings(await api("/settings", "PATCH", patch));
      await refresh();
      setQuestion(null);
      setResult(null);
      setNotice("Settings saved.");
    });
  const pausePlace = (p: any, pause: boolean) =>
    run(async () => {
      for (const c of cards.filter((c) => c.place_id === p.id))
        await api("/cards/" + c.id, "PATCH", { suspended: pause });
      setCatalogRevision(n => n + 1);
      await refresh();
      setNotice(pause ? "Place paused." : "Place resumed.");
    });
  const cardsByPlace = useMemo(() => {
    const byPlace = new Map<string,any[]>();
    for (const card of cards) {
      if (!byPlace.has(card.place_id)) byPlace.set(card.place_id, []);
      byPlace.get(card.place_id)!.push(card);
    }
    return byPlace;
  }, [cards]);
  const filtered = useMemo(() => places
    .filter(
      (p) =>
        (kind === "all" || p.kind === kind ||
          (kind === "usState" && p.kind === "territory" && ["alaska","hawaii"].includes(p.id))) &&
        [p.name, ...p.aliases].some((s) =>
          s.toLowerCase().includes(search.toLowerCase()),
        ),
    )
    .sort((a, b) => a.name.localeCompare(b.name)), [places, kind, search]);
  const selectedCityCountries: string[] = settings?.cityCountries ?? (settings?.cityCountry ? [settings.cityCountry] : []);
  const enabledDecks = studyDecks.filter(deck => deck.modes.some(mode => settings?.modes.includes(mode)));
  const activeSubject = studyDecks.find(deck => deck.id === settings?.activeDeck);
  const vocabularyDeck = activeSubject?.id === "vocabulary";
  const placeCardCount = useMemo(() => cards.filter(c => c.mode !== "population" && !vocabularyModes.includes(c.mode)).length, [cards]);
  const populationQuestion = question?.card?.mode === "population";
  const pinQuestion = question?.card?.mode === "locate" && !question.card.trace;
  const answerLabel = populationQuestion ? "Population" : question?.card?.mode === "term" ? "Word"
    : question?.card?.mode === "outline" ? "Country name" : question?.card?.mode === "capital" ? "Capital" : "Place name";
  const tabletDocked = tabletOrientation === "portrait" || (tabletOrientation === "landscape" && bottomInLandscape);
  const dockCheckLabel = question?.card?.mode === "locate" ? (question.card.trace ? "Check trace" : "Check pin") : "Check answer";
  const populationSource = result?.population && <a href={result.population.source} target="_blank" rel="noreferrer">
    {result.population.year} population source
  </a>;
  const factSource = result?.placeFact && <a href={result.placeFact.source} target="_blank" rel="noreferrer">Source</a>;
  // A phone shows the four ratings in full. The place fact opens over them on request.
  const factBehindButton = phonePortrait && !!result?.placeFact;
  const factOpen = factBehindButton && openFact === result;
  const flagChoices = question?.card?.mode === "flag" && !result && <div className="flag-choices">
    {question.card.choices.map((choice:any, index:number) => <button key={choice.id}
      aria-label={`Flag ${index+1}`} aria-pressed={text===choice.id} disabled={checkLocked} onClick={() => setText(choice.id)}>
      <img src={choice.flag} alt="" /></button>)}
  </div>;
  const geometry =
    tab === "study"
      ? result?.place.geometry || question?.card?.geometry
      : selected?.geometry;
  const center =
    tab === "study"
      ? result?.place.center || question?.card?.center
      : selected?.center;
  return (
    <div className="app">
      <header>
        <a
          className="brand"
          href="/"
          onClick={(e) => {
            e.preventDefault();
            navigate("study");
          }}
        >
          <img src="/favicon.svg?v=earth" width={30} height={30} alt="" />
          <span>bunnygeo</span>
        </a>
        <nav aria-label="Main navigation">
          {["study", "browse", "games", "stats", "settings"].map((t) => (
            <button
              key={t}
              aria-current={section === t ? "page" : undefined}
              className={section === t ? "active" : ""}
              onClick={() => {
                navigate(t);
                setError("");
              }}
            >
              {t}
            </button>
          ))}
        </nav>
        {storage && <div className="local" title={storage === "test" && linkedSignIn ? "Reviews are saved in the separate test database." : storage === "test" ? "Sample progress resets when the test service restarts." : storage === "cloud" ? "Reviews sync with your signed-in phone." : "Reviews are saved on this computer."}>
          <i />
          {storage === "test" && linkedSignIn ? "Sign-in test" : storage === "test" ? "Sign-in test · temporary data" : storage === "cloud" ? "Cloud sync" : "Local only"}
        </div>}
      </header>
      {error && (
        <div className="banner error" role="alert">
          {error}
          <button aria-label="Dismiss error" onClick={() => setError("")}>
            <X size={16} />
          </button>
        </div>
      )}
      {notice && (
        <div className="toast" role="status">
          <Check size={16} />
          {notice}
        </div>
      )}
      {!stats ? (
        <main className="loading">
          {error ? (
            <button className="primary" onClick={() => run(connect)}>
              Retry connection
            </button>
          ) : (
            "Loading…"
          )}
        </main>
      ) : (
        <>
          {tab === "study" && (
            <main className="study-page">
              <h1 className="sr-only">study</h1>
              <StudyLayout docked={tabletDocked}
                mapCard={mapModes.includes(question?.card?.mode)}
                mapAction={question?.card?.mode === "locate" && !result ? {
                  label: question.card.trace ? "Check trace" : "Check pin", enabled: hasAnswer && !checkLocked, submit: () => check()
                } : undefined}>
                {vocabularyDeck && !question?.card ? <div className="fact-display"><a href="/vocabulary.html">Geography vocabulary list</a></div>
                : activeSubject && ["populations", "outlines"].includes(activeSubject.id) && !question?.card ? (
                  <div className="fact-display"><strong>{activeSubject.name}</strong></div>
                ) : question?.card?.mode === "outline" ? (
                  <CountryOutline key={question.token} geometry={question.card.geometry} correct={result?.correct} />
                ) : question?.card && !["locate","identify"].includes(question.card.mode) ? (
                  <div className="fact-display">
                    {populationQuestion ? <>
                      <strong>{question.card.name}</strong>
                      <span>{question.card.country}</span>
                      <small>{question.card.area} · {question.card.year}</small>
                    </> : question.card.mode === "term" ? <p className="word-prompt">{question.card.definition}</p>
                    : question.card.mode === "define" ? <strong>{question.card.name}</strong>
                    : question.card.mode === "flag" && !result ? (tabletDocked ? <strong>{question.card.name}</strong> : flagChoices) : question.card.flag || result?.facts?.flag && question.card.mode === "flag"
                      ? <img className="flag-prompt" src={question.card.flag || result.facts.flag} alt="Flag" />
                      : <strong>{question.card.capital || question.card.name}</strong>}
                    {question.card.hint && <small>{question.card.hint}</small>}
                    {(result?.example || question.card.example) &&
                      <p className="word-example"><em>{result?.example || question.card.example}</em></p>}
                  </div>
                ) : <Atlas
                  geometry={geometry}
                  center={center}
                  point={point}
                  active={
                    !!question?.card && !checkLocked &&
                    !result &&
                    question.card.mode === "locate"
                  }
                  trace={question?.card?.trace ? trace : undefined}
                  onSelect={p => question?.card?.trace ? setTrace(prev => [...prev,p]) : setPoint(p)}
                  name={result?.place.name}
                  kind={question?.card?.kind}
                  small={question?.card?.small}
                  studyBounds={question?.card?.mapBounds}
                  revealed={!!result}
                  correct={result?.correct}
                  resetKey={question?.token || "home"}
                />}
                <aside className="study-panel" id="study-sidebar">
                  <div className="study-status">
                    <span role="status">{heldAnswer ? "Answer queued…" : savingRating ? "Saving rating…" : `${stats.today} reviewed today`}</span>
                    <div className="counts">
                      <span>
                        <i className="dot new" />
                        {question?.counts?.new ?? stats.counts.new} new
                      </span>
                      <span>
                        <i className="dot learning" />
                        {question?.counts?.learning ?? stats.counts.learning}{" "}
                        learning
                      </span>
                      <span>
                        <i className="dot due" />
                        {question?.counts?.review ?? stats.counts.review} due
                      </span>
                    </div>
                    {enabledDecks.length > 0 ? (
                      <label>Study deck <select value={settings.activeDeck} disabled={busy} onChange={e => saveSettings({activeDeck:e.target.value})}>
                        <option value="geography">Geography</option>
                        {enabledDecks.map(deck => <option key={deck.id} value={deck.id}>{deck.name}</option>)}
                      </select></label>
                    ) : null}
                    {tabletOrientation === "landscape" && <button type="button" className="text-button dock-position"
                      onClick={() => {
                        setBottomInLandscape(!bottomInLandscape);
                        try { localStorage.setItem("bunnygeo.landscapeDock", bottomInLandscape ? "side" : "bottom"); }
                        catch { /* The layout choice still applies for this session. */ }
                      }}>
                      {bottomInLandscape ? "Move controls to the side" : "Move controls below map"}
                    </button>}
                  </div>
                  {!question ? (
                    <>
                      <div className="panel-content study-ready">
                        <div className="study-ready-intro">
                          <h2>
                            {totalDue
                              ? "Ready to study"
                              : stats.reviewLimit?.deferred
                                ? "Daily review limit reached"
                                : "Nothing due right now"}
                          </h2>
                          {activeSubject && <p>{activeSubject.name}</p>}
                          {!totalDue && stats.reviewLimit?.deferred > 0 && (
                            <p>{stats.reviewLimit.deferred} reviews are waiting. Continue after 4am, or raise the limit in Settings.</p>
                          )}
                        </div>
                        <div className="session-summary">
                          <div>
                            <span>Reviews and learning</span>
                            <strong>
                              {stats.counts.review + stats.counts.learning}
                            </strong>
                          </div>
                          <div>
                            <span>New cards</span>
                            <strong>{stats.counts.new}</strong>
                          </div>
                        </div>
                        <button
                          className="primary full"
                          disabled={busy || !totalDue}
                          onClick={start}
                        >
                          Start studying <ArrowRight size={17} />
                        </button>
                      </div>
                      <div className="panel-foot">
                        <span>
                          {stats.studyPool && (activeSubject
                            ? `${stats.studyPool.cards} cards in rotation`
                            : `${stats.studyPool.places} places · ${stats.studyPool.cards} cards in rotation`)}
                        </span>
                        <button
                          className="text-button"
                          onClick={() => navigate("settings")}
                        >
                          <SlidersHorizontal size={14} />
                          Study settings
                        </button>
                      </div>
                    </>
                  ) : !question.card ? (
                    <>
                      <div className="panel-content empty-state">
                        <CheckCircle2 size={32} />
                        <h2>
                          {question.nextLearningAt
                            ? "Reviews are scheduled"
                            : question.reviewLimit?.deferred
                              ? "Daily review limit reached"
                            : "Done for now"}
                        </h2>
                        <p>
                          {question.nextLearningAt
                            ? `The next learning card is due at ${new Date(question.nextLearningAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}. This screen will update automatically.`
                            : question.reviewLimit?.deferred
                              ? `${question.reviewLimit.deferred} reviews are waiting. Continue after 4am, or raise the limit in Settings.`
                            : "No more cards are due in your current selection."}
                        </p>
                        <button
                          className="secondary full"
                          onClick={() => {
                            setQuestion(null);
                          }}
                        >
                          Back to study
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="panel-content study-card">
                        <div className="study-copy">
                          <div className="card-meta">
                            <span>{states[question.card.state]}</span>
                            <span>{populationQuestion ? "City population" : question.card.kind === "vocabulary" ? "Vocabulary" : (kindNames[question.card.kind] || "City")}</span>
                          </div>
                          {!result ? (
                            <>
                              <h2>
                                {question.card.mode === "locate"
                                  ? `Find ${question.card.name}`
                                  : question.card.mode === "outline" ? "Which country is this?"
                                  : populationQuestion ? "About how many people lived here?"
                                  : question.card.mode === "term" ? "What is the word?"
                                  : question.card.mode === "define" ? "Which definition fits?"
                                  : question.card.mode === "fromFlag" ? "Which place uses this flag?"
                                  : question.card.mode === "flag" ? `Choose the flag of ${question.card.name}`
                                  : question.card.mode === "capital" ? "Name the capital"
                                  : question.card.mode === "fromCapital" ? "Which place has this capital?"
                                  : question.card.kind === "usState" ? "Name the highlighted US state"
                                  : question.card.kind === "canadaProvince" ? "Name the highlighted province or territory"
                                  : question.card.kind === "australiaState" ? "Name the highlighted state or territory"
                                  : "Name the highlighted place"}
                              </h2>
                              {!vocabularyModes.includes(question.card.mode) && question.card.mode !== "outline" && !(tabletDocked && pinQuestion) && <p className="answer-instructions">
                                {question.card.mode === "locate"
                                  ? question.card.trace ? "Mark successive points along the river, then check your trace." : "Place a pin on the map. Drag the pin to adjust your answer."
                                  : populationQuestion ? "An estimate within 25% counts. You can enter 250k or 1.5 million."
                                  : question.card.mode === "flag" ? "Select a flag, then check your answer." : "Type the name, then check your answer."}
                              </p>}
                              {question.card.approximate && (
                                <p className="small-note">
                                  Approximate region · self-graded
                                </p>
                              )}
                            </>
                          ) : (
                            <>
                              <div
                                className={
                                  "feedback " +
                                  (result.correct === true
                                    ? "correct"
                                    : result.correct === false && !result.spellingHint
                                      ? "incorrect"
                                      : "neutral")
                                }
                              >
                                {result.correct === true ? (
                                  <Check size={18} />
                                ) : result.spellingHint ? (
                                  <SpellCheck size={18} />
                                ) : result.correct === false ? (
                                  <X size={18} />
                                ) : (
                                  <MapPin size={18} />
                                )}
                                <span>
                                  {result.revealed
                                    ? "Answer shown"
                                    : result.correct === true
                                      ? "Correct"
                                      : result.spellingHint
                                        ? "Close spelling"
                                        : result.correct === false
                                          ? "Not quite"
                                          : "Check your answer"}
                                </span>
                              </div>
                              {(() => {
                                const title = <h2>{populationQuestion ? `About ${result.population.label} people` : question.card.mode === "capital" ? result.facts.capital : result.place.name}</h2>;
                                return factBehindButton ? <div className="answer-title">
                                  {title}
                                  <button className="text-button" aria-expanded={factOpen} aria-controls="place-fact"
                                    onClick={() => setOpenFact(factOpen ? null : result)}>{factOpen ? "Hide fact" : "Fact"}</button>
                                </div> : title;
                              })()}
                              {result.facts && <p>{question.card.mode.toLowerCase().includes("flag") ? result.facts.flag_similarity : result.facts.capital_info}</p>}
                              {!["locate","flag"].includes(question.card.mode) && result.correct === false && !result.revealed ? (
                                <p>Your answer was <strong>{text.trim()}</strong>.</p>
                              ) : (
                                <p>{result.message}</p>
                              )}
                              {result.population && (
                                <div className="place-info">
                                  <p>{result.population.cue}</p>
                                  {!tabletDocked && populationSource}
                                </div>
                              )}
                              {result.place.info && (
                                <p className="place-info">
                                  {plain(result.place.info)}
                                </p>
                              )}
                              {result.placeFact && !factBehindButton && (
                                <p className="place-info">
                                  {result.placeFact.text}{" "}
                                  {!tabletDocked && factSource}
                                </p>
                              )}
                            </>
                          )}
                        </div>
                        <div className="study-actions">
                          {!result ? (
                            <>
                              {tabletDocked && !pinQuestion && <div className="answer-label">Your answer</div>}
                              {tabletDocked && flagChoices}
                              {question.card.mode === "define" && <div className="definition-options">
                                {question.card.definitions.map((definition:string) => <label key={definition}>
                                  <input type="radio" disabled={checkLocked} name="definition" checked={text===definition} onChange={()=>setText(definition)} />
                                  {definition}
                                </label>)}
                              </div>}
                              {!["locate","flag","define"].includes(question.card.mode) && (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    check(!hasAnswer);
                                  }}
                                >
                                  <label className="sr-only" htmlFor="answer">
                                    {answerLabel}
                                  </label>
                                  <input
                                    id="answer"
                                    aria-keyshortcuts="T" title="Press T to focus your answer"
                                    enterKeyHint="done" spellCheck={false} autoCorrect="off"
                                    readOnly={checkLocked}
                                    autoFocus={window.matchMedia("(hover: hover) and (pointer: fine)").matches}
                                    autoComplete="off"
                                    placeholder={answerLabel}
                                    value={text}
                                    onChange={(e) => setText(e.target.value)}
                                  />
                                  <DismissKeyboard />
                                </form>
                              )}
                              {question.card.trace && <button disabled={checkLocked || !trace.length} onClick={() => setTrace(t => t.slice(0,-1))}>Undo point ({trace.length})</button>}
                              {pinQuestion && (
                                <div
                                  className={
                                    "selection " + (point ? "chosen" : "")
                                  }
                                >
                                  <MapPin size={17} />
                                  {tabletDocked ? (point ? "Drag to adjust" : "Tap the map to place a pin") : point
                                    ? `${Math.abs(point[1]).toFixed(2)}° ${point[1] >= 0 ? "N" : "S"}, ${Math.abs(point[0]).toFixed(2)}° ${point[0] >= 0 ? "E" : "W"}`
                                    : "No location selected"}
                                </div>
                              )}
                              <button
                                className="primary full"
                                disabled={checkLocked || !hasAnswer}
                                onClick={() => check()}
                              >
                                {tabletDocked ? dockCheckLabel : "Check answer"} {hasAnswer && <span className="shortcut">↵</span>}
                              </button>
                              <button
                                className="text-button reveal"
                                disabled={checkLocked}
                                onClick={() => check(true)}
                              >
                                {tabletDocked ? "Show answer" : <>I don’t know · show answer {!hasAnswer && <span aria-hidden="true">↵</span>}</>}
                              </button>
                            </>
                          ) : (
                            <>
                              <div className="rating-label" id="rating-label">
                                How well did you remember?
                              </div>
                              <div className="rating-area">
                              {factOpen && <p className="place-info fact-over-ratings" id="place-fact"
                                ref={el => el?.scrollIntoView({block: "nearest"})} onClick={e => {
                                if (!(e.target instanceof HTMLAnchorElement)) setOpenFact(null);
                              }}>{result.placeFact.text} {factSource}</p>}
                              <div className="ratings" role="group" aria-labelledby="rating-label">
                                {["Again", "Hard", "Good", "Easy"].map(
                                  (label, i) => (
                                    <button
                                      className={"rate rate-" + i + (savingRating === i + 1 ? " saving" : "")}
                                      disabled={busy}
                                      aria-keyshortcuts={enterRatesGood && i === 2 ? "3 Enter" : String(i + 1)}
                                      key={label}
                                      onClick={() => rate(i + 1)}
                                    >
                                      <span>
                                        {label}
                                        <kbd>{!tabletDocked && enterRatesGood && i === 2 ? "3 / ↵" : i + 1}</kbd>
                                      </span>
                                      <small>
                                        {interval(result.intervals[i])}
                                      </small>
                                    </button>
                                  ),
                                )}
                              </div>
                              </div>
                              {tabletDocked && (populationSource || factSource) &&
                                <div className="answer-sources">{populationSource}{factSource}</div>}
                              <p className="small-note">
                                Use Again for a forgotten answer. Your rating sets
                                the next review.
                              </p>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="panel-foot">
                        <span>
                          {modeNames[question.card.mode]}
                        </span>
                        {question.card.small && (
                          <p>
                            Small islands and places allow clicks within 3 km of
                            the coast or boundary.
                          </p>
                        )}
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() => {
                            setQuestion(null);
                            setResult(null);
                            setPoint(null);
    setTrace([]);
                          }}
                        >
                          End session
                        </button>
                      </div>
                    </>
                  )}
                </aside>
              </StudyLayout>
            </main>
          )}
          {tab === "games" && (
            <main className="games-page">
              <h1 className="sr-only">games</h1>
              <div className="page-content">
              <a className="game-link" href={pagePaths.continents} onClick={e=>{
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();navigate("continents");
              }}>Countries by continent <ArrowRight size={17} aria-hidden="true" /></a>
              </div>
            </main>
          )}
          {tab === "continents" && <ContinentGame api={api} />}
          {tab === "stats" && (
            <Statistics
              api={api}
              studyDay={stats.studyDay}
              studyPool={stats.studyPool}
              reviewCards={stats.learned}
              learningCards={stats.learning}
              onOpenPlace={openPlace}
            />
          )}
          {tab === "browse" && (
            <main className="browse-page">
              <h1 className="sr-only">browse</h1>
              <div className="browse-layout">
                <div className="place-list">
                  <div className="list-filters">
                    <label className="search">
                      <Search size={17} />
                      <input
                        aria-label="Search places"
                        placeholder="Search places"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                    <select
                      aria-label="Filter place type"
                      value={kind}
                      onChange={(e) => setKind(e.target.value)}
                    >
                      <option value="all">All types</option>
                      {Object.entries(kindNames).map(([key, label]) => (
                        <option key={key} value={key}>
                          {String(label)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="list-count">
                    {catalogStatus === "loading" ? "Loading places…" : catalogStatus === "error" ?
                      <button onClick={() => setCatalogRevision(n => n + 1)}>Retry loading places</button> : filtered.length === places.length
                      ? `${places.length} places · ${placeCardCount} cards`
                      : `${filtered.length} of ${places.length} places`}
                  </div>
                  <div className="list-scroll">
                    {filtered.map((p) => {
                      const cs = cardsByPlace.get(p.id) ?? [],
                        paused = cs.every((c) => c.suspended);
                      return (
                        <button
                          className={
                            "place-row " +
                            (selected?.id === p.id ? "selected" : "")
                          }
                          key={p.id}
                          onClick={() => openPlace(p.id)}
                        >
                          <span>
                            {p.name}
                            <small>
                              {kindNames[p.kind] || "City"} · {p.region}
                            </small>
                          </span>
                          <span className="place-status">
                            {paused ? (
                              <Pause size={13} />
                            ) : cs.some((c) => c.state > 0) ? (
                              "Learning"
                            ) : (
                              "New"
                            )}
                          </span>
                        </button>
                      );
                    })}
                    {catalogStatus === "ready" && !filtered.length && (
                      <p className="no-results">No places match this search.</p>
                    )}
                  </div>
                </div>
                <section className="browse-detail">
                      {selected?.kind === "population" ? (
                        <div className="fact-display">
                          <strong>{selected.population.people.toLocaleString("en")}</strong>
                          <span>{selected.population.area} · {selected.population.year}</span>
                          <a href={selected.source} target="_blank" rel="noreferrer">Population source</a>
                        </div>
                      ) : <Atlas
                        geometry={selected?.geometry}
                        center={selected?.center}
                        name={selected?.name}
                        kind={selected?.kind}
                        small={selected?.small}
                        explore
                        resetKey={selected?.id}
                      />}
                      <div className="place-details">
                        {selected ? (
                          <>
                            <div className="detail-heading">
                              <div>
                                <span className="eyebrow">
                                  {kindNames[selected.kind] || "City"} · {selected.region}
                                </span>
                                <h2>{selected.name}</h2>
                              </div>
                            </div>
                            <details key={selected.id}><summary>Details and cards</summary>
                            {selected.info && <p>{plain(selected.info)}</p>}
                            {selected.aliases.length > 0 && (
                              <p className="small-note">
                                Also accepts: {selected.aliases.join(", ")}
                              </p>
                            )}
                            <div className="card-details">
                              {cards
                                .filter((c) => c.place_id === selected.id)
                                .map((c) => (
                                  <div key={c.id}>
                                    <span>
                                      {modeNames[c.mode]}
                                    </span>
                                    <strong>
                                      {c.suspended ? "Paused" : states[c.state]}
                                    </strong>
                                    <span>
                                      {c.state
                                        ? c.dueDay
                                          ? new Date(`${c.dueDay}T12:00:00`).toLocaleDateString()
                                          : new Date(c.due).toLocaleDateString(undefined, { timeZone: stats.timeZone })
                                        : "Not studied"}
                                    </span>
                                  </div>
                                ))}
                            </div>
                            <div className="detail-actions">
                              <button
                                className="secondary"
                                disabled={busy || catalogStatus !== "ready"}
                                onClick={() =>
                                  pausePlace(
                                    selected,
                                    !cards
                                      .filter((c) => c.place_id === selected.id)
                                      .every((c) => c.suspended),
                                  )
                                }
                              >
                                {cards
                                  .filter((c) => c.place_id === selected.id)
                                  .every((c) => c.suspended) ? (
                                  <>
                                    <Play size={14} />
                                    Resume
                                  </>
                                ) : (
                                  <>
                                    <Pause size={14} />
                                    Pause
                                  </>
                                )}
                              </button>
                            </div>
                            <p className="small-note">
                              {selected.approximate
                                ? "Approximate location · self-graded"
                                : selected.source}
                            </p>
                            </details>
                          </>
                        ) : (
                          <p>Select a place to view its map and cards.</p>
                        )}
                      </div>
                </section>
              </div>
            </main>
          )}
          {tab === "settings" && settings && (
            <main className="settings-page">
              <h1 className="sr-only">settings</h1>
              <div className="page-content">
              <section className="settings-section">
                <h2>study</h2>
                <p>
                  Each study day starts at 4am ({stats.timeZone}). Reviews before
                  4am count toward the previous day.
                </p>
                <label className="setting-row">
                  <span>
                    New cards per day
                  </span>
                  <input
                    aria-label="New cards per day"
                    type="number"
                    min="0"
                    max="500"
                    defaultValue={settings.newPerDay}
                    key={"new" + settings.newPerDay}
                    onBlur={(e) => {
                      if (Number(e.target.value) !== settings.newPerDay)
                        saveSettings({ newPerDay: Number(e.target.value) });
                    }}
                  />
                </label>
                <label className="setting-row">
                  <span>
                    Reviews per day
                    <small>Old cards due for review. Short learning repeats do not count.</small>
                  </span>
                  <input
                    aria-label="Reviews per day"
                    type="number"
                    min="0"
                    max="5000"
                    defaultValue={settings.reviewsPerDay}
                    key={"reviews" + settings.reviewsPerDay}
                    onBlur={(e) => {
                      if (Number(e.target.value) !== settings.reviewsPerDay)
                        saveSettings({ reviewsPerDay: Number(e.target.value) });
                    }}
                  />
                </label>
                <label className="setting-row">
                  <span>
                    Target retention
                    <small>Higher values mean more frequent reviews.</small>
                  </span>
                  <select
                    aria-label="Target retention"
                    value={settings.retention}
                    onChange={(e) =>
                      saveSettings({ retention: Number(e.target.value) })
                    }
                  >
                    {[0.8, 0.85, 0.9, 0.95, 0.97].map((n) => (
                      <option key={n} value={n}>
                        {Math.round(n * 100)}%
                      </option>
                    ))}
                  </select>
                </label>
                <div className="setting-row">
                  <span>
                    Parts of the world
                    <small>Leave empty to study the whole world.</small>
                  </span>
                  <div className="checkbox-stack">
                    {regions
                      .map((region) => (
                        <label key={region}>
                          <input
                            type="checkbox"
                            checked={settings.regions.includes(region)}
                            onChange={(e) =>
                              saveSettings({
                                regions: e.target.checked
                                  ? [...settings.regions, region]
                                  : settings.regions.filter(
                                      (r: string) => r !== region,
                                    ),
                              })
                            }
                          />
                          {region}
                        </label>
                      ))}
                  </div>
                </div>
                <label className="setting-row">
                  <span>
                    Separate reverse cards
                    <small>
                      Wait until another day before showing the other direction.
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.burySiblings}
                    onChange={(e) =>
                      saveSettings({ burySiblings: e.target.checked })
                    }
                  />
                </label>
              </section>
              <section className="settings-section" aria-labelledby="map-directions-title">
                <h2 id="map-directions-title">Question directions</h2>
                {[mapDeck, ...enabledDecks].map(deck => {
                  const selected = deck.modes.filter(mode => settings.modes.includes(mode));
                  return (
                    <fieldset className="direction-group" key={deck.id}>
                      {enabledDecks.length > 0 && <legend>{deck.name}</legend>}
                      <div className="option-list">
                        {deck.modes.map(mode => {
                          const checked = selected.includes(mode);
                          const lastDirection = checked && (settings.modes.length === 1 ||
                            (deck.id !== "geography" && selected.length === 1));
                          return (
                            <label key={mode}>
                              <input type="checkbox" checked={checked} disabled={busy || lastDirection}
                                onChange={e => saveSettings({modes:e.target.checked
                                  ? [...settings.modes, mode] : settings.modes.filter((m:string) => m !== mode)})} />
                              {modeNames[mode]}
                            </label>
                          );
                        })}
                      </div>
                    </fieldset>
                  );
                })}
              </section>
              <section className="settings-section" aria-labelledby="place-types-title">
                <h2 id="place-types-title">Place types</h2>
                <div className="option-list place-type-options">
                  {Object.entries({...kindNames, usState:"US states", canadaProvince:"Canadian provinces and territories", australiaState:"Australian states and territories", smallLake:"Small lakes"}).map(([key, label]) => (
                    <label key={key}>
                      <input type="checkbox" checked={settings.kinds.includes(key)} disabled={busy}
                        onChange={e => saveSettings({kinds:e.target.checked
                          ? [...settings.kinds, key] : settings.kinds.filter((k:string) => k !== key)})} />
                      {String(label)}
                    </label>
                  ))}
                </div>
                <section className="cities-by-country" aria-labelledby="cities-title">
                  <h3 id="cities-title">Cities by country</h3>
                  <p>Study up to ten cities per selected country.</p>
                  <div className="checkbox-stack">
                    {cityOptions.filter(({code}) => selectedCityCountries.includes(code)).map(({code,name}) => (
                      <label key={code}>
                        <input type="checkbox" checked disabled={busy}
                          onChange={() => saveSettings({cityCountries:selectedCityCountries.filter((c) => c !== code)})} />
                        {name}
                      </label>
                    ))}
                    <select aria-label="Add a country for city study" value="" disabled={busy}
                      onChange={e => saveSettings({cityCountries:[...selectedCityCountries,e.target.value]})}>
                      <option value="" disabled>Add country…</option>
                      {cityOptions.filter(({code}) => !selectedCityCountries.includes(code)).map(({code,name}) =>
                        <option key={code} value={code}>{name}</option>)}
                    </select>
                  </div>
                </section>
              </section>
              <section className="settings-section" aria-labelledby="other-decks-title">
                <h2 id="other-decks-title">Other study decks</h2>
                <div className="option-list">
                  {studyDecks.map(deck => (
                    <label key={deck.id}>
                      <input type="checkbox" checked={enabledDecks.includes(deck)} disabled={busy}
                        onChange={e => {
                          const remaining = settings.modes.filter((mode:string) => !deck.modes.includes(mode));
                          const modes = e.target.checked ? [...remaining, ...deck.modes] : remaining;
                          saveSettings({modes:modes.length ? modes : mapModes});
                        }} />
                      {deck.name}
                    </label>
                  ))}
                </div>
                <a className="vocabulary-list-link" href="/vocabulary.html">View words and definitions</a>
              </section>
              {import.meta.env.MODE === "ios" ? <section className="settings-section">
                <h2>Data</h2>
                <p>Your reviews, settings and game progress are saved on this device.</p>
              </section> : <><section className="settings-section">
                <h2>Data</h2>
                <p><a href="/lake-review.html">Review lake sizes and cutoff</a></p>
                <p>Your progress is saved in SQLite. The server takes a snapshot on the first launch of each study day.</p>
              </section>
              <section className="settings-section">
                <h2>API access</h2>
                <p>
                  The JSON API supports study and browsing. Use the local CLI to edit the collection and manage backups.
                </p>
                <code>http://127.0.0.1:4387/api</code>
                <a
                  className="text-button"
                  href="/api/docs"
                  target="_blank"
                  rel="noreferrer"
                >
                  API reference <ExternalLink size={13} />
                </a>
              </section></>}
              <section className="settings-section about">
                <h2>Sources</h2>
                <p>
                  Place names and notes:{" "}
                  <a
                    href="https://github.com/anki-geo/ultimate-geography"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Ultimate Geography
                  </a>
                  . Map shapes:{" "}
                  <a
                    href="https://www.naturalearthdata.com/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Natural Earth
                  </a>
                  . Scheduling:{" "}
                  <a
                    href="https://github.com/open-spaced-repetition/ts-fsrs"
                    target="_blank"
                    rel="noreferrer"
                  >
                    FSRS-6
                  </a>
                  .
                </p>
                <p>
                  Natural Earth is a generalized atlas. Disputed boundaries
                  follow its conventions. Celtic Sea, Bering Strait, Balkan
                  Peninsula, and Oceania use approximate study markers.
                </p>
                <p><a href="https://github.com/michaelhball/bunny-geo/blob/main/PRIVACY.md" target="_blank" rel="noreferrer">Privacy policy</a></p>
              </section>
              {storage === "cloud" && location.hostname === "127.0.0.1" && <LocalAccountControls />}
              {linkedSignIn && <section className="settings-section">
                <h2>{storage === "test" ? "Test account" : "Account"}</h2>
                <a className="secondary" href="/?gcp-iap-mode=GCIP_SIGNOUT">Sign out</a>
              </section>}
              </div>
            </main>
          )}
        </>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
