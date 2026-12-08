import { request } from "node:http";
import { defaultDataDir, ownerOperation, ownerSocket } from "../server/owner-access.mjs";

export async function localApi(route, options = {}, env = process.env) {
  const base = new URL(env.GEO_URL || "http://127.0.0.1:4387");
  const url = new URL(route, base);
  if (url.origin !== base.origin) throw Error("Use a path on the configured bunnygeo server.");
  const method = options.method || "GET";
  if (!ownerOperation(method, url.pathname)) return fetch(url, options);
  if (base.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
    throw Error("Manage the collection on the server computer using its local data directory.");
  const socketPath = ownerSocket(env.GEO_DATA_DIR || defaultDataDir, base.port || "80");
  const headers = { ...options.headers };
  if (options.body !== undefined) headers["Content-Length"] = Buffer.byteLength(options.body);
  return new Promise((resolve, reject) => {
    const failed = cause => reject(new Error(`${method} ${url.pathname}: ${cause.message}`, { cause }));
    const req = request({ socketPath, agent: false, path: url.pathname + url.search, method,
      headers, signal: options.signal }, res => {
      const chunks = [];
      res.on("error", failed);
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })));
    });
    req.on("error", failed);
    req.end(options.body);
  });
}

/**
 * Sends a JSON request to the local server and returns the reply's status and parsed body.
 * A string body goes as it is; any other body is sent as JSON. `options` adds fetch options
 * such as a signal, and `env` names the server as localApi reads it.
 */
export async function localJson(route, method = "GET", body, env = process.env, options = {}) {
  const response = await localApi(route, {
    ...options, method,
    headers: { "Content-Type": "application/json", ...options.headers },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  }, env);
  return { ok: response.ok, status: response.status, data: await response.json() };
}
