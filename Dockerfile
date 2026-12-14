FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389 AS patched-node
RUN apt-get update \
    && apt-get -y upgrade \
    && rm -rf /var/lib/apt/lists/*

FROM patched-node AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src ./src
# The website shows the card wording and draws the country outlines the study engine defines.
COPY server/card-modes.mjs server/outline-shape.mjs server/onboarding.mjs ./server/
COPY data/terrain.json ./data/
COPY public ./public
RUN npm run build

FROM patched-node AS runtime
ENV NODE_ENV=production PORT=4387 GEO_HOST=0.0.0.0 GEO_DATA_DIR=/data TZ=UTC
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY scripts/geo.mjs scripts/local-api.mjs ./scripts/
COPY data/places.json data/approved-facts.json data/vocabulary.json ./data/
COPY public/api.json ./public/api.json
# The place catalog every collection reads its places from, built once from the place data above.
RUN node --input-type=module -e "import {catalogFile} from './server/catalog-file.mjs'; catalogFile();"
RUN mkdir -p /data/backups && chown -R node:node /data
USER node
EXPOSE 4387
HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(async r=>{const h=await r.json();if(!r.ok||!h.ok||h.database!=='ok')process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "server/index.mjs"]
