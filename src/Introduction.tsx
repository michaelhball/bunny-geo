import { ArrowRight, Lightbulb } from "lucide-react";
import { about, firstDone, welcome } from "../server/onboarding.mjs";
import { Named } from "./Name";
import { navigate } from "./navigation";
import "./settings.css";
import "./introduction.css";

// The welcome before an account's first question.
export function WelcomeDialog({busy, onStart}: {busy: boolean; onStart: () => void}) {
  return (
    <div className="intro-backdrop">
      <section className="intro-dialog" role="dialog" aria-modal="true" aria-labelledby="intro-title"
        tabIndex={-1} ref={dialog => dialog?.focus()}>
        <h2 id="intro-title">{welcome.title}</h2>
        {welcome.lines.map(line => <p key={line}><Named text={line} /></p>)}
        <button className="primary full" disabled={busy} onClick={onStart}>
          {welcome.start} <ArrowRight size={17} />
        </button>
        <button className="text-button" onClick={() => navigate("about")}><Named text={welcome.about} /></button>
      </section>
    </div>
  );
}

const tipLabel = <span className="intro-tip-label"><Lightbulb size={14} aria-hidden="true" /> tip</span>;

// One line of the introduction, in a box that points at the buttons below it.
export function IntroHint({text}: {text: string}) {
  return <div className="intro-tip pointing" role="note">{tipLabel}<p><Named text={text} /></p></div>;
}

// The note on the first screen that says no question is waiting.
export function FirstDoneNote() {
  return (
    <div className="intro-tip first-done" role="note">
      {tipLabel}
      {firstDone.lines.map(line => <p key={line}><Named text={line} /></p>)}
    </div>
  );
}

// The "how bunnygeo works" page, reached from settings and from the welcome.
export function AboutPage({onAgain}: {onAgain: () => void}) {
  return (
    <main className="settings-page about-page">
      <div className="page-content">
        <h1><Named text={about.title} /></h1>
        <section className="settings-section">
          {about.sections.map(section => (
            <div className="about-part" key={section.heading}>
              <h2>{section.heading}</h2>
              {section.text.split("\n\n").map(paragraph => <p key={paragraph}><Named text={paragraph} /></p>)}
            </div>
          ))}
          <button className="secondary" onClick={onAgain}>{about.again}</button>
        </section>
      </div>
    </main>
  );
}
