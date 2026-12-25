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

## Ticket printer

Optional. Sidenote can print entries through the ticket service on my Mac, over Tailscale and never the public internet or the local network.

1. On the Mac, publish the service to the tailnet (needed once) and make a token for Sidenote:

   ```sh
   tailscale serve --bg --http=4180 http://127.0.0.1:4180
   tickets token create sidenote
   ```

2. In the Tailscale admin console, create an auth key: single use, not ephemeral, with a tag such as `tag:sidenote` so it doesn't expire. In the access rules, let that tag reach only the Mac on `tcp:4180`.
3. On the server, add these to `.env`, then run `docker compose up -d --build`:

   ```sh
   COMPOSE_PROFILES=printer
   SIDENOTE_PRINTER_PROXY=http://tailscale:1055
   TS_AUTHKEY=tskey-auth-...
   ```

   Once it has connected, `TS_AUTHKEY` can be deleted from `.env`. The sign-in is kept in the `tailscale` volume.
4. In Sidenote, open Connections → Destinations → Add destination. The address is `http://<mac name>.<tailnet>.ts.net:4180`: the name, not the IP address. Adding it checks the connection without printing.

If it can't connect, `docker compose logs tailscale` says whether the container signed in.
