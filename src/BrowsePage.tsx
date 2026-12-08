import { useMemo } from "react";
import { Pause, Play, Search } from "lucide-react";
import { decks, kindName, kinds, modeNames } from "../server/card-modes.mjs";
import { Atlas } from "./Map";
import { plain, states } from "./format";

const vocabularyModes = decks.find(deck => deck.id === "vocabulary")!.modes;

type Props = {
  places: any[];
  cards: any[];
  catalogStatus: string;
  onRetry: () => void;
  search: string;
  onSearch: (search: string) => void;
  kind: string;
  onKind: (kind: string) => void;
  selected: any;
  onOpenPlace: (id: string) => void;
  onPausePlace: (place: any, pause: boolean) => void;
  busy: boolean;
  timeZone: string;
};

// The browse tab: a searchable list of places, and the selected place's map, details and cards.
// The search and type filter are kept by the caller so they survive a change of tab.
export function BrowsePage({
  places, cards, catalogStatus, onRetry, search, onSearch, kind, onKind, selected, onOpenPlace, onPausePlace, busy, timeZone,
}: Props) {
  const cardsByPlace = useMemo(() => {
    const byPlace = new Map<string,any[]>();
    for (const card of cards) {
      if (!byPlace.has(card.place_id)) byPlace.set(card.place_id, []);
      byPlace.get(card.place_id)!.push(card);
    }
    return byPlace;
  }, [cards]);
  // The place types the browse list can filter by: those its places have.
  const browseKinds = useMemo(() => kinds.filter(kind => places.some(p => p.kind === kind.id)), [places]);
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
  const placeCardCount = useMemo(() => cards.filter(c => c.mode !== "population" && !vocabularyModes.includes(c.mode)).length, [cards]);
  return (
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
                onChange={(e) => onSearch(e.target.value)}
              />
            </label>
            <select
              aria-label="Filter place type"
              value={kind}
              onChange={(e) => onKind(e.target.value)}
            >
              <option value="all">All types</option>
              {browseKinds.map(kind => (
                <option key={kind.id} value={kind.id}>
                  {kind.many}
                </option>
              ))}
            </select>
          </div>
          <div className="list-count">
            {catalogStatus === "loading" ? "Loading places…" : catalogStatus === "error" ?
              <button onClick={onRetry}>Retry loading places</button> : filtered.length === places.length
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
                  onClick={() => onOpenPlace(p.id)}
                >
                  <span>
                    {p.name}
                    <small>
                      {kindName(p.kind)} · {p.region}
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
                      {kindName(selected.kind)} · {selected.region}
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
                              : new Date(c.due).toLocaleDateString(undefined, { timeZone })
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
                      onPausePlace(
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
  );
}
