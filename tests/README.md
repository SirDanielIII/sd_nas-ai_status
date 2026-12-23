# Testing

Run commands from the repository root with Node.js installed. PHP checks also need PHP 8.3+ with cURL available on `PATH`, or through `PHP_BINARY`.

## Suites

| Folder | Coverage |
| --- | --- |
| `unit/` | Status parsing and freshness, session storage, preference cookies, theme inheritance, overrides, and legacy configuration |
| `build/` | Deployment packaging, output boundaries, private-file exclusion, and safe cleanup |
| `php/` | Health parsing, authentication failures, private configuration, and shared-cache behaviour |
| `integration/` | Compiled frontend + PHP + cURL, HTTP responses, deployment layout, concurrent workers, and Vite configuration reloads |
| `browser/` | Optional UI checks for themes, status colours, expiry, clock changes, polling, refresh, and recovery |
| `fixtures/` | Shared upstream health responses and expected public status scenarios |
| `helpers/` | Local fixture server, HTTP router, entry-point harness, and cache-lock workers |

Several reported tests are scenarios generated from the same fixtures. The frontend, PHP, and HTTP suites check those scenarios at different boundaries: parsing a response, interpreting upstream evidence, and serving the actual endpoint. Compact legacy-format examples in the configuration tests protect compatibility without freezing editable website content.

## Commands

| Command | Runs | Requirements |
| --- | --- | --- |
| `npm test` | Unit, build, and PHP suites | Node.js + PHP/cURL |
| `npm run test:unit` | Frontend unit tests | Node.js |
| `npm run test:build` | Packaging tests in temporary directories | Node.js |
| `npm run test:php` | PHP suite | Node.js + PHP/cURL |
| `npm run test:integration` | HTTP and Vite integration tests | Node.js + PHP/cURL; run `npm run build` first |
| `npm run lint` | ESLint | Node.js |
| `npm run build` | TypeScript, production build, and deployment validation | Node.js |
| `npm run check:php` | Syntax checks for all PHP source and test helpers | Node.js + PHP/cURL |
| `npm run check:dist` | Existing deployment output validation | Node.js; run `npm run build` first |

Tests use local fixtures and do not contact a live LiteLLM gateway. Generated previews and integration workspaces live under `.local/`, which is excluded from Git and Vite's development watcher. Deployment artifacts exclude tests, real `.env` files, and runtime caches.

## Browser smoke check

```sh
npm run build
npm run preview:php
```

Open `http://127.0.0.1:8090/status/`, then evaluate [browser/smoke.js](browser/smoke.js) as an async function using a browser automation tool. With Chrome DevTools CLI:

```text
chrome-devtools evaluate_script --pageId <page-id> --sourcePath <absolute-path-to-tests/browser/smoke.js>
```

The check refuses to run outside the labelled loopback fixture preview. It temporarily supplies fixture responses and adjusts the clock, then restores the original browser functions and real local preview data. Keep the page in the foreground while it runs.
