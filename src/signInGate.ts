// The hosted site sits behind Google's sign-in gate (Identity-Aware Proxy). A session
// at the gate lasts an hour. After that the gate turns away the page's requests until
// the page is opened again. Opening the page again passes through the sign-in page,
// which renews the session without asking for a password while the browser is still
// signed in there.
const renewedKey = "bunny-geo.sign-in-renewed-at";
// With this header the gate answers a request from the page with 401 instead of redirecting it to
// the sign-in page, which a request from the page cannot follow. The gate sends that
// answer itself, so the request does not reach the server.
const pageRequest = {"X-Requested-With": "XMLHttpRequest"};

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

export async function gatedFetch(url: string, init: RequestInit & {headers?: Record<string, string>} = {}) {
  const response = await fetch(url, {...init, headers: {...pageRequest, ...init.headers}});
  if (gateClosed(response)) {
    renewSignIn();
    throw Object.assign(Error("Your sign-in has expired. Reload the page to sign in again."), {status: 401});
  }
  return response;
}
