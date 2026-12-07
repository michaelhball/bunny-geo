import { useEffect, useState } from "react";
import { offersPreviewAccounts } from "./api";

// Settings section to switch or sign out of a local test account, shown when the server offers them.
export function LocalAccountControls() {
  const [available, setAvailable] = useState(offersPreviewAccounts());
  const [signOutError, setSignOutError] = useState("");
  useEffect(() => {
    // Let an existing preview opened before capability headers finish its session.
    if (offersPreviewAccounts() || location.port !== "4392") return;
    const controller = new AbortController();
    // The local chooser advertises its session actions as HTML forms.
    // A regular server may return the SPA shell for this URL.
    fetch("/preview/accounts", {signal:controller.signal, cache:"no-store"})
      .then(async response => {
        if (!response.ok || response.redirected) return;
        const doc = new DOMParser().parseFromString(await response.text(),"text/html");
        if (!controller.signal.aborted) setAvailable(!!doc.querySelector('form[method="post"][action="/preview/sign-out"]'));
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!available) return null;
  return <section className="settings-section">
    <h2>Local test account</h2>
    <div className="account-actions">
      <a className="secondary" href="/preview/accounts">Switch account</a>
      <button className="secondary" onClick={async () => {
        try {
          // A native form from the app's no-referrer page sends an opaque Origin.
          const response = await fetch("/preview/sign-out", {method:"POST",referrerPolicy:"same-origin"});
          if (!response.ok) throw Error();
          location.replace("/preview/accounts");
        } catch { setSignOutError("Could not sign out. Try again."); }
      }}>Sign out</button>
    </div>
    {signOutError && <p role="alert">{signOutError}</p>}
  </section>;
}
