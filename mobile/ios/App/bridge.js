// WebKit omits POST bodies from custom URL scheme tasks. Pass study requests
// through the reply-capable bridge; map and UI assets use the bundle scheme.
const bundleFetch = window.fetch.bind(window);
window.fetch = async (input, options) => {
  const url = new URL(input instanceof Request ? input.url : input, location.href);
  if (url.protocol !== "bunnygeo:" || url.host !== "app" || !url.pathname.startsWith("/api/")) {
    return bundleFetch(input, options);
  }
  const request = new Request(input, options);
  const text = await request.text();
  let json, status;
  try {
    const reply = await window.webkit.messageHandlers.study.postMessage({
      route: url.pathname + url.search, method: request.method, body: text ? JSON.parse(text) : {}
    });
    status = reply.status;
    json = reply.json ?? JSON.stringify({error: reply.error});
  } catch (error) {
    json = JSON.stringify({error: error.message});
    // Keep an unacknowledged rating available to retry after a storage error.
    status = 500;
  }
  return new Response(json, {status, headers: {"Content-Type": "application/json"}});
};
