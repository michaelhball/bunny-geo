// Packs public/data/world.json into the binary map file both phone apps draw their map from.
// Usage: node scripts/pack-atlas.mjs <output file>
//
// The file holds shapes, each a style byte, a minimum zoom byte, a ring count and rings of
// big-endian float x, y pairs (longitude east, latitude south), ending with style 255. Styles:
// 0 a land polygon outlined on its own, 1 a land polygon that a country boundary outlines,
// 2 a country's outer boundary, 3 an internal or subdivision border, 4 a lake. The names of the
// land polygons follow: a feature count, then each feature's name (Java modified UTF-8) and
// its polygon count, in the order the land polygons were written.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function packAtlas(world) {
  const chunks = [];
  let size = 0;
  const push = buffer => { chunks.push(buffer); size += buffer.length; };
  const byte = value => push(Buffer.from([value]));
  const int = value => { const b = Buffer.alloc(4); b.writeInt32BE(value); push(b); };
  const polygon = (style, minZoom, rings) => {
    byte(style);
    byte(minZoom);
    int(rings.length);
    for (const ring of rings) {
      int(ring.length);
      const b = Buffer.alloc(ring.length * 8);
      ring.forEach(([x, y], i) => { b.writeFloatBE(x, i * 8); b.writeFloatBE(-y, i * 8 + 4); });
      push(b);
    }
  };
  // Java's DataOutputStream.writeUTF: a two-byte length, then each UTF-16 unit in one to three bytes.
  const utf = text => {
    const bytes = [];
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c >= 1 && c <= 0x7f) bytes.push(c);
      else if (c <= 0x7ff) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    const b = Buffer.alloc(2);
    b.writeUInt16BE(bytes.length);
    push(b);
    push(Buffer.from(bytes));
  };
  const grouped = new Set(world.boundaries.flatMap(b => b.members));
  world.features.forEach((feature, index) => {
    for (const rings of feature.geometry.coordinates) polygon(grouped.has(index) ? 1 : 0, 0, rings);
  });
  for (const boundary of world.boundaries) {
    for (const line of boundary.outer) polygon(2, 0, [line]);
    for (const line of boundary.inner) polygon(3, 0, [line]);
  }
  // The edges of breakaway regions, such as Transnistria, inside the country that claims them.
  for (const line of world.breakawayBorders) polygon(3, 0, [line]);
  for (const band of world.lakes) {
    for (const rings of band.geometry.coordinates) polygon(4, band.minZoom, rings);
  }
  for (const lines of Object.values(world.subdivisionBorders)) {
    for (const line of lines) polygon(3, 3, [line]);
  }
  byte(255);
  int(world.features.length);
  for (const feature of world.features) {
    utf(feature.properties.name);
    int(feature.geometry.coordinates.length);
  }
  return Buffer.concat(chunks, size);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const output = process.argv[2];
  if (!output) throw new Error("Usage: node scripts/pack-atlas.mjs <output file>");
  mkdirSync(path.dirname(path.resolve(output)), {recursive: true});
  writeFileSync(output, packAtlas(JSON.parse(readFileSync(path.join(root, "public/data/world.json"), "utf8"))));
}
