import {useEffect, useRef, useState, type ReactNode} from "react";
import {RotateCcw} from "lucide-react";
import {ContinentMap, type Bounds, type GameCountry} from "./ContinentMap";
import {gameName, nameCountry} from "../server/card-modes.mjs";
import { DismissKeyboard, StudyLayout, useTabletOrientation } from "./StudyLayout";
import "./continent-game.css";

export type Region = {id:string; name:string; bounds:Bounds; total:number};
type NamedCountry = {id:string; name:string};
type Progress = {round:string; solved:NamedCountry[]; total:number; complete:boolean};
export type Game = Progress & {countries:GameCountry[]};
export type Api = (route:string, method?:string, body?:unknown) => Promise<any>;
// The words a naming game shows: the question for a selected place, the prompt before one is
// selected, the heading of a finished round, and the restart question.
export type GameWords = {question:{prompt:string; placeholder:string | null}; select:string; complete:string; restart:string};

// Centre a list entry that its scrolling panel hides, and leave a visible one in place.
function showInList(item:Element) {
  let box = item.parentElement;
  while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
  const shown = box ? box.getBoundingClientRect() : {top:0, bottom:innerHeight};
  const {top,bottom} = item.getBoundingClientRect();
  if (top < shown.top || bottom > shown.bottom) item.scrollIntoView({block:"center",behavior:"smooth"});
}

function PlaceList({title, places, focus, onPick}: {
  title:string; places:NamedCountry[]; focus:string | undefined; onPick:(country:NamedCountry)=>void;
}) {
  return <section className="place-answers">
    <h2>{title} <span>{places.length}</span></h2>
    <ul className="continent-list">{places.map(country=><li key={country.id}>
      <button data-place={country.id} aria-pressed={focus===country.id} onClick={()=>onPick(country)}>{country.name}</button>
    </li>)}</ul>
  </section>;
}

// One round of a naming game: route is the game's API route, and idField names the selected
// place in an answer.
export function Round({region,route,idField,words,initial,api,onReload,children}: {
  region:Region; route:string; idField:string; words:GameWords; initial:Game; api:Api; onReload:()=>void; children:ReactNode;
}) {
  const [game,setGame] = useState(initial);
  const [selected,setSelected] = useState<string | null>(null);
  const [revealed,setRevealed] = useState<NamedCountry[] | null>(null);
  const [hint,setHint] = useState<NamedCountry | null>(null);
  const [text,setText] = useState("");
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [confirmingRestart,setConfirmingRestart] = useState(false);
  const docked = useTabletOrientation() !== null;
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const lock = useRef(false);
  // A finished round (complete, or with its answers shown) lets the player explore every name.
  const finished = game.complete || revealed !== null;
  const names = finished ? new Map([...game.solved, ...revealed ?? []].map(country=>[country.id,country.name])) : null;
  useEffect(() => {
    const item = finished && hint && panel.current?.querySelector(`[data-place="${CSS.escape(hint.id)}"]`);
    if (item) showInList(item);
  },[finished,hint]);
  function pick(id:string, overlaps=false) {
    if (lock.current) return;
    if (names) {
      const name = names.get(id);
      setHint(name ? {id,name} : null);
      return;
    }
    if (game.solved.some(country=>country.id===id)) return;
    setHint(null);setSelected(id);setText("");setError("");
    setMessage(overlaps ? "Click the same spot again to select another place." : "");
    if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) input.current?.focus({preventScroll:true});
  }
  function findGap() {
    const found = new Set(game.solved.map(country=>country.id));
    const missing = game.countries.filter(country=>!found.has(country.id));
    const choices = missing.length>1 ? missing.filter(country=>country.id!==selected) : missing;
    if (!choices.length) return;
    const country = choices[Math.floor(Math.random()*choices.length)];
    pick(country.id);
    setHint({id:country.id, name:"Name this place"});
  }
  async function reveal() {
    if (lock.current) return;
    if (revealed) { setRevealed(null);setHint(null);return; }
    lock.current=true;setBusy(true);setError("");
    try {
      const {remaining,...progress} = await api(route+"/remaining");
      setGame({...game,...progress});
      setSelected(null);setText("");setHint(null);setMessage("");
      setRevealed(remaining.length ? remaining : null);
    } catch(e) {setError((e as Error).message);}
    finally {lock.current=false;setBusy(false);}
  }
  async function submit(restart=false) {
    if (lock.current || (!restart && (!selected || !text.trim()))) return;
    lock.current=true;setBusy(true);setError("");
    try {
      const next = await api(route+(restart?"/restart":"/answer"),"POST",restart ? {round:game.round} : {round:game.round,[idField]:selected,text});
      if (restart) {
        setConfirmingRestart(false);
        setRevealed(null);
      }
      setGame({...game,...next});
      if (restart || next.correct || next.solved.some((p:{id:string})=>p.id===selected)) {
        if (docked) input.current?.blur();
        setHint(null);setSelected(null);setText("");setMessage("");
      } else {
        if (next.spellingHint) {
          setMessage("Check the spelling.");input.current?.focus({preventScroll:true});
        } else {
          setMessage("Try another name.");input.current?.select();
        }
      }
    } catch(e) {setError((e as Error).message);}
    finally {lock.current=false;setBusy(false);}
  }
  const canReveal = !game.complete && game.total > 0;
  const revealButton = canReveal && (
    <button className="text-button" disabled={busy} aria-expanded={!!revealed} onClick={reveal}>
      {revealed ? "Hide answers" : "Reveal remaining"}
    </button>
  );
  const restartButton = !confirmingRestart && <RestartButton busy={busy} onClick={()=>{
    if (game.solved.length) setConfirmingRestart(true);
    else submit(true);
  }} />;
  const restartPrompt = confirmingRestart &&
    <RestartPrompt question={words.restart} busy={busy} onCancel={()=>setConfirmingRestart(false)} onRestart={()=>submit(true)} />;
  return <StudyLayout className="continent-layout" docked={docked}>
    <ContinentMap bounds={region.bounds} countries={game.countries} selected={finished ? hint?.id ?? null : selected} hint={hint} solved={game.solved} names={names} onSelect={pick} />
    <aside className="study-panel continent-panel" id="study-sidebar" ref={panel}>
      <div className="continent-round">
        {children}
        <div className="continent-round-controls">
          <span className="continent-count" aria-live="polite">{game.solved.length} of {game.total} named</span>
          {!docked && restartButton}
        </div>
        {!docked && restartPrompt}
      </div>
      <div className="continent-turn">
        {game.complete ? <h2>{words.complete}</h2>
          : !revealed && <form onSubmit={e=>{e.preventDefault();submit();}}>
            <label htmlFor="continent-answer">{selected ? words.question.prompt : words.select}</label>
            <input ref={input} id="continent-answer" enterKeyHint="done" autoCorrect="off" readOnly={!selected} autoComplete="off" spellCheck={false}
              aria-keyshortcuts={selected && !busy && !confirmingRestart ? "T" : undefined} title="Press T to focus your answer"
              placeholder={words.question.placeholder ?? ""} value={text} onChange={e=>{setText(e.target.value);setMessage("");}} />
            <button className="primary" disabled={busy || !selected || !text.trim()}
              onPointerDown={e => {
                // Keep the keyboard in place until the tap submits the form.
                if (docked && document.activeElement === input.current) e.preventDefault();
              }}>Check answer</button>
            <DismissKeyboard />
          </form>}
        <div aria-live="polite">{message}</div>
        {canReveal && <div className="continent-hints">
          {!revealed && <button className="text-button" disabled={busy} onClick={findGap}>Find a gap</button>}
          {!docked && revealButton}
        </div>}
        {revealed && <PlaceList title="Remaining places" places={revealed} focus={hint?.id} onPick={country=>setHint({...country})} />}
        {error && <p role="alert">{error} <button onClick={()=>{setHint(null);setRevealed(null);setSelected(null);setText("");onReload();}}>Reload round</button></p>}
        {finished && game.solved.length>0 && <PlaceList title="Named places" places={game.solved} focus={hint?.id} onPick={country=>setHint({...country})} />}
        {!finished && game.solved.length>0 && <ul className="continent-list" aria-label="Named places">
          {game.solved.map(country=><li key={country.id}>{country.name}</li>)}
        </ul>}
      </div>
      {docked && <div className="continent-footer">
        {confirmingRestart ? restartPrompt : <>{revealButton}{restartButton}</>}
      </div>}
    </aside>
  </StudyLayout>;
}

