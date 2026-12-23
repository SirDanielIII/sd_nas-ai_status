# Configuration

## Website appearance

Edit [src/config/website.json](../src/config/website.json), then run `npm run build`. Changes reload automatically in development.

Unless `PUBLIC_GATEWAY_URL` is set, the gateway subtitle `{origin}/v1/` uses the browser's current protocol, host and port. For example, a page at `https://example.org:8443/status/` displays `https://example.org:8443/v1/`.

Define shared colours in `themes.dark` and `themes.light`. A value such as `"@text"` references a token in the same theme; tokens may reference other tokens. Undefined references and cycles fail validation with the field to fix. Hex colours (`#RRGGBB` or `#RRGGBBAA`) are explicit values.

Cards inherit these defaults:

| Card colours | Default |
| --- | --- |
| `background` | `surface-card` theme token |
| `backgroundTint` | The card's `background` |
| `title`, `detail`, `checkedTime` | `text` |
| `subtitle`, `detailLabel`, `roleText`, `checkedLabel` | `muted` |
| `border`, `roleBorder`, `checkedBorder`, `iconBorder` | `line` |
| `accent` | `accent-ink` |
| `iconText` | The card's `subtitle` colour |
| `iconBackground` | `unknown-bg` |
| `roleBackground` | Transparent |
| `onlineText/Background/Border` | `positive-ink/bg/line` |
| `offlineText/Background/Border` | `negative-ink/bg/line` |
| `unknownText/Background/Border` | `unknown-ink/bg/line` |
| `degradedText/Background/Border` | `warning-ink/bg/line` |

Only put exceptions in a card's `colors`. Properties directly inside `colors` apply to both themes; `dark` and `light` override them for that mode. For example, this colour block inherits all defaults, uses the theme accent for its subtitle, and overrides its title only in light mode:

```json
{
  "subtitle": "@accent-ink",
  "light": { "title": "#123456" }
}
```

The entire `colors` block and either mode can be omitted. Common copy also has defaults: an empty `description`, `Last checked`, `Not checked yet`, and the service labels `Online`, `Offline`, `Unknown`. Routing still requires its `primary`, `fallback`, and `none` labels. Individual labels and empty strings remain configurable.

## Backend settings

The private `.env` controls connections and monitoring intervals. Start from [.env.example](../.env.example); see [Deployment](../DEPLOYMENT.md) for its location and permissions.

| Setting | Purpose |
| --- | --- |
| `LITELLM_HEALTH_URL` | Deployment-health endpoint |
| `LITELLM_LIVENESS_URL` | Gateway-liveness endpoint |
| `LITELLM_API_KEY` | Credential used by PHP to access LiteLLM |
| `PUBLIC_GATEWAY_URL` | Optional full HTTP(S) address shown to visitors, including the desired path. Omit credentials, query strings and fragments. |
| `DEPLOYMENT_DESKTOP`, `DEPLOYMENT_HOMELAB` | Distinct deployment identities in the health response |
| `FRONTEND_REFRESH_SECONDS` | Browser polling interval; default 30 seconds |
| `STATUS_CACHE_SECONDS` | Shared health-cache lifetime; default 60 seconds |
| `CONNECT_TIMEOUT_SECONDS` | Connection timeout and total time allowed for optional model metadata. Defaults to 3 seconds |
| `REQUEST_TIMEOUT_SECONDS` | Health and liveness request timeout. Defaults to 20 seconds |

The status API publishes `PUBLIC_GATEWAY_URL` on the next refresh. Changing it needs no rebuild and does not affect health checks. Blank or invalid values leave the default subtitle in place.

Polling and cache intervals accept 15–3600 seconds. Connection timeouts must be at least one second; the request timeout must be at least the connection timeout and at most 20 seconds.

## Compatibility

Older configurations containing full light/dark palettes remain supported. Literal colours keep their exact values even if a theme token changes; remove a redundant property or replace it with `@token-name` to opt into inheritance. Existing theme cookies and session status data need no migration.

Legacy presentation fields in `.env` are ignored. Card appearance and text come from `website.json`.

### Automatic model names and context lengths

The desktop and homelab cards use the `model` from LiteLLM's authenticated `/health` response. PHP matches each backend by deployment ID, strips the `openai/` prefix and exposes only short model names. If the name is missing, conflicting, unsafe or expired, the card uses its configured `detail` from `website.json` without a context length.

On each shared cache refresh, PHP replaces the final `/health` in the health URL with `/model/info` and requests that endpoint in parallel using the same API key. It matches `data[].model_info.id` to the deployment and checks `litellm_params.model` against the health model when present. Custom health paths without a final `/health` use only inline limits.

The dashboard uses [LiteLLM's maximum input token count](https://docs.litellm.ai/docs/proxy/model_cost_map_fields) (`model_info.max_input_tokens`) as the context length. It also accepts explicit `context_length` and inline limits in health entries. These are gateway-reported values and can differ from the runtime settings on a GPU. Completion limits such as `max_tokens` are ignored.

Only a positive, unambiguous count is sent as `contextLength`. The card displays a compact label such as `96K` with the exact token count in the tooltip. A missing or denied metadata response leaves health and routing unchanged. If no valid length is available, the card omits the suffix.

Only the Desktop AI and Homelab AI cards display context lengths. For custom models, set `model_info.max_input_tokens` on each monitored deployment in LiteLLM's YAML. Separate direct routes have their own deployment IDs and do not supply limits for the automatic group. The dashboard does not enforce request limits.

## Implementation

[src/config/website.ts](../src/config/website.ts) validates and normalizes configuration during the build and on development edits. Vite emits shared CSS defaults plus scoped card overrides and supplies display content through `virtual:website`. Theme switching uses CSS variables rather than regenerating inline styles.
