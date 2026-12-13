# syntax=docker/dockerfile:1
FROM node:24-slim AS build
WORKDIR /repo
RUN npm install -g pnpm@10.18.0
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm exec tsc -b apps/matchmaker \
 && pnpm deploy --filter @tickback/matchmaker --prod --legacy /out

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080
ARG APP_VERSION=dev
ENV APP_VERSION=${APP_VERSION}
COPY --from=build /out .
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
