FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN NESTEGG_STANDALONE=1 npm run build

FROM base
ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    NESTEGG_DATA_DIR=/data \
    NESTEGG_REQUIRE_PASSWORD=1 \
    npm_config_cache=/tmp/npm \
    npm_config_logs_max=0 \
    npm_config_update_notifier=false
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# The reset-password and sync commands run from source.
COPY --from=build /app/lib ./lib
COPY --from=build /app/server ./server
COPY --from=build /app/scripts ./scripts
RUN echo '{"type":"module"}' | tee lib/package.json > server/package.json \
    && mkdir -p .next/cache && chown node:node .next/cache && mkdir -m 700 /data && chown node:node /data

ARG NESTEGG_VERSION=""
ARG NESTEGG_REVISION=""
ENV NESTEGG_VERSION=$NESTEGG_VERSION
LABEL org.opencontainers.image.title="Nestegg" \
      org.opencontainers.image.description="Self-hosted personal finance and budgeting" \
      org.opencontainers.image.source="https://github.com/rmsap/nestegg" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$NESTEGG_VERSION" \
      org.opencontainers.image.revision="$NESTEGG_REVISION"

USER node
VOLUME /data
EXPOSE 3000
# The sign-in page opens the database, so a failed upgrade shows as unhealthy.
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/sign-in').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
