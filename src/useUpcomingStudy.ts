import {useEffect, useRef} from "react";

type Card = {id:string; mode:string; version:number; flag?:string; choices?:{flag?:string}[]};
type Prompt = {token:string; card:Card};
type PinOutline = {id:string; version:number; geometry:any};
type PreviewApi = (route:string, method:string, data:unknown, signal?:AbortSignal) => Promise<any>;

// Both caches are tied to the issued token or its deterministic predecessor.
// The server confirms a candidate at Check and again when the rating is saved.
export function useUpcomingStudy(studying:boolean, question:Prompt | null, shuffle:string, api:PreviewApi, startKey?:string) {
  const prompts = useRef(new Map<string, Prompt>());
  const outlines = useRef(new Map<string, any>());
  const loading = useRef(new Map<string, AbortController>());
  const flags = useRef(new Map<string, HTMLImageElement>());
  const preview = useRef<AbortController | null>(null);

  function rememberOutline(token:string, geometry:any) {
    outlines.current.set(token, geometry);
    if (outlines.current.size > 8) outlines.current.delete(outlines.current.keys().next().value!);
  }

  function warmAssets(batch:Prompt[]) {
    for (const {card} of batch) {
      const urls = card.mode === "flag" ? card.choices?.map(choice => choice.flag) : [card.flag];
      for (const url of urls ?? []) {
        if (!url || flags.current.has(url)) continue;
        const image = new Image();
        image.fetchPriority = "low";
        image.onerror = () => { if (flags.current.get(url) === image) flags.current.delete(url); };
        flags.current.set(url, image);
        image.src = url;
      }
    }
    const missing = batch.filter(p => p.card.mode === "locate" && !outlines.current.has(p.token) && !loading.current.has(p.token));
    if (!missing.length) return;
    const controller = new AbortController();
    for (const p of missing) loading.current.set(p.token, controller);
    const cards = missing.map(({card}) => ({id:card.id, version:card.version}));
    api("/study/pin-outlines", "POST", {cards}, controller.signal).then(reply => {
      if (controller.signal.aborted) return;
      for (const p of missing) {
        const match = (reply as PinOutline[]).find(r => r.id === p.card.id && r.version === p.card.version);
        if (match?.geometry) rememberOutline(p.token, match.geometry);
      }
    }).catch(() => { /* An unprepared check includes the authoritative outline. */ }).finally(() => {
      for (const p of missing) if (loading.current.get(p.token) === controller) loading.current.delete(p.token);
    });
  }

  useEffect(() => {
    if (!studying) return;
    return () => {
      for (const controller of loading.current.values()) controller.abort();
      loading.current.clear();
      outlines.current.clear();
      prompts.current.clear();
      flags.current.clear();
    };
  }, [studying]);

  useEffect(() => {
    if (!studying || !question?.token) return;
    const token = question.token;
    const held = new Map<string, Prompt>();
    let cursor = token;
    while (held.size < 4) {
      const next = prompts.current.get(cursor);
      if (!next || held.has(next.token)) break;
      held.set(next.token, next);
      cursor = next.token;
    }
    const refill = held.size < 3;
    const needPin = question.card.mode === "locate" && !outlines.current.has(token) && !loading.current.has(token);
    if (!refill && !needPin) {
      warmAssets([...held.values()]);
      return;
    }
    const controller = new AbortController();
    preview.current = controller;
    api("/study/upcoming", "POST", {
      token, shuffle, startKey, ...(needPin && {includePinGeometry:true}),
      ...(refill ? {heldTokens:[...held.keys()]} : {limit:0}),
    }, controller.signal).then(reply => {
      if (controller.signal.aborted) return;
      if (reply.pinGeometry?.geometry && reply.pinGeometry.version === question.card.version)
        rememberOutline(token, reply.pinGeometry.geometry);
      if (!refill) {
        warmAssets([...held.values()]);
        return;
      }
      const batch:Prompt[] = [];
      let previous = token;
      for (const item of reply.prompts ?? reply) {
        const prompt = item.card ? item : held.get(item.token);
        if (!prompt) break;
        batch.push(prompt);
        prompts.current.set(previous, prompt);
        previous = prompt.token;
      }
      prompts.current.delete(previous);
      while (prompts.current.size > 12) prompts.current.delete(prompts.current.keys().next().value!);
      warmAssets(batch);
    }).catch(() => { /* Normal check and rate responses also supply the next question. */ });
    return () => { controller.abort(); preview.current = null; };
  }, [studying, question?.token, shuffle, api]);

  function outlineForCheck(token:string) {
    const geometry = outlines.current.get(token);
    if (!geometry) {
      // Let a quick check take the connection while its own outline is in flight.
      preview.current?.abort();
      loading.current.get(token)?.abort();
    }
    return geometry;
  }
  return {prompts:prompts.current, outlineForCheck};
}
