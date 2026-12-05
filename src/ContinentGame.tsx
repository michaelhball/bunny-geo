import {useEffect, useRef, useState, type ReactNode} from "react";
import {ContinentMap, type GameCountry} from "./ContinentMap";
import { DismissKeyboard, StudyLayout, useTabletOrientation } from "./StudyLayout";
import "./continent-game.css";

type Region = {id:string; name:string; total:number};
type NamedCountry = {id:string; name:string};
type Progress = {round:string; solved:NamedCountry[]; total:number; complete:boolean};
type Game = Progress & {countries:GameCountry[]};
type Api = (route:string, method?:string, body?:unknown) => Promise<any>;

function Round({region,initial,api,onReload,children}: {
  region:Region; initial:Game; api:Api; onReload:()=>void; children:ReactNode;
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
  const lock = useRef(false);
  const route = "/continent-game/"+region.id;
  function pick(id:string, overlaps=false) {
    if (lock.current || game.solved.some(country=>country.id===id)) return;
    if (revealed) {
      setHint(revealed.find(country=>country.id===id) ?? null);
      return;
    }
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
      const next = await api(route+(restart?"/restart":"/answer"),"POST",restart ? {round:game.round} : {round:game.round,countryId:selected,text});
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
  const restartButton = !confirmingRestart && (
    <button className="text-button" disabled={busy} onClick={()=>{
      if (game.solved.length) setConfirmingRestart(true);
      else submit(true);
    }}>Restart</button>
  );
  const restartPrompt = confirmingRestart && (
    <div className="continent-restart" role="group" aria-labelledby="restart-prompt">
      <p id="restart-prompt">Clear your named places in {region.name}?</p>
      <button autoFocus disabled={busy} onClick={()=>setConfirmingRestart(false)}>Cancel</button>
      <button disabled={busy} onClick={()=>submit(true)}>Restart</button>
    </div>
  );
  return <StudyLayout className="continent-layout" docked={docked}>
    <ContinentMap region={region.id} countries={game.countries} selected={revealed ? hint?.id ?? null : selected} hint={hint} solved={game.solved} onSelect={pick} />
    <aside className="study-panel continent-panel" id="study-sidebar">
      <div className="continent-round">
        {children}
        <div className="continent-round-controls">
          <span className="continent-count" aria-live="polite">{game.solved.length} of {game.total} named</span>
          {!docked && restartButton}
        </div>
        {!docked && restartPrompt}
      </div>
      <div className="continent-turn">
        {game.complete ? <h2>Region complete</h2>
          : !revealed && <form onSubmit={e=>{e.preventDefault();submit();}}>
            <label htmlFor="continent-answer">{selected ? "Name the highlighted place" : "Select a country or territory"}</label>
            <input ref={input} id="continent-answer" enterKeyHint="done" autoCorrect="off" readOnly={!selected} autoComplete="off" spellCheck={false}
              aria-keyshortcuts={selected && !busy && !confirmingRestart ? "T" : undefined} title="Press T to focus your answer"
              placeholder="Place name" value={text} onChange={e=>{setText(e.target.value);setMessage("");}} />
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
        {revealed && <section className="remaining-countries">
          <h2>Remaining places</h2>
          <ul className="continent-list">{revealed.map(country=><li key={country.id}>
            <button aria-pressed={hint?.id===country.id} onClick={()=>setHint({...country})}>{country.name}</button>
          </li>)}</ul>
        </section>}
        {error && <p role="alert">{error} <button onClick={()=>{setHint(null);setRevealed(null);setSelected(null);setText("");onReload();}}>Reload round</button></p>}
        {!revealed && game.solved.length>0 && <ul className="continent-list" aria-label="Named places">
          {game.solved.map(country=><li key={country.id}>{country.name}</li>)}
        </ul>}
      </div>
      {docked && <div className="continent-footer">
        {confirmingRestart ? restartPrompt : <>{revealButton}{restartButton}</>}
      </div>}
    </aside>
  </StudyLayout>;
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
    <h1 className="sr-only">Countries by continent</h1>
    {error && <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
    {!error && !chosen && <p>Loading regions…</p>}
    {loaded && chosen && <Round key={chosen.id} initial={loaded.game} region={chosen} api={api} onReload={()=>setReload(n=>n+1)}>
      <label className="continent-region">Region <select value={chosen.id} onChange={e=>{
        history.pushState(null,"","?region="+e.target.value);setRegion(e.target.value);
      }}>{loaded.regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    </Round>}
  </main>;
}
