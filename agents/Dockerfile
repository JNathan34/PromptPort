FROM node:24-bookworm-slim
RUN node -e 'const fs=require("node:fs"); fs.mkdirSync("/etc/ssl/certs",{recursive:true}); fs.writeFileSync("/etc/ssl/certs/promptport-ca.pem",require("node:tls").rootCertificates.join(String.fromCharCode(10)));' \
    && mkdir -p /link /work /account /opt/agent \
    && chown node:node /link /work /account && chmod 700 /link /work /account \
    && test -x /usr/bin/script && test -x /usr/bin/stty && test -x /usr/bin/tar
COPY *.mjs /opt/agent/
ENV NODE_ENV=production HOME=/account SSL_CERT_FILE=/etc/ssl/certs/promptport-ca.pem LANG=C.UTF-8
USER node
WORKDIR /work
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e 'const s = require("node:net").connect("/link/agent.sock"); s.on("connect",()=>s.end()); s.on("error",()=>process.exit(1));'
CMD ["node","/opt/agent/worker.mjs"]
