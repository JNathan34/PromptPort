FROM node:24-bookworm-slim
ARG CODEX_VERSION=0.180.0
RUN npm install --global --no-audit --no-fund "@openai/codex@${CODEX_VERSION}" && codex --version
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY server.mjs runner.mjs ./
COPY public ./public
ENV NODE_ENV=production PP_DATA=/data PP_BIND=0.0.0.0 PORT=8787
USER node
EXPOSE 8787 8788
CMD ["node","server.mjs"]
