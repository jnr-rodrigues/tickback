# syntax=docker/dockerfile:1
FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
WORKDIR /repo
COPY . .
# corepack (bundled with Node) installs the pnpm version pinned, with its hash, in package.json.
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
RUN pnpm install --frozen-lockfile \
 && pnpm exec tsc -b apps/matchmaker \
 && pnpm deploy --filter @tickback/matchmaker --prod --legacy /out
# The arena's replay verifier, bundled into one module (see VERIFIER_MODULE below).
RUN pnpm exec tsc -b packages/netcode packages/protocol packages/content \
 && pnpm --filter @tickback/example-arena exec vite build -c vite.verify.config.ts \
 && mkdir -p /out/verifiers && cp examples/arena/dist-verify/verify.js /out/verifiers/arena.js

FROM node:24-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
WORKDIR /app
ENV NODE_ENV=production PORT=8080 VERIFIER_MODULE=/app/verifiers/arena.js
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
COPY --from=build /out .
# Ratings live here when DATA_FILE points inside (a volume in deploy/compose.yml).
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
