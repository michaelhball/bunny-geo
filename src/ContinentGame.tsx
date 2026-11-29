import {useEffect, useRef, useState, type ReactNode} from "react";
import {ContinentMap, type GameCountry} from "./ContinentMap";
import "./continent-game.css";

type Region = {id:string; name:string; total:number};
type NamedCountry = {id:string; name:string};
type Progress = {round:string; solved:NamedCountry[]; total:number; complete:boolean};
type Game = Progress & {countries:GameCountry[]};
type Api = (route:string, method?:string, body?:unknown) => Promise<any>;

function Round({region,api,children}: {region:Region;api:Api;children:ReactNode}) {
  const [game,setGame] = useState<Game | null>(null);
  const [selected,setSelected] = useState<string | null>(null);
  const [revealed,setRevealed] = useState<NamedCountry[] | null>(null);
  const [hint,setHint] = useState<NamedCountry | null>(null);
  const [text,setText] = useState("");
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [confirmingRestart,setConfirmingRestart] = useState(false);
  const [reload,setReload] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const lock = useRef(false);
  const route = "/continent-game/"+region.id;
  useEffect(() => {
    let active = true;
    api(route).then(data => {if (active) {setGame(data);setError("");}})
      .catch(e => {if (active) setError(e.message);});
    return () => {active=false;};
  },[route,api,reload]);
  function pick(id:string, overlaps=false) {
    if (!game || lock.current || game.solved.some(country=>country.id===id)) return;
    if (revealed) {
      setHint(revealed.find(country=>country.id===id) ?? null);
      return;
    }
    setHint(null);setSelected(id);setText("");setError("");
    setMessage(overlaps ? "Click the same spot again to select another place." : "");
    input.current?.focus({preventScroll:true});
  }
  function findGap() {
    if (!game) return;
    const found = new Set(game.solved.map(country=>country.id));
    const missing = game.countries.filter(country=>!found.has(country.id));
    const choices = missing.length>1 ? missing.filter(country=>country.id!==selected) : missing;
    if (!choices.length) return;
    const country = choices[Math.floor(Math.random()*choices.length)];
    pick(country.id);
    setHint({id:country.id, name:"Name this place"});
  }
  async function reveal() {
    if (!game || lock.current) return;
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
    if (!game || lock.current || (!restart && (!selected || !text.trim()))) return;
    lock.current=true;setBusy(true);setError("");
    try {
      const next = await api(route+(restart?"/restart":"/answer"),"POST",restart ? {round:game.round} : {round:game.round,countryId:selected,text});
      if (restart) {
        setConfirmingRestart(false);
        setRevealed(null);
      }
      setGame({...game,...next});
      if (restart || next.correct || next.solved.some((p:{id:string})=>p.id===selected)) {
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
  if (!game) return <div className="continent-panel">{children}
    {error ? <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p> : <p>Loading map…</p>}
  </div>;
  return <div className="study-layout continent-layout">
    <ContinentMap region={region.id} countries={game.countries} selected={revealed ? hint?.id ?? null : selected} revealing={!!revealed} hint={hint} solved={game.solved} onSelect={pick} />
    <aside className="study-panel continent-panel">
      {children}
      <div className="continent-round-controls">
        <span className="continent-count" aria-live="polite">{game.solved.length} of {game.total} named</span>
        {!confirmingRestart && <button className="text-button" disabled={busy} onClick={()=>{
          if (game.solved.length) setConfirmingRestart(true);
          else submit(true);
        }}>Restart</button>}
      </div>
      {confirmingRestart && <div className="continent-restart" role="group" aria-labelledby="restart-prompt">
        <p id="restart-prompt">Clear your named places in {region.name}?</p>
        <button autoFocus disabled={busy} onClick={()=>setConfirmingRestart(false)}>Cancel</button>
        <button disabled={busy} onClick={()=>submit(true)}>Restart</button>
      </div>}
      {game.complete ? <h2>Region complete</h2>
        : revealed ? <section className="remaining-countries">
          <h2>Remaining places</h2>
          <ul className="continent-list">{revealed.map(country=><li key={country.id}>
            <button aria-pressed={hint?.id===country.id} onClick={()=>setHint({...country})}>{country.name}</button>
          </li>)}</ul>
        </section> : <form onSubmit={e=>{e.preventDefault();submit();}}>
          <label htmlFor="continent-answer">{selected ? "Name the highlighted place" : "Select a country or territory"}</label>
          <input ref={input} id="continent-answer" readOnly={!selected} autoComplete="off" spellCheck={false}
            placeholder="Place name" value={text} onChange={e=>{setText(e.target.value);setMessage("");}} />
          <button className="primary" disabled={busy || !selected || !text.trim()}>Check answer</button>
        </form>}
      <div aria-live="polite">{message}</div>
      {!game.complete && game.total>0 && <div className="continent-hints">
        {!revealed && <button className="text-button" disabled={busy} onClick={findGap}>Find a gap</button>}
        <button className="text-button" disabled={busy} aria-expanded={!!revealed} onClick={reveal}>
          {revealed ? "Hide answers" : "Reveal remaining"}
        </button>
      </div>}
      {error && <p role="alert">{error} <button onClick={()=>{setHint(null);setRevealed(null);setSelected(null);setText("");setReload(n=>n+1);}}>Reload round</button></p>}
      {!revealed && game.solved.length>0 && <ul className="continent-list" aria-label="Named places">
        {game.solved.map(country=><li key={country.id}>{country.name}</li>)}
      </ul>}
    </aside>
  </div>;
}

export function ContinentGame({api}: {api:Api}) {
  const [regions,setRegions] = useState<Region[]>([]);
  const [reload,setReload] = useState(0);
  const [region,setRegion] = useState(()=>new URLSearchParams(location.search).get("region") || "americas");
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    api("/continent-game").then(data=>{if (active) setRegions(data);}).catch(e=>{if (active) setError(e.message);});
    return ()=>{active=false;};
  },[api,reload]);
  useEffect(() => {
    const read = () => setRegion(new URLSearchParams(location.search).get("region") || "americas");
    window.addEventListener("popstate",read);
    return ()=>window.removeEventListener("popstate",read);
  },[]);
  const chosen = regions.find(r=>r.id===region) ?? regions[0];
  return <main className="study-page">
    <h1 className="sr-only">Countries by continent</h1>
    {error && <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
    {!error && !chosen && <p>Loading regions…</p>}
    {chosen && <Round key={chosen.id} region={chosen} api={api}>
      <label className="continent-region">Region <select value={chosen.id} onChange={e=>{
        history.pushState(null,"","?region="+e.target.value);setRegion(e.target.value);
      }}>{regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    </Round>}
  </main>;
}
