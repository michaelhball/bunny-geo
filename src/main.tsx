import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { games, kindName, modeNames, ratingButton, ratingChoices, ratingOffers, ratingQuestion } from "../server/card-modes.mjs";
import {
  ArrowRight,
  Check,
  SpellCheck,
  X,
  SlidersHorizontal,
  MapPin,
  CheckCircle2,
  Spline,
  Undo2,
} from "lucide-react";
import { ContinentGame } from "./ContinentGame";
import { DesertGame, RangeGame } from "./PlaceGame";
import { StateGame } from "./StateGame";
import { OutlineGame, outlineGameEntry } from "./OutlineGame";
import { CountryOutline } from "./CountryOutline";
import { PlaceCountriesMap, tappedNames } from "./PlaceCountries";
import { DismissKeyboard, StudyLayout, usePhonePortrait, useTabletOrientation } from "./StudyLayout";
import { Atlas } from "./Map";
import { useUpcomingStudy } from "./useUpcomingStudy";
import { api, forgetRating, recoverRatings, rememberRating } from "./api";
import { Statistics } from "./Statistics";
import { Name } from "./Name";
import { currentTab, navigate, pagePaths, subscribeNavigation } from "./navigation";
import { plain, states } from "./format";
import { mapDeck, mapModes, studyDecks } from "./decks";
import { BrowsePage } from "./BrowsePage";
import { SettingsPage } from "./SettingsPage";
import { AboutPage, FirstDoneNote, IntroHint, WelcomeDialog } from "./Introduction";
import { firstDone, hints, welcome } from "../server/onboarding.mjs";
import "./style.css";
import "./themeFavicon";

// This browser's IANA time zone, such as "Europe/Berlin", or "" when the browser names none.
const browserZone = (() => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; }
})();
const reviewShuffle = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");

