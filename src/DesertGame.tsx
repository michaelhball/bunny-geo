import {useEffect, useMemo, useRef, useState} from "react";
import {ContinentMap, type Bounds, type GameCountry} from "./ContinentMap";
import {StudyLayout, useTabletOrientation} from "./StudyLayout";
import {kinds} from "../server/card-modes.mjs";
import "./continent-game.css";

type Desert = GameCountry & {name:string};
type Progress = {round:string; placed:string[]; total:number; complete:boolean};
type Game = Progress & {bounds:Bounds; deserts:Desert[]};
type Named = {id:string; name:string};
type Api = (route:string, method?:string, body?:unknown) => Promise<any>;

const byName = (a:Named, b:Named) => a.name.localeCompare(b.name, "en");
// The game's title is the shared plural name of the desert kind.
export const desertsTitle = kinds.find(kind => kind.id === "desert")!.many;

function NameList({title, places, focus, onPick}: {
  title:string; places:Named[]; focus:string | null; onPick:(place:Named)=>void;
}) {
  return <section className="place-answers">
    <h2>{title} <span>{places.length}</span></h2>
    <ul className="continent-list">{places.map(place=><li key={place.id}>
      <button aria-pressed={focus===place.id} onClick={()=>onPick(place)}>{place.name}</button>
    </li>)}</ul>
  </section>;
}

