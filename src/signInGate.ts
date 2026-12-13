// The hosted site sits behind Google's sign-in gate (Identity-Aware Proxy). A session at the gate
// lasts an hour. After that the gate turns away the page's requests. The page then renews the
// session in a hidden frame that opens the site in the gate's refresh mode. The frame passes
// through the sign-in page, which renews the session without asking for a password while the
// browser is still signed in there. The frame can read that sign-in only because the sign-in page
// (signin.geo.agiantbunny.com) is on the same site as the study site (geo.agiantbunny.com). When
// the sign-in page answers that the browser has to sign in again, or the gate stays closed for
// refreshMs, the page reloads instead, which shows the sign-in page.
const renewedKey = "bunny-geo.sign-in-renewed-at";
// With this header the gate answers a request from the page with 401 instead of redirecting it to
// the sign-in page, which a request from the page cannot follow. The gate sends that
// answer itself, so the request does not reach the server.
const pageRequest = {"X-Requested-With": "XMLHttpRequest"};
const refreshMs = 10_000, checkMs = 1_000;
let refreshing: Promise<boolean> | null = null;

export function gateClosed(response: Response) {
  return response.status === 401 && response.headers.has("X-Goog-IAP-Generated-Response");
}

// Reloads the page to renew the session. A reload that lands on a closed gate again
// within a minute shows the error instead, so a failed renewal cannot reload in a loop.
export function renewSignIn() {
  try {
    if (Date.now() - (Number(sessionStorage.getItem(renewedKey)) || 0) < 60_000) return false;
    sessionStorage.setItem(renewedKey, String(Date.now()));
  } catch { return false; }
  location.reload();
  return true;
}

// Renews the session in a hidden frame. Gives true once the gate lets a request through again,
// checked once a second, and false when the sign-in page in the frame answers that the browser
// has to sign in again or after refreshMs. Requests that find the gate closed meanwhile share
// the one renewal.
function refreshSession() {
  return refreshing ??= new Promise<boolean>(resolve => {
    const frame = document.createElement("iframe");
    const started = Date.now();
    let done = false, timer: ReturnType<typeof setTimeout> | undefined;
    function finish(renewed: boolean) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      removeEventListener("message", answer);
      frame.remove();
      refreshing = null;
      resolve(renewed);
    }
    function answer(event: MessageEvent) {
      if (event.source === frame.contentWindow && event.data?.bunnyGeoSignIn) finish(false);
    }
    async function check() {
      try {
        const response = await fetch("/favicon.svg", {cache: "no-store", headers: pageRequest});
        if (!gateClosed(response)) return finish(true);
      } catch { /* A check that fails counts as a closed gate. */ }
      if (done) return;
      if (Date.now() - started < refreshMs) timer = setTimeout(check, checkMs);
      else finish(false);
    }
    addEventListener("message", answer);
    frame.hidden = true;
    frame.src = "/?gcp-iap-mode=DO_SESSION_REFRESH";
    document.body.append(frame);
    timer = setTimeout(check, checkMs);
  });
}

export async function gatedFetch(url: string, init: RequestInit & {headers?: Record<string, string>} = {}) {
  const send = () => fetch(url, {...init, headers: {...pageRequest, ...init.headers}});
  let response = await send();
  // The gate answered in place of the server, so the request goes again after a renewal.
  if (gateClosed(response) && await refreshSession()) response = await send();
  if (gateClosed(response)) {
    renewSignIn();
    throw Object.assign(Error("Your sign-in has expired. Reload the page to sign in again."), {status: 401});
  }
  return response;
}
