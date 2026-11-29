import { request } from "node:http";
import { defaultDataDir, ownerOperation, ownerSocket } from "../server/owner-access.mjs";

export async function localApi(route, options = {}, env = process.env) {
  const base = new URL(env.GEO_URL || "http://127.0.0.1:4387");
  const url = new URL(route, base);
  if (url.origin !== base.origin) throw Error("Use a path on the configured Migs Geo server.");
  const method = options.method || "GET";
  if (!ownerOperation(method, url.pathname)) return fetch(url, options);
  if (base.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(base.hostname))
    throw Error("Manage the collection on the server computer using its local data directory.");
  const socketPath = ownerSocket(env.GEO_DATA_DIR || defaultDataDir, base.port || "80");
  return new Promise((resolve, reject) => {
    const req = request({ socketPath, path: url.pathname + url.search, method,
      headers: options.headers, signal: options.signal }, res => {
      const chunks = [];
      res.on("error", reject);
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve(new Response(Buffer.concat(chunks), { status: res.statusCode })));
    });
    req.on("error", reject);
    req.end(options.body);
  });
}
