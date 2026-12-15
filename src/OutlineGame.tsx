import {useEffect, useRef, useState} from "react";
import {Check, Eye, SpellCheck, X} from "lucide-react";
import {CountryOutline} from "./CountryOutline";
import {RestartButton, RestartPrompt, type Api} from "./ContinentGame";
import {DismissKeyboard, StudyLayout, useTabletOrientation} from "./StudyLayout";
import {decks, questionWords} from "../server/card-modes.mjs";
import type {outlineShape} from "../server/outline-shape.mjs";
import "./continent-game.css";

// The website lists this game among the games the phones share. It takes the outline deck's
// name and the outline card's question.
export const outlineGameEntry = {id:"outlines", name:decks.find(deck => deck.id === "outlines")!.name};
const question = questionWords({mode:"outline"});

type Region = {id:string; name:string; total:number};
type Current = {id:string; outline:ReturnType<typeof outlineShape>};
type Progress = {round:string; named:number; total:number; complete:boolean; current:Current | null};
// An outline the player named or showed, kept on screen until they ask for the next one.
type Answered = {outline:Current; name:string; correct:boolean};

const finePointer = () => window.matchMedia("(hover: hover) and (pointer: fine)").matches;

function Round({region, regions, initial, api, onRegion, onReload}: {
  region:Region; regions:Region[]; initial:Progress; api:Api; onRegion:(id:string)=>void; onReload:()=>void;
}) {
  const [game, setGame] = useState(initial);
  const [answered, setAnswered] = useState<Answered | null>(null);
  const [text, setText] = useState("");
  const [wrong, setWrong] = useState<{text:string; spelling:boolean} | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmingRestart, setConfirmingRestart] = useState(false);
  const docked = useTabletOrientation() !== null;
  const input = useRef<HTMLInputElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const lock = useRef(false);
  const shown = answered?.outline ?? game.current;
  const area = region.id === "world" ? "the whole world" : region.name;
  useEffect(() => {
    if (answered) next.current?.focus({preventScroll:true});
    else if (finePointer()) input.current?.focus({preventScroll:true});
  }, [answered]);
  async function send(route:string, body:unknown) {
    if (lock.current) return null;
    lock.current = true; setBusy(true); setError("");
    try { return await api(route, "POST", body); }
    catch (e) { setError((e as Error).message); return null; }
    finally { lock.current = false; setBusy(false); }
  }
  async function check(reveal = false) {
    const current = game.current;
    if (!current || (!reveal && !text.trim())) return;
    const reply = await send(`/outline-game/${region.id}/answer`, reveal ? {round:game.round, countryId:current.id, reveal:true}
      : {round:game.round, countryId:current.id, text});
    if (!reply) return;
    if (!reply.answer) {
      setWrong({text:text.trim(), spelling:!!reply.spellingHint});
      input.current?.select();
      return;
    }
    setGame({round:reply.round, named:reply.named, total:reply.total, complete:reply.complete, current:reply.current});
    setAnswered({outline:current, name:reply.answer.name, correct:reply.correct});
    setText(""); setWrong(null);
    if (docked) input.current?.blur();
  }
  async function restart() {
    const reply = await send(`/outline-game/${region.id}/restart`, {round:game.round});
    if (!reply) return;
    setConfirmingRestart(false); setGame(reply); setAnswered(null); setText(""); setWrong(null);
  }
  const restartButton = !confirmingRestart && <RestartButton busy={busy} onClick={() => {
    if (game.named || answered) setConfirmingRestart(true);
    else restart();
  }} />;
  return <StudyLayout className="continent-layout" docked={docked}>
    {shown ? <CountryOutline key={shown.id} outline={shown.outline} correct={answered?.correct} />
      : <div className="fact-display"><strong>{region.name}</strong></div>}
    <aside className="study-panel continent-panel" id="study-sidebar">
      <div className="continent-round">
        <label className="continent-region">Region <select value={region.id} disabled={busy} onChange={e => onRegion(e.target.value)}>
          {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>
        <div className="continent-round-controls">
          <span className="continent-count" aria-live="polite">{game.named} of {game.total} named</span>
          {restartButton}
        </div>
        {confirmingRestart && <RestartPrompt question={`Clear your named countries in ${area}?`} busy={busy}
          onCancel={() => setConfirmingRestart(false)} onRestart={restart} />}
      </div>
      <div className="continent-turn outline-turn">
        {answered ? <>
          <div className={"feedback " + (answered.correct ? "correct" : "neutral")}>
            {answered.correct ? <Check size={18} /> : <Eye size={18} />}
            <span>{answered.correct ? "Correct" : "Answer shown"}</span>
          </div>
          <h2>{answered.name}</h2>
          {!answered.correct && <p>{answered.name} comes back at the end of the round.</p>}
          {game.complete ? <p>You named every country in {area}.</p>
            : <button ref={next} className="primary full" onClick={() => setAnswered(null)}>
              Next outline {!docked && <span className="shortcut">↵</span>}
            </button>}
        </> : game.complete ? <>
          <h2>Round complete</h2>
          <p>You named every country in {area}.</p>
        </> : <>
          <form onSubmit={e => { e.preventDefault(); check(); }}>
            <label htmlFor="outline-answer">{question.prompt}</label>
            <input ref={input} id="outline-answer" enterKeyHint="done" autoCorrect="off" autoComplete="off" spellCheck={false}
              aria-keyshortcuts={!busy && !confirmingRestart ? "T" : undefined} title="Press T to focus your answer"
              placeholder={question.placeholder} value={text} onChange={e => { setText(e.target.value); setWrong(null); }} />
            <button className="primary" disabled={busy || !text.trim()}
              onPointerDown={e => {
                // Keep the keyboard in place until the tap submits the form.
                if (docked && document.activeElement === input.current) e.preventDefault();
              }}>Check answer</button>
            <DismissKeyboard />
          </form>
          {wrong && <div className={"feedback " + (wrong.spelling ? "neutral" : "incorrect")} aria-live="polite">
            {wrong.spelling ? <SpellCheck size={18} /> : <X size={18} />}
            <span>{wrong.spelling ? `Close spelling: “${wrong.text}”` : `Not “${wrong.text}”. Try again.`}</span>
          </div>}
          <button className="text-button outline-reveal" disabled={busy} onClick={() => check(true)}>Show answer</button>
        </>}
        {error && <p role="alert">{error} <button onClick={onReload}>Reload round</button></p>}
      </div>
    </aside>
  </StudyLayout>;
}

export function OutlineGame({api}: {api:Api}) {
  const [loaded, setLoaded] = useState<{region:Region; regions:Region[]; game:Progress} | null>(null);
  const [reload, setReload] = useState(0);
  const [region, setRegion] = useState(() => new URLSearchParams(location.search).get("region") || "world");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setLoaded(null);
    api("/outline-game?region=" + encodeURIComponent(region)).then(data => { if (active) setLoaded(data); })
      .catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [api, reload, region]);
  useEffect(() => {
    const read = () => setRegion(new URLSearchParams(location.search).get("region") || "world");
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  const chosen = loaded?.region;
  return <main className="study-page">
    <h1 className="sr-only">{outlineGameEntry.name}</h1>
    {error && <p role="alert">{error} <button onClick={() => setReload(n => n + 1)}>Retry</button></p>}
    {!error && !chosen && <p>Loading regions…</p>}
    {loaded && chosen && <Round key={chosen.id + "/" + reload} region={chosen} regions={loaded.regions} initial={loaded.game} api={api}
      onRegion={id => { history.pushState(null, "", "?region=" + id); setRegion(id); }} onReload={() => setReload(n => n + 1)} />}
  </main>;
}
