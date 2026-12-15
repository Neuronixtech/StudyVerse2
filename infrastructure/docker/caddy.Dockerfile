# syntax=docker/dockerfile:1
#
# Internal gateway for deployed environments (compose.staging.yaml). Build context:
# infrastructure/caddy/. The platform proxy (Coolify) terminates TLS and forwards to
# this container; it serves the frontend and /api on one origin.
FROM caddy:2-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0
COPY Caddyfile.staging /etc/caddy/Caddyfile
