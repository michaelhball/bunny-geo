import { ArrowRight, ExternalLink } from "lucide-react";
import { kinds, modeNames } from "../server/card-modes.mjs";
import cityCountries from "./cityCountries.json";
import { mapDeck, mapModes, studyDecks } from "./decks";
import { LocalAccountControls } from "./LocalAccountControls";
import { Name } from "./Name";
import { navigate } from "./navigation";
import "./settings.css";

const countryNames = new Intl.DisplayNames(["en"], {type:"region"});
const cityOptions = cityCountries.map(code=>({code,name:countryNames.of(code) || code})).sort((a,b)=>a.name.localeCompare(b.name));

type Props = {
  settings: any;
  regions: string[];
  enabledDecks: typeof studyDecks;
  timeZone: string;
  storage: "local" | "cloud" | "test" | null;
  linkedSignIn: boolean;
  busy: boolean;
  onSave: (patch: any) => void;
};

// The settings tab. Every change is saved as soon as it is made.
export function SettingsPage({settings, regions, enabledDecks, timeZone, storage, linkedSignIn, busy, onSave}: Props) {
  const selectedCityCountries: string[] = settings.cityCountries ?? (settings.cityCountry ? [settings.cityCountry] : []);
  return (
    <main className="settings-page">
      <h1 className="sr-only">settings</h1>
      <div className="page-content">
        <section className="settings-section help-link">
          <button className="text-button" onClick={() => navigate("about")}>how <Name /> works <ArrowRight size={14} /></button>
        </section>
        <section className="settings-section">
          <h2>study</h2>
          <p>
            Each study day starts at 4am ({timeZone}). Reviews before
            4am count toward the previous day.
          </p>
          <label className="setting-row">
            <span>
              New cards per day
            </span>
            <input
              aria-label="New cards per day"
              type="number"
              min="0"
              max="500"
              defaultValue={settings.newPerDay}
              key={"new" + settings.newPerDay}
              onBlur={(e) => {
                if (Number(e.target.value) !== settings.newPerDay)
                  onSave({ newPerDay: Number(e.target.value) });
              }}
            />
          </label>
          <label className="setting-row">
            <span>
              Reviews per day
              <small>Old cards due for review. Short learning repeats do not count.</small>
            </span>
            <input
              aria-label="Reviews per day"
              type="number"
              min="0"
              max="5000"
              defaultValue={settings.reviewsPerDay}
              key={"reviews" + settings.reviewsPerDay}
              onBlur={(e) => {
                if (Number(e.target.value) !== settings.reviewsPerDay)
                  onSave({ reviewsPerDay: Number(e.target.value) });
              }}
            />
          </label>
          <label className="setting-row">
            <span>
              Target retention
              <small>Higher values mean more frequent reviews.</small>
            </span>
            <select
              aria-label="Target retention"
              value={settings.retention}
              onChange={(e) =>
                onSave({ retention: Number(e.target.value) })
              }
            >
              {[0.8, 0.85, 0.9, 0.95, 0.97].map((n) => (
                <option key={n} value={n}>
                  {Math.round(n * 100)}%
                </option>
              ))}
            </select>
          </label>
          <div className="setting-row">
            <span>
              Parts of the world
              <small>Leave empty to study the whole world.</small>
            </span>
            <div className="checkbox-stack">
              {regions
                .map((region) => (
                  <label key={region}>
                    <input
                      type="checkbox"
                      checked={settings.regions.includes(region)}
                      onChange={(e) =>
                        onSave({
                          regions: e.target.checked
                            ? [...settings.regions, region]
                            : settings.regions.filter(
                                (r: string) => r !== region,
                              ),
                        })
                      }
                    />
                    {region}
                  </label>
                ))}
            </div>
          </div>
          <label className="setting-row">
            <span>
              Separate reverse cards
              <small>
                Wait until another day before showing the other direction.
              </small>
            </span>
            <input
              type="checkbox"
              checked={settings.burySiblings}
              onChange={(e) =>
                onSave({ burySiblings: e.target.checked })
              }
            />
          </label>
        </section>
        <section className="settings-section" aria-labelledby="map-directions-title">
          <h2 id="map-directions-title">Question directions</h2>
          {[mapDeck, ...enabledDecks].map(deck => {
            const selected = deck.modes.filter(mode => settings.modes.includes(mode));
            return (
              <fieldset className="direction-group" key={deck.id}>
                {enabledDecks.length > 0 && <legend>{deck.name}</legend>}
                <div className="option-list">
                  {deck.modes.map(mode => {
                    const checked = selected.includes(mode);
                    const lastDirection = checked && (settings.modes.length === 1 ||
                      (deck.id !== "geography" && selected.length === 1));
                    return (
                      <label key={mode}>
                        <input type="checkbox" checked={checked} disabled={busy || lastDirection}
                          onChange={e => onSave({modes:e.target.checked
                            ? [...settings.modes, mode] : settings.modes.filter((m:string) => m !== mode)})} />
                        {modeNames[mode]}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            );
          })}
        </section>
        <section className="settings-section" aria-labelledby="place-types-title">
          <h2 id="place-types-title">Place types</h2>
          <div className="option-list place-type-options">
            {kinds.filter(kind => kind.selectable).map(({id, many}) => (
              <label key={id}>
                <input type="checkbox" checked={settings.kinds.includes(id)} disabled={busy}
                  onChange={e => onSave({kinds:e.target.checked
                    ? [...settings.kinds, id] : settings.kinds.filter((k:string) => k !== id)})} />
                {many}
              </label>
            ))}
          </div>
          <section className="cities-by-country" aria-labelledby="cities-title">
            <h3 id="cities-title">Cities by country</h3>
            <p>Study up to ten cities per selected country.</p>
            <div className="checkbox-stack">
              {cityOptions.filter(({code}) => selectedCityCountries.includes(code)).map(({code,name}) => (
                <label key={code}>
                  <input type="checkbox" checked disabled={busy}
                    onChange={() => onSave({cityCountries:selectedCityCountries.filter((c) => c !== code)})} />
                  {name}
                </label>
              ))}
              <select aria-label="Add a country for city study" value="" disabled={busy}
                onChange={e => onSave({cityCountries:[...selectedCityCountries,e.target.value]})}>
                <option value="" disabled>Add country…</option>
                {cityOptions.filter(({code}) => !selectedCityCountries.includes(code)).map(({code,name}) =>
                  <option key={code} value={code}>{name}</option>)}
              </select>
            </div>
          </section>
        </section>
        <section className="settings-section" aria-labelledby="other-decks-title">
          <h2 id="other-decks-title">Other study decks</h2>
          <div className="option-list">
            {studyDecks.map(deck => (
              <label key={deck.id}>
                <input type="checkbox" checked={enabledDecks.includes(deck)} disabled={busy}
                  onChange={e => {
                    const remaining = settings.modes.filter((mode:string) => !deck.modes.includes(mode));
                    const modes = e.target.checked ? [...remaining, ...deck.modes] : remaining;
                    onSave({modes:modes.length ? modes : mapDeck.defaults ?? mapModes});
                  }} />
                {deck.name}
              </label>
            ))}
          </div>
          <a className="vocabulary-list-link" href="/vocabulary.html">View words and definitions</a>
        </section>
        {import.meta.env.MODE === "ios" ? <section className="settings-section">
          <h2>Data</h2>
          <p>Your reviews, settings and game progress are saved on this device.</p>
        </section> : <><section className="settings-section">
          <h2>Data</h2>
          <p><a href="/lake-review.html">Review lake sizes and cutoff</a></p>
          <p>Your progress is saved in SQLite. The server takes a snapshot on the first launch of each study day.</p>
        </section>
        <section className="settings-section">
          <h2>API access</h2>
          <p>
            The JSON API supports study and browsing. Use the local CLI to edit the collection and manage backups.
          </p>
          <code>http://127.0.0.1:4387/api</code>
          <a
            className="text-button"
            href="/api/docs"
            target="_blank"
            rel="noreferrer"
          >
            API reference <ExternalLink size={13} />
          </a>
        </section></>}
        <section className="settings-section about">
          <h2>Sources</h2>
          <p>
            Place names and notes:{" "}
            <a
              href="https://github.com/anki-geo/ultimate-geography"
              target="_blank"
              rel="noreferrer"
            >
              Ultimate Geography
            </a>
            . Map shapes:{" "}
            <a
              href="https://www.naturalearthdata.com/"
              target="_blank"
              rel="noreferrer"
            >
              Natural Earth
            </a>
            . Scheduling:{" "}
            <a
              href="https://github.com/open-spaced-repetition/ts-fsrs"
              target="_blank"
              rel="noreferrer"
            >
              FSRS-6
            </a>
            .
          </p>
          <p>
            Natural Earth is a generalized atlas. Disputed boundaries
            follow its conventions. Celtic Sea, Bering Strait, Balkan
            Peninsula, and Oceania use approximate study markers.
          </p>
          <p><a href="https://github.com/michaelhball/bunny-geo/blob/main/PRIVACY.md" target="_blank" rel="noreferrer">Privacy policy</a></p>
        </section>
        {storage === "cloud" && location.hostname === "127.0.0.1" && <LocalAccountControls />}
        {linkedSignIn && <section className="settings-section">
          <h2>{storage === "test" ? "Test account" : "Account"}</h2>
          <a className="secondary" href="/?gcp-iap-mode=GCIP_SIGNOUT">Sign out</a>
        </section>}
      </div>
    </main>
  );
}
