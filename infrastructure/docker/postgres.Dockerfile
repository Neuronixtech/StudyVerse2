# syntax=docker/dockerfile:1
#
# PostgreSQL for deployed environments (compose.staging.yaml). Build context: database/.
# The role and database script is baked in rather than bind-mounted, so a deployment
# never depends on repository files existing on the server. The postgres image runs it
# once, only when it initializes an empty data volume.
FROM postgres:18.7-trixie
COPY --chmod=0755 init/01-roles-and-databases.sh /docker-entrypoint-initdb.d/01-roles-and-databases.sh
