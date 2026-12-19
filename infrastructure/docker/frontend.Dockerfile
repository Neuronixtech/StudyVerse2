# syntax=docker/dockerfile:1
ARG NODE_VERSION=22.23.5
FROM node:${NODE_VERSION}-trixie-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# institution (Photon Exam, the default) or learner: which product the build serves.
ARG STUDYVERSE_EDITION=institution
ENV STUDYVERSE_AUTH_MODE=gateway STUDYVERSE_EDITION=${STUDYVERSE_EDITION} NEXT_STANDALONE=1 NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:${NODE_VERSION}-trixie-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
