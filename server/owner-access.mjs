import path from "node:path";
import { fileURLToPath } from "node:url";

export const defaultDataDir = fileURLToPath(new URL("../data/local", import.meta.url));

export function ownerOperation(method, pathname) {
  return pathname === "/api/restore" || pathname === "/api/backup" ||
    pathname === "/api/fact-review" || pathname.startsWith("/api/fact-review/") ||
    (method !== "GET" && (pathname === "/api/places" || pathname.startsWith("/api/places/")));
}

export function ownerSocket(runtime, port) {
  const absolute = path.resolve(runtime, "owner", port + ".sock");
  const relative = path.relative(process.cwd(), absolute);
  const address = relative.length < absolute.length ? relative : absolute;
  if (Buffer.byteLength(address) > 103) throw Error("GEO_DATA_DIR is too long for a local owner socket.");
  return address;
}
