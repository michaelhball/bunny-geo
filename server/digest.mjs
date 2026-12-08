import {createHash} from "node:crypto";

// The SHA-256 digest of text or bytes, in hex. The phone build hashes text only.
export const sha256Hex = data => createHash("sha256").update(data).digest("hex");
