FROM oven/bun:1.5.0-slim@sha256:87bb0c95059d336a4f0eeb75385e4035a6027e7323ac0d91587c2fa83e44123d AS deps

WORKDIR /app

COPY package.json bun.lock ./
COPY vendor ./vendor
RUN bun install --frozen-lockfile --production --ignore-scripts
COPY src ./src
RUN bun run build:converter

FROM node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7

ENV NODE_ENV=production
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY --from=deps /app/src ./src
COPY docker-entrypoint.sh /usr/local/bin/legan-entrypoint
RUN chmod 0755 /usr/local/bin/legan-entrypoint && mkdir -p /data/files && chown -R node:node /data

ARG LEGAN_VERSION=""
ENV LEGAN_VERSION=${LEGAN_VERSION} FILES_DIR=/data/files PORT=8787 LEGAN_BUILT_CONVERTER=1

USER node
EXPOSE 8787
ENTRYPOINT ["legan-entrypoint"]
CMD ["node", "src/main.ts"]
