// The QuickJS host exposes SQLite, the system time zone and two cryptographic primitives.
export const randomUUID = () => deviceUuid();
export function createHash() {
  let text = "";
  return {
    update(value) { text += value; return this; },
    digest(format) {
      const hex = deviceHash(text);
      if (format === "hex") return hex;
      return {readUInt32LE: () => parseInt(hex.slice(0,8).match(/../g).reverse().join(""),16)};
    },
  };
}

export function isDeepStrictEqual(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && isDeepStrictEqual(a[k],b[k]));
}
