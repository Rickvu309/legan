FROM node:24.24.0-trixie-slim@sha256:dba4ec110a0d6a2f5c030319586a231e634325e344b80577e25f9cbf303aa6f7

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

COPY src ./src
COPY docker-entrypoint.sh /usr/local/bin/legan-entrypoint
RUN chmod 0755 /usr/local/bin/legan-entrypoint && mkdir -p /data/files && chown -R node:node /data

ARG LEGAN_VERSION=""
ENV LEGAN_VERSION=${LEGAN_VERSION} FILES_DIR=/data/files PORT=8787

USER node
EXPOSE 8787
ENTRYPOINT ["legan-entrypoint"]
CMD ["node", "src/main.ts"]
