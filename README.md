# SD_NAS AI Status

A compact, self-hosted dashboard for a LiteLLM gateway and two inference backends. See service availability and the preferred automatic route at a glance.

Built with React, TypeScript, Vite, and PHP. The frontend is a static build; connection settings and credentials stay in a private PHP backend.

## Features

- Gateway, Desktop AI, and Homelab AI status with last-checked timestamps.
- Automatic model names and context lengths from LiteLLM, with configured fallback names when model data is unavailable.
- Preferred routing between the primary and fallback backends.
- Automatic polling, manual refresh, and shared server-side health caching.
- Explicit Unknown states for stale, missing, or inconclusive evidence.
- Responsive layouts, light/dark themes, and configurable card text and colours.
- Local demo scenarios that work without connecting to a live gateway.

Status reflects inference-service reachability. Routing shows backend preference; it does not track individual requests.

## Quick start

With **Node.js and npm** installed:

```sh
npm install
npm run dev:mock
```

Open `http://127.0.0.1:5173/status/` and select a demo scenario. This preview uses simulated data and needs no PHP server or API key.

## Build and deploy

```sh
npm run build
```

The build checks TypeScript and produces two deployment folders:

```text
dist/
  sd_nas-ai_status/          Public website and API entry point
  sd_nas-ai_status_private/  Private PHP code and .env.example
```

See [Deployment](DEPLOYMENT.md) for server prerequisites, Apache mapping, folder permissions, and private `.env` setup. The production server runs Apache/PHP and does not need Node.js.

## Configuration

| Setting | Location |
| --- | --- |
| Card text, labels, icons, and shared light/dark colours | [src/config/website.json](src/config/website.json) |
| Public gateway address (`PUBLIC_GATEWAY_URL`), LiteLLM endpoints, API key, deployment IDs, and monitoring intervals | `.env` in the deployed private folder; start from [.env.example](.env.example) |

Cards inherit theme defaults and support explicit colour overrides. Rebuild after changing `website.json`; backend settings are read from the private `.env`.

See the [configuration guide](docs/CONFIGURATION.md) for theme references, inheritance, and compatibility details.

## Development

```sh
npm test
npm run lint
npm run build
npm run test:integration
```

The full checks require PHP 8.3+ with cURL. For frontend-only work, `npm run test:unit` needs Node.js only. All automated monitoring tests use local fixtures rather than live services.

For a production-build preview with PHP and a local LiteLLM stub:

```sh
npm run preview:php
```

Open `http://127.0.0.1:8090/status/`. See the [testing guide](tests/README.md) for individual suites and browser checks.

## Project layout

```text
src/
  app/       Dashboard and component styles
  config/    Website settings, validation, and theme CSS generation
  status/    Status contracts, polling, session cache, and demo data
  theme/     Theme preferences and cookies
  styles/    Global styles
server/      Private PHP health checks and shared cache
public/      Static assets and the public API entry point
scripts/     Build, validation, and local preview commands
tests/       Unit, build, PHP, integration, and browser checks
```