function App() {
  const tab = useSyncExternalStore(subscribeNavigation, currentTab);
  const tabletOrientation = useTabletOrientation();
  const phonePortrait = usePhonePortrait();
  const [bottomInLandscape, setBottomInLandscape] = useState(() => {
    try { return localStorage.getItem("bunnygeo.landscapeDock") !== "side"; } catch { return true; }
  });
  const section = ["continents", "outlines", "deserts", "ranges", "states"].includes(tab) ? "games" : tab === "about" ? "settings" : tab;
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
    // The countries tapped on a desert's countries card.
    [tapped, setTapped] = useState<string[]>([]),
    [text, setText] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [prepared, setPrepared] = useState<any>(null);
  const [openFact, setOpenFact] = useState<any>(null);
  const [savingRating, setSavingRating] = useState(0);
  const question = prepared ?? savedQuestion;
  const result = prepared ? null : savedResult;
  const grades: number[] = result ? ratingChoices(result) : [];
  // Enter rates Good after a right answer and Again after a wrong one. A close spelling or a
  // self-graded answer needs a rating key.
  const enterGrade = grades === ratingOffers.right ? 3 : grades === ratingOffers.wrong ? 1 : 0;
  // The parts of the introduction this account has seen, on any device. A part is marked seen
  // with a settings change once the player has acted on it.
  const seen: string[] = settings?.seen ?? [];
  const seenNow = useRef<string[]>([]);
  useEffect(() => { seenNow.current = seen; }, [settings]);
  const markSeen = (keys: string[]) => {
    const added = keys.filter(key => !seenNow.current.includes(key));
    if (!added.length) return;
    const next = seenNow.current = [...seenNow.current, ...added];
    setSettings((current: any) => current && {...current, seen:next});
    api("/settings", "PATCH", {seen:next}).catch(() => { /* The next part seen sends the whole list again. */ });
  };
  const resetIntroduction = () => {
    seenNow.current = [];
    setSettings((current: any) => current && {...current, seen:[]});
    api("/settings", "PATCH", {seen:[]}).catch(() => { /* The introduction still shows on this page. */ });
    navigate("study");
  };
  const gradeHint = !result ? null : grades.length > 1 ? hints.ratings : hints.next;
  // The first screen that says no question is waiting keeps its note until the next question.
  const [firstDoneOpen, setFirstDoneOpen] = useState(false);
  const [search, setSearch] = useState(""),
    [kind, setKind] = useState("all"),
    [selected, setSelected] = useState<any>(null);
  const lock = useRef(false);
  async function refresh() {
    let overview = await api("/study/overview");
    // Each study day starts at 4am in the time zone of the device last used. The page reports
    // this browser's zone only when it differs from the account's, so most visits send nothing.
    if (browserZone && overview.settings.timeZone !== browserZone) {
      try {
        await api("/settings", "PATCH", {timeZone:browserZone});
        overview = await api("/study/overview");
      } catch { /* The account keeps its zone, and the next visit reports this one again. */ }
    }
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
  useEffect(() => setTapped([]), [question?.token]);
  useEffect(() => {
    if (!question) return;
    if (question.card) setFirstDoneOpen(false);
    else if (!seenNow.current.includes(firstDone.key)) { setFirstDoneOpen(true); markSeen([firstDone.key]); }
  }, [question]);
  const hasAnswer = question?.card?.mode === "locate"
    ? question.card.trace ? trace.length >= 2 : Boolean(point)
    : question?.card?.mode === "countries" ? tapped.length > 0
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
          ? question.card.trace ? {path:trace} : {point}
          : question.card.mode === "countries" ? {countries:tapped} : {text},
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
      if (gradeHint) markSeen([gradeHint.key]);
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
        if (grades.includes(Number(e.key))) rate(Number(e.key));
      } else if (e.key === "Enter" && !(e.target as HTMLElement).closest("button,a,[role=button],[contenteditable=true]")) {
        if (result && !enterGrade) return;
        e.preventDefault();
        if (result) rate(enterGrade);
        else check(!hasAnswer);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [tab, busy, checkLocked, question, result, point, text, trace, tapped, hasAnswer, enterGrade, grades]);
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
  const enabledDecks = studyDecks.filter(deck => deck.modes.some(mode => settings?.modes.includes(mode)));
  const activeSubject = studyDecks.find(deck => deck.id === settings?.activeDeck);
  const vocabularyDeck = activeSubject?.id === "vocabulary";
  const populationQuestion = question?.card?.mode === "population";
  const pinQuestion = question?.card?.mode === "locate" && !question.card.trace;
  const answerLabel = question?.card?.placeholder ?? "";
  const tabletDocked = tabletOrientation === "portrait" || (tabletOrientation === "landscape" && bottomInLandscape);
  const dockCheckLabel = question?.card?.check ?? "Check answer";
  const populationSource = result?.population && <a href={result.population.source} target="_blank" rel="noreferrer">
    {result.population.year} population source
  </a>;
  const factSource = result?.placeFact && <a href={result.placeFact.source} target="_blank" rel="noreferrer">Source</a>;
  // A phone shows the ratings in full. The place fact opens over them on request.
  const factBehindButton = phonePortrait && !!result?.placeFact;
  const factOpen = factBehindButton && openFact === result;
  const flagChoices = question?.card?.mode === "flag" && !result && <div className="flag-choices">
    {question.card.choices.map((choice:any, index:number) => <button key={choice.id}
      aria-label={`Flag ${index+1}`} aria-pressed={text===choice.id} disabled={checkLocked} onClick={() => setText(choice.id)}>
      <img src={choice.flag} alt="" /></button>)}
  </div>;
  const geometry = result?.place.geometry || question?.card?.geometry;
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
          <img src="/bunny-geo-mark.svg" width={30} height={30} alt="" />
          <Name />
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
              {settings && !question && !seen.includes(welcome.key) &&
                <WelcomeDialog busy={busy} onStart={() => { markSeen([welcome.key]); start(); }} />}
              <StudyLayout docked={tabletDocked}
                mapCard={mapModes.includes(question?.card?.mode)}
                mapAction={["locate", "countries"].includes(question?.card?.mode) && !result ? {
                  label: question.card.check, enabled: hasAnswer && !checkLocked, submit: () => check()
                } : undefined}>
                {vocabularyDeck && !question?.card ? <div className="fact-display"><a href="/vocabulary.html">Geography vocabulary list</a></div>
                : activeSubject && ["populations", "outlines"].includes(activeSubject.id) && !question?.card ? (
                  <div className="fact-display"><strong>{activeSubject.name}</strong></div>
                ) : question?.card?.mode === "countries" ? (
                  <PlaceCountriesMap key={question.token} card={question.card} tapped={tapped} result={result}
                    onTap={id => { if (!checkLocked) setTapped(t => t.includes(id) ? t.filter(x => x !== id) : [...t, id]); }} />
                ) : question?.card?.mode === "outline" ? (
                  <CountryOutline key={question.token} outline={question.card.outline} correct={result?.correct} />
                ) : question?.card && !["locate","identify"].includes(question.card.mode) ? (
                  <div className="fact-display">
                    {populationQuestion ? <>
                      <strong>{question.card.name}</strong>
                      <span>{question.card.country}</span>
                      <small>{question.card.area} · {question.card.year}</small>
                    </> : question.card.mode === "term" ? <p className="word-prompt">{question.card.definition}</p>
                    : question.card.mode === "define" ? <strong>{question.card.name}</strong>
                    : question.card.mode === "flag" && !result ? (tabletDocked ? <strong>{question.card.name}</strong> : flagChoices) : question.card.flag || result?.flag && question.card.mode === "flag"
                      ? <img className="flag-prompt" src={question.card.flag || result.flag} alt="Flag" />
                      : <strong>{question.card.capital || question.card.name}</strong>}
                    {question.card.hint && <small>{question.card.hint}</small>}
                    {(result?.example || question.card.example) &&
                      <p className="word-example"><em>{result?.example || question.card.example}</em></p>}
                  </div>
                ) : <Atlas
                  geometry={geometry}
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
                  traceResult={question?.card?.trace ? result?.trace : undefined}
                  target={question?.card?.mode === "locate" && result?.place.pinRadiusKm
                    ? {center: result.place.center, radiusKm: result.place.pinRadiusKm} : undefined}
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
                        <option value={mapDeck.id}>{mapDeck.name}</option>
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
                          <div>
                            <span>Reviews tomorrow</span>
                            <strong>{stats.reviewsTomorrow}</strong>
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
                        {firstDoneOpen && <FirstDoneNote />}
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
                            <span>{kindName(question.card.kind)}</span>
                          </div>
                          {!result ? (
                            <>
                              <h2>{question.card.prompt}</h2>
                              {question.card.instructions && !(tabletDocked && pinQuestion) && <p className="answer-instructions">
                                {question.card.instructions}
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
                                const title = <h2>{result.title}</h2>;
                                return factBehindButton ? <div className="answer-title">
                                  {title}
                                  <button className="text-button" aria-expanded={factOpen} aria-controls="place-fact"
                                    onClick={() => setOpenFact(factOpen ? null : result)}>{factOpen ? "Hide fact" : "Fact"}</button>
                                </div> : title;
                              })()}
                              {result.note && <p>{result.note}</p>}
                              {!["locate","flag","countries"].includes(question.card.mode) && result.correct === false && !result.revealed ? (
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
                              {question.card.mode === "countries" && (
                                <div className={"selection " + (tapped.length ? "chosen" : "")}>
                                  <MapPin size={17} />
                                  {tapped.length ? tappedNames(question.card.countryChoices, tapped) : "No country selected"}
                                </div>
                              )}
                              {!["locate","flag","define","countries"].includes(question.card.mode) && (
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
                              {question.card.trace && (
                                <div className={"selection trace-selection " + (trace.length ? "chosen" : "")}>
                                  <Spline size={17} />
                                  {trace.length ? `${trace.length} ${trace.length === 1 ? "point" : "points"} marked`
                                    : tabletDocked ? "Tap the map to mark points" : "No points marked"}
                                  {trace.length > 0 && (
                                    <button className="text-button trace-undo" disabled={checkLocked} onClick={() => setTrace(t => t.slice(0,-1))}>
                                      <Undo2 size={14} /> Undo
                                    </button>
                                  )}
                                </div>
                              )}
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
                              {gradeHint && !seen.includes(gradeHint.key) && <IntroHint text={gradeHint.text} />}
                              {grades.length > 1 && <div className="rating-label" id="rating-label">
                                {ratingQuestion}
                              </div>}
                              <div className="rating-area">
                              {factOpen && <p className="place-info fact-over-ratings" id="place-fact"
                                ref={el => el?.scrollIntoView({block: "nearest"})} onClick={e => {
                                if (!(e.target instanceof HTMLAnchorElement)) setOpenFact(null);
                              }}>{result.placeFact.text} {factSource}</p>}
                              <div className={"ratings count-" + grades.length} role="group"
                                aria-labelledby={grades.length > 1 ? "rating-label" : undefined}>
                                {grades.map(grade => (
                                  <button
                                    className={"rate rate-" + (grade - 1) + (savingRating === grade ? " saving" : "")}
                                    disabled={busy}
                                    aria-keyshortcuts={grade === enterGrade ? grade + " Enter" : String(grade)}
                                    key={grade}
                                    onClick={() => rate(grade)}
                                  >
                                    <span>
                                      {ratingButton(grade, grades)}
                                      <kbd>{!tabletDocked && grade === enterGrade ? grade + "/↵" : grade}</kbd>
                                    </span>
                                  </button>
                                ))}
                              </div>
                              </div>
                              {tabletDocked && (populationSource || factSource) &&
                                <div className="answer-sources">{populationSource}{factSource}</div>}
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
              <div className="game-links">
                {[games[0], outlineGameEntry, ...games.slice(1)].map(({id, name}) =>
                  <a key={id} className="game-link" href={pagePaths[id]} onClick={e=>{
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();navigate(id);
                  }}>{name} <ArrowRight size={17} aria-hidden="true" /></a>)}
              </div>
              </div>
            </main>
          )}
          {tab === "continents" && <ContinentGame api={api} />}
          {tab === "deserts" && <DesertGame api={api} />}
          {tab === "ranges" && <RangeGame api={api} />}
          {tab === "states" && <StateGame api={api} />}
          {tab === "outlines" && <OutlineGame api={api} />}
          {tab === "stats" && (
            <Statistics
              api={api}
              studyDay={stats.studyDay}
              studyPool={stats.studyPool}
              reviewsTomorrow={stats.reviewsTomorrow}
              onOpenPlace={openPlace}
            />
          )}
          {tab === "browse" && (
            <BrowsePage
              places={places}
              cards={cards}
              catalogStatus={catalogStatus}
              onRetry={() => setCatalogRevision(n => n + 1)}
              search={search}
              onSearch={setSearch}
              kind={kind}
              onKind={setKind}
              selected={selected}
              onOpenPlace={openPlace}
              onPausePlace={pausePlace}
              busy={busy}
              timeZone={stats.timeZone}
            />
          )}
          {tab === "about" && <AboutPage onAgain={resetIntroduction} />}
          {tab === "settings" && settings && (
            <SettingsPage
              settings={settings}
              regions={regions}
              enabledDecks={enabledDecks}
              timeZone={stats.timeZone}
              storage={storage}
              linkedSignIn={linkedSignIn}
              busy={busy}
              onSave={saveSettings}
            />
          )}
        </>
      )}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
