FROM node:24-bookworm-slim AS terminal
WORKDIR /terminal
COPY agents/terminal/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:24-bookworm-slim
# Give the Codex subprocess the same CA roots as Node on the slim image.
RUN node -e 'const fs=require("node:fs"); fs.mkdirSync("/etc/ssl/certs",{recursive:true}); fs.writeFileSync("/etc/ssl/certs/promptport-ca.pem",require("node:tls").rootCertificates.join(String.fromCharCode(10)));'
ARG CODEX_VERSION=0.180.0
RUN npm install --global --no-audit --no-fund "@openai/codex@${CODEX_VERSION}" && codex --version
WORKDIR /app
COPY --chown=node:node package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && mkdir /data && chown node:node /data
COPY --chown=node:node *.mjs ./
COPY --chown=node:node public ./public
COPY --from=terminal /terminal/node_modules/@xterm /opt/terminal
ENV PP_TERMINAL_DIR=/opt/terminal
ENV NODE_ENV=production PP_DATA=/data PP_BIND=0.0.0.0 PORT=8787 SSL_CERT_FILE=/etc/ssl/certs/promptport-ca.pem
USER node
EXPOSE 8787 8788
CMD ["node","launcher.mjs"]
