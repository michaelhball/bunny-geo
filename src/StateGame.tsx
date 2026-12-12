import {useEffect, useState} from "react";
import {Round, type Api, type Game} from "./ContinentGame";
import type {Bounds, GameCountry} from "./ContinentMap";
import {kindName, questionWords} from "../server/card-modes.mjs";

// The game leaves out Alaska and Hawaii.
export const statesTitle = `Contiguous ${kindName("usState", "many")}`;
const words = {
  question: questionWords({mode:"identify", kind:"usState"}),
  select: `Select a ${kindName("usState")}`,
  complete: `All contiguous ${kindName("usState", "many")} named`,
  restart: `Clear your named ${kindName("usState", "many")}?`,
};

type Loaded = Game & {bounds:Bounds};

// The contiguous US states on one map: select a state and type its name, as in the countries game.
export function StateGame({api}: {api:Api}) {
  const [loaded,setLoaded] = useState<Loaded | null>(null);
  const [reload,setReload] = useState(0);
  const [error,setError] = useState("");
  useEffect(() => {
    let active = true;
    setError("");
    setLoaded(null);
    api("/state-game").then(({states, ...game}:{states:GameCountry[]} & Omit<Loaded, "countries">) => {
      if (active) setLoaded({...game, countries:states});
    }).catch(e=>{if (active) setError(e.message);});
    return ()=>{active=false;};
  },[api,reload]);
  return <main className="study-page">
    <h1 className="sr-only">{statesTitle}</h1>
    {error && <p role="alert">{error} <button onClick={()=>setReload(n=>n+1)}>Retry</button></p>}
    {!error && !loaded && <p>Loading…</p>}
    {loaded && <Round initial={loaded} region={{id:"us-states", name:statesTitle, bounds:loaded.bounds, total:loaded.total}}
      route="/state-game" idField="stateId" words={words} api={api} onReload={()=>setReload(n=>n+1)}>
      <h2 className="game-title">{statesTitle}</h2>
    </Round>}
  </main>;
}