// The player picks a name from the list and taps its desert. A tap on another desert names that
// desert on the map, and the picked name stays picked for another try.
function Round({initial, api, onReload}: {initial:Game; api:Api; onReload:()=>void}) {
  const [game,setGame] = useState(initial);
  const [picked,setPicked] = useState<string | null>(null);
  const [label,setLabel] = useState<Named | null>(null);
  const [wrong,setWrong] = useState<string | null>(null);
  const [revealed,setRevealed] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [confirmingRestart,setConfirmingRestart] = useState(false);
  const docked = useTabletOrientation() !== null;
  const lock = useRef(false);
  const deserts = useMemo(() => new Map(game.deserts.map(d=>[d.id, d])), [game.deserts]);
  const placed = useMemo(() => new Set(game.placed), [game.placed]);
  const remaining = game.deserts.filter(d=>!placed.has(d.id)).sort(byName);
  const placedNames = game.deserts.filter(d=>placed.has(d.id)).sort(byName);
  // Hovering a placed desert names it. Revealing names every desert.
  const names = useMemo(() => new Map(game.deserts.filter(d=>revealed || placed.has(d.id)).map(d=>[d.id, d.name])),
    [game.deserts, placed, revealed]);
  const solved = useMemo(() => game.placed.map(id=>({id})), [game.placed]);
  const pickedName = picked ? deserts.get(picked)?.name : undefined;
  useEffect(() => { if (game.complete) setPicked(null); }, [game.complete]);
  function pick(place:Named) {
    if (revealed || game.complete) { setLabel(place); setWrong(null); return; }
    setPicked(picked === place.id ? null : place.id);
    setLabel(null);setWrong(null);setMessage("");
    // On a phone the list sits below the map: bring the map back into view for the tap.
    const map = document.querySelector(".continent-map");
    if (picked !== place.id && map && map.getBoundingClientRect().top < 0) map.scrollIntoView({behavior:"smooth"});
  }
  async function tap(ids:string[]) {
    if (lock.current) return;
    if (!picked || revealed) {
      const known = ids.find(id=>names.has(id));
      setLabel(known ? {id:known, name:names.get(known)!} : null);setWrong(null);
      setMessage(known || revealed || game.complete ? "" : "Pick a name from the list first.");
      return;
    }
    lock.current=true;setBusy(true);setError("");
    try {
      const next = await api("/desert-game/answer", "POST", {round:game.round, desertId:picked, placeIds:ids});
      setGame({...game, ...next});
      if (next.correct) {
        setLabel({id:picked, name:pickedName!});setWrong(null);setPicked(null);
        setMessage(`${pickedName} placed.`);
      } else {
        const tapped = ids.find(id=>!placed.has(id)) ?? ids[0];
        const name = deserts.get(tapped)!.name;
        setLabel({id:tapped, name});setWrong(tapped);
        setMessage(`You tapped ${name}. Try another desert.`);
      }
    } catch(e) {setError((e as Error).message);}
    finally {lock.current=false;setBusy(false);}
  }
  async function restart() {
    if (lock.current) return;
    lock.current=true;setBusy(true);setError("");
    try {
      const next = await api("/desert-game/restart", "POST", {round:game.round});
      setGame({...game, ...next});
      setConfirmingRestart(false);setRevealed(false);setPicked(null);setLabel(null);setWrong(null);setMessage("");
    } catch(e) {setError((e as Error).message);}
    finally {lock.current=false;setBusy(false);}
  }
  const revealButton = !game.complete && (
    <button className="text-button" disabled={busy} aria-expanded={revealed} onClick={()=>{
      setRevealed(!revealed);setPicked(null);setLabel(null);setWrong(null);setMessage("");
    }}>{revealed ? "Hide answers" : "Reveal remaining"}</button>
  );
  const restartButton = !confirmingRestart && (
    <button className="text-button" disabled={busy} onClick={()=>{
      if (game.placed.length) setConfirmingRestart(true);
      else restart();
    }}>Restart</button>
  );
  const restartPrompt = confirmingRestart && (
    <div className="continent-restart" role="group" aria-labelledby="restart-prompt">
      <p id="restart-prompt">Clear your placed deserts?</p>
      <button autoFocus disabled={busy} onClick={()=>setConfirmingRestart(false)}>Cancel</button>
      <button disabled={busy} onClick={restart}>Restart</button>
    </div>
  );
  const legend = <>
    {pickedName && <span>Placing <b>{pickedName}</b></span>}
    {placed.size < game.total && <span><i className="playable"/>{revealed ? "Not placed" : "To place"}</span>}
    {wrong && <span><i className="picked"/>Your tap</span>}
    {placed.size > 0 && <span><i className="named"/>Placed</span>}
  </>;
  return <StudyLayout className="continent-layout" docked={docked}>
    <ContinentMap bounds={game.bounds} countries={game.deserts} selected={wrong} hint={label} solved={solved} names={names}
      onSelect={()=>{}} onTap={tap} legend={legend} />
    <aside className="study-panel continent-panel" id="study-sidebar">
      <div className="continent-round">
        <h2 className="desert-title">{desertsTitle}</h2>
        <div className="continent-round-controls">
          <span className="continent-count" aria-live="polite">{placed.size} of {game.total} placed</span>
          {!docked && restartButton}
        </div>
        {!docked && restartPrompt}
      </div>
      <div className="continent-turn">
        {game.complete ? <h2>All deserts placed</h2>
          : !revealed && <p className="desert-prompt">
            {pickedName ? <>Tap <b>{pickedName}</b> on the map.</> : "Pick a name, then tap its desert on the map."}
          </p>}
        <div aria-live="polite">{message}</div>
        {!docked && revealButton && <div className="continent-hints">{revealButton}</div>}
        {error && <p role="alert">{error} <button onClick={onReload}>Reload round</button></p>}
        {remaining.length > 0 && <NameList title={revealed ? "Remaining deserts" : "Names to place"} places={remaining}
          focus={revealed ? label?.id ?? null : picked} onPick={pick} />}
        {placedNames.length > 0 && <NameList title="Placed" places={placedNames} focus={label?.id ?? null}
          onPick={place=>{setLabel(place);setWrong(null);}} />}
      </div>
      {docked && <div className="continent-footer">
        {confirmingRestart ? restartPrompt : <>{revealButton}{restartButton}</>}
      </div>}
    </aside>
  </StudyLayout>;
}

export function DesertGame({api}: {api:Api}) {
  const [game,setGame] = useState<Game | null>(null);
  const [reload,setReload] = useState(0);
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");setGame(null);
    api("/desert-game").then(data=>{if (active) setGame(data);}).catch(e=>{if (active) setError(e.message);});
    return ()=>{active=false;};
  },[api,reload]);
  return <main className="study-page">
    <h1 className="sr-only">{desertsTitle}</h1>
    {error && <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
    {!error && !game && <p>Loading deserts…</p>}
    {game && <Round key={game.round} initial={game} api={api} onReload={()=>setReload(n=>n+1)} />}
  </main>;
}
