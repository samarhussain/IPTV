# IPTV Viewer

A local web app for browsing an Xtream Codes IPTV account: log in with your server URL, username, and password, then browse live TV, VOD, and series categories and streams.

## Setup

```
pnpm install
pnpm start
```

The server runs at `http://localhost:3000` (or the port set via the `PORT` environment variable).

## How it works

`server.js` is an Express server that proxies requests to your Xtream Codes provider's `player_api.php` endpoint, so credentials never need to be exposed to the browser directly:

- `POST /api/login` — verifies credentials and returns account info
- `GET /api/categories` — fetches categories for `live`, `vod`, or `series`
- `GET /api/streams` — fetches streams for a category
- `GET /api/vod-info` — fetches details for a VOD item
- `GET /api/stream` — proxies/streams a movie file, forwarding `Range` headers

The frontend lives in [public/](public/) (`index.html`, `app.js`, `style.css`).
