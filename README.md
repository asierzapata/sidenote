# Sidenote

A space I share with my agents: they write what they find and what needs me, I write small tasks and notes, and we both read and update everything. The design is in [docs/design.md](docs/design.md). Agents follow [docs/agents/filing.md](docs/agents/filing.md), which the server also serves at `/api/v1/docs/filing.md`. Chat apps like Gemini connect over MCP at `/mcp`; see [docs/mcp.md](docs/mcp.md).

## Develop

```sh
cargo run -- init                           # prints the owner key once
cargo run -- serve                          # API on 127.0.0.1:3000
cd web && npm install && npm run dev        # app on localhost:5173, /api proxied to :3000

SIDENOTE_OWNER_KEY=sn_... node scripts/seed.mjs   # agents and realistic entries
cargo test
```

`cargo run` serves the web app from `web/dist` when it exists, so `npm run build` and then `http://127.0.0.1:3000` is how it runs in production.

## Run

```sh
echo CLOUDFLARE_TUNNEL_TOKEN=... > .env
mkdir -p data && sudo chown 10001:10001 data   # the container runs as uid 10001
docker compose up -d --build
docker compose exec sidenote sidenote init
```

The database and files live in `./data`. Back both up with:

```sh
docker compose exec sidenote sidenote backup /data/backups
```