// Starts a fresh round. A round with progress asks first, through RestartPrompt.
export function RestartButton({busy, onClick}: {busy:boolean; onClick:()=>void}) {
  return <button className="secondary game-restart" disabled={busy} onClick={onClick}>
    <RotateCcw size={14} aria-hidden="true" />Restart
  </button>;
}

// Asks whether to clear the round's progress.
export function RestartPrompt({question, busy, onCancel, onRestart}: {question:string; busy:boolean; onCancel:()=>void; onRestart:()=>void}) {
  return <div className="continent-restart" role="group" aria-labelledby="restart-prompt">
    <p id="restart-prompt">{question}</p>
    <div className="continent-restart-actions">
      <button className="secondary" autoFocus disabled={busy} onClick={onCancel}>Cancel</button>
      <button className="primary" disabled={busy} onClick={onRestart}>Restart</button>
    </div>
  </div>;
}

export function ContinentGame({api}: {api:Api}) {
  const [loaded,setLoaded] = useState<{region:Region; regions:Region[]; game:Game} | null>(null);
  const [reload,setReload] = useState(0);
  const [region,setRegion] = useState(()=>new URLSearchParams(location.search).get("region") || "americas");
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setLoaded(null);
    api("/continent-game?region="+encodeURIComponent(region)).then(data=>{if (active) setLoaded(data);}).catch(e=>{if (active) setError(e.message);});
    return ()=>{active=false;};
  },[api,reload,region]);
  useEffect(() => {
    const read = () => setRegion(new URLSearchParams(location.search).get("region") || "americas");
    window.addEventListener("popstate",read);
    return ()=>window.removeEventListener("popstate",read);
  },[]);
  const chosen = loaded?.region;
  return <main className="study-page">
    <h1 className="sr-only">{gameName("continents")}</h1>
    {error && <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
    {!error && !chosen && <p>Loading regions…</p>}
    {loaded && chosen && <Round key={chosen.id} initial={loaded.game} region={chosen} route={"/continent-game/"+chosen.id} idField="countryId"
      words={{question:nameCountry, select:"Select a country or territory", complete:"Region complete", restart:`Clear your named places in ${chosen.name}?`}}
      api={api} onReload={()=>setReload(n=>n+1)}>
      <label className="continent-region">Region <select value={chosen.id} onChange={e=>{
        history.pushState(null,"","?region="+e.target.value);setRegion(e.target.value);
      }}>{loaded.regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    </Round>}
  </main>;
}
