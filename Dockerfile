# Web app: a static build that the server embeds.
FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# Server: one binary with the web build compiled in.
FROM rust:1.92-slim AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
COPY migrations ./migrations
COPY docs/agents ./docs/agents
COPY --from=web /web/dist ./web/dist
RUN cargo build --release --locked

FROM debian:trixie-slim
RUN useradd --system --uid 10001 sidenote && mkdir /data && chown sidenote /data
COPY --from=server /src/target/release/sidenote /usr/local/bin/sidenote
USER sidenote
ENV SIDENOTE_DATA_DIR=/data SIDENOTE_BIND=0.0.0.0:3000 SIDENOTE_BEHIND_TUNNEL=true
VOLUME /data
ENTRYPOINT ["sidenote"]
CMD ["serve"]
