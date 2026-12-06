import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";

type Props = {
  children: ReactNode;
  mapCard?: boolean;
  docked?: boolean;
  className?: string;
  mapAction?: { label: string; enabled: boolean; submit: () => void };
};

const tabletPortrait = matchMedia("(any-pointer: coarse) and (min-width: 721px) and (orientation: portrait)");
const tabletLandscape = matchMedia("(any-pointer: coarse) and (min-height: 600px) and (min-width: 721px) and (orientation: landscape)");

function subscribeTabletOrientation(update: () => void) {
  for (const media of [tabletPortrait, tabletLandscape]) media.addEventListener("change", update);
  return () => {
    for (const media of [tabletPortrait, tabletLandscape]) media.removeEventListener("change", update);
  };
}
function tabletOrientation() {
  if (tabletPortrait.matches) return "portrait";
  if (tabletLandscape.matches) return "landscape";
  return null;
}
export function useTabletOrientation() {
  return useSyncExternalStore(subscribeTabletOrientation, tabletOrientation);
}

const phonePortrait = matchMedia("(max-width: 720px) and (orientation: portrait)");
function subscribePhonePortrait(update: () => void) {
  phonePortrait.addEventListener("change", update);
  return () => phonePortrait.removeEventListener("change", update);
}
export function usePhonePortrait() {
  return useSyncExternalStore(subscribePhonePortrait, () => phonePortrait.matches);
}

export function StudyLayout({children, mapCard, docked = false, className = "", mapAction}: Props) {
  const layout = useRef<HTMLDivElement>(null);
  const [closed, setClosed] = useState(false);
  const drag = useRef<{start: number; width: number; moved: boolean} | null>(null);
  const suppressClick = useRef(false);

  useEffect(() => {
    function focusAnswer(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "t" || event.altKey || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.defaultPrevented || event.isComposing || event.repeat) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.isContentEditable || active.matches("input, textarea, select"))) return;
      const answer = layout.current?.querySelector<HTMLInputElement>('input[aria-keyshortcuts~="T"]:read-write');
      if (!answer) return;
      event.preventDefault();
      // Reveal the input before focusing so the very next keystroke reaches it.
      if (closed) flushSync(() => setClosed(false));
      answer.focus();
    }
    window.addEventListener("keydown", focusAnswer);
    return () => window.removeEventListener("keydown", focusAnswer);
  }, [closed]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const element = layout.current;
    if (!viewport || !element) return;
    const resize = () => {
      element.style.setProperty("--visual-height", viewport.height + "px");
      element.style.setProperty("--visual-top", viewport.offsetTop + "px");
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);

  function begin(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary || e.button !== 0 || !layout.current) return;
    const measured = layout.current.querySelector<HTMLElement>(".study-panel")!.offsetWidth;
    drag.current = {start: e.clientX, width: closed ? 0 : measured, moved: false};
    suppressClick.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent<HTMLButtonElement>) {
    const gesture = drag.current, box = layout.current;
    if (!gesture || !box || !e.isPrimary) return;
    const delta = gesture.start - e.clientX;
    if (!gesture.moved && Math.abs(delta) < 6) return;
    gesture.moved = true;
    box.style.setProperty("--drag-width", `clamp(0px, ${gesture.width + delta}px, var(--open-width))`);
    box.dataset.dragging = "true";
  }
  function finish(e: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const gesture = drag.current, box = layout.current;
    if (!gesture || !box) return;
    if (gesture.moved && !cancelled) {
      const delta = e.clientX - gesture.start;
      setClosed(Math.abs(delta) >= 24 ? delta > 0 : closed);
    }
    suppressClick.current = gesture.moved || cancelled;
    delete box.dataset.dragging;
    box.style.removeProperty("--drag-width");
    drag.current = null;
  }

  return <div ref={layout} className={`study-layout ${docked ? "tablet-study-dock" : "adjustable-layout"} ${className}`}
    data-map-card={mapCard || undefined} data-closed={closed || undefined}>
    {children}
    {!docked && <button type="button" className="drawer-handle" aria-label={closed ? "Show sidebar" : "Hide sidebar"}
      aria-expanded={!closed} aria-controls="study-sidebar" title={closed ? "Show sidebar" : "Hide sidebar"}
      onPointerDown={begin} onPointerMove={move} onPointerUp={e => finish(e)}
      onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}
      onClick={e => { if (!suppressClick.current || e.detail === 0) setClosed(!closed); suppressClick.current = false; }}>
      {closed ? <ChevronLeft size={20}/> : <ChevronRight size={20}/>}
    </button>}
    {!docked && closed && mapAction && <button className="primary map-check" disabled={!mapAction.enabled}
      onClick={() => { setClosed(false); mapAction.submit(); }}>{mapAction.label}</button>}
  </div>;
}

export function DismissKeyboard() {
  return <button type="button" className="text-button dismiss-keyboard"
    onPointerDown={e => e.preventDefault()}
    onClick={e => { e.currentTarget.form?.querySelector("input")?.blur(); e.currentTarget.blur(); }}>Hide keyboard</button>;
}
