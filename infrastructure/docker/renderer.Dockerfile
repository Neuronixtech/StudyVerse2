# syntax=docker/dockerfile:1
#
# Prints finished HTML as PDF with Chromium. Build from the repository root.
#
# It runs without any network, as an ordinary user, on a read-only file system, and with
# Chromium's own sandbox. The sandbox needs the system call filter in
# renderer-seccomp.json; without it the service refuses to start.

# Must match backend/.nvmrc.
ARG NODE_VERSION=22.23.5

FROM node:${NODE_VERSION}-trixie-slim AS build
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-liberation fonts-dejavu-core fonts-dejavu-extra \
  && mkdir /fonts && cd /usr/share/fonts/truetype \
  && cp liberation/LiberationSerif-*.ttf liberation/LiberationSans-Regular.ttf liberation/LiberationSans-Bold.ttf \
     dejavu/DejaVuSans.ttf dejavu/DejaVuMathTeXGyre.ttf /fonts/
WORKDIR /app
COPY renderer/package.json renderer/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
RUN PLAYWRIGHT_BROWSERS_PATH=/browsers node node_modules/playwright-core/cli.js install --only-shell chromium \
  && rm -rf /browsers/ffmpeg*

FROM node:${NODE_VERSION}-trixie-slim
# Only what the headless browser links to.
RUN apt-get update \
  && apt-get install -y --no-install-recommends tini fontconfig libnss3 libnspr4 libglib2.0-0t64 libdbus-1-3 \
     libexpat1 libgbm1 libasound2t64 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 libxkbcommon0 \
     libx11-6 libxcb1 libxcomposite1 libxdamage1 libxext6 libxfixes3 libxrandr2 libudev1 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=build /fonts /usr/share/fonts/documents
COPY infrastructure/docker/renderer-fonts.conf /etc/fonts/local.conf
RUN fc-cache -f && mkdir /run/renderer && chown node:node /run/renderer && chmod 700 /run/renderer
ENV NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/browsers HOME=/tmp
WORKDIR /app
COPY --from=build /browsers /browsers
COPY --from=build /app/node_modules ./node_modules
COPY renderer/package.json ./
COPY renderer/src ./src
USER node
HEALTHCHECK --interval=10s --timeout=3s --start-period=30s --retries=3 \
  CMD ["node", "-e", "require('http').get({socketPath:'/run/renderer/print.sock',path:'/health'},(r)=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
# Starts with these settings and no others. A platform may give every container all of its
# settings, secrets included (Coolify does); no process that prints a document has them.
ENTRYPOINT ["/bin/sh", "-c", "exec env -i PATH=\"$PATH\" HOME=/tmp NODE_ENV=production PLAYWRIGHT_BROWSERS_PATH=/browsers RENDERER_TIMEOUT_MS=\"${RENDERER_TIMEOUT_MS:-90000}\" tini -- node src/server.mjs"]
