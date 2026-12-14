import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { worldOverview } from "./src/worldOverview.ts";

const world = readFileSync("public/data/world.json");
const worldHash = createHash("sha256").update(world).digest("hex").slice(0, 20);
const overview = JSON.stringify(worldOverview(JSON.parse(world.toString())));
const overviewName = "assets/world-overview-" + createHash("sha256").update(overview).digest("hex").slice(0, 20) + ".json";
function compressFile(path: string, bytes: Buffer) {
  writeFileSync(path + ".gz", gzipSync(bytes, {level:9}));
  writeFileSync(path + ".br", brotliCompressSync(bytes, {params:{[constants.BROTLI_PARAM_QUALITY]:9}}));
}
export default defineConfig(({command}) => ({
  define: {
    __WORLD_URL__: JSON.stringify(command === "build" ? "/data/world.json?v=" + worldHash : "/data/world.json"),
    __OVERVIEW_URL__: JSON.stringify(command === "build" ? "/" + overviewName : "/data/world.json"),
  },
  plugins: [react(), {
    name: "compress-static-map-and-bundles",
    generateBundle() { this.emitFile({type:"asset", fileName:overviewName, source:overview}); },
    writeBundle({dir}) {
      if (!dir) return;
      const map = join(dir, "data/world.json");
      compressFile(map, world);
      writeFileSync(map + ".version", worldHash);
      const assets = join(dir, "assets");
      for (const name of readdirSync(assets).filter(name => /\.(js|css|svg|json|ttf)$/.test(name))) {
        const path = join(assets, name);
        compressFile(path, readFileSync(path));
      }
    },
  }],
  server: {
    host: "127.0.0.1",
    fs: { allow: ["src", "public", "node_modules", "index.html"] },
    watch: { usePolling: true, ignored: ["**/data/local/**", "**/.runtime/**"] },
  },
  build: { target: "es2022" },
}));
