import { useId, useState } from 'react'
import type { ReactNode } from 'react'
import type { CardContent, CardId } from '../config/website'
import website from 'virtual:website'
import { formatContextLength, type StatusSnapshot } from '../status/status'
import { MOCK_MODE, useStatus } from '../status/useStatus'
import { useTheme } from '../theme/useTheme'
import './App.css'

type IconName = 'gpu' | 'gateway' | 'route' | 'check' | 'refresh' | 'clock' | 'alert' | 'sun' | 'moon'

const iconPaths: Record<IconName, ReactNode> = {
  gpu: <><rect x="3" y="5" width="18" height="13" rx="2" /><circle cx="12" cy="11.5" r="3.5" /><path d="M7 18v3m4-3v3m4-3v3M1 8h2m-2 7h2m18-7h2m-2 7h2m-11-7v7m-3.5-3.5h7" /></>,
  gateway: <><path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" /></>,
  route: <><circle cx="6" cy="18" r="2" /><circle cx="18" cy="6" r="2" /><circle cx="18" cy="18" r="2" /><path d="M6 16V9a3 3 0 0 1 3-3h7M6 12h5a3 3 0 0 1 3 3v1a2 2 0 0 0 2 2" /></>,
  check: <path d="m6 12 4 4 8-8" />,
  refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M6 7a7 7 0 0 1 11.5-1L20 9M4 15l2.5 3A7 7 0 0 0 18 17" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  alert: <><circle cx="12" cy="12" r="9" /><path d="M12 7v6m0 4h.01" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" /></>,
  moon: <path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z" />,
}

function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return <svg className={`icon ${className}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{iconPaths[name]}</svg>
}

const mainContentId = 'main'

const overallCopy = {
  operational: { label: 'Operational', title: 'All Systems Operational', icon: 'check' },
  degraded: { label: 'Degraded', title: 'Partial Service Availability', icon: 'alert' },
  offline: { label: 'Offline', title: 'Service Unavailable', icon: 'alert' },
  unknown: { label: 'Unknown', title: 'Availability Unconfirmed', icon: 'alert' },
} as const

function StatusPill({ status, children }: { status: string; children: ReactNode }) {
  return <span className={`status-pill state-${status}`} title={typeof children === 'string' ? children : undefined}><span className="status-dot" /><span className="status-text">{children}</span></span>
}

function CheckedTime({ timestamp, emptyLabel }: { timestamp: string | null; emptyLabel: string }) {
  if (!timestamp) return <>{emptyLabel}</>
  const date = new Date(timestamp)
  return <time dateTime={timestamp} title={date.toUTCString()}>{date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time>
}

function ServiceCard({ id, content, snapshot }: {
  id: CardId; content: CardContent; snapshot: StatusSnapshot | null
}) {
  const heading = useId()
  const loading = snapshot === null
  const subtitle = id === 'gateway'
    ? snapshot?.publicGatewayUrl ?? (loading ? '…' : content.subtitle.replace('{origin}', window.location.origin))
    : content.subtitle
  const status = snapshot?.[id].status ?? 'unknown'
  const checkedAt = id === 'routing' ? snapshot?.updatedAt ?? null : snapshot?.[id].lastChecked ?? null
  const backend = id === 'desktop' || id === 'homelab' ? snapshot?.[id] : undefined
  const modelName = backend?.model ?? content.detail
  const context = backend?.contextLength
  const detail = context ? `${modelName} (${formatContextLength(context)})` : modelName
  let detailTitle = modelName
  if (id === 'desktop' || id === 'homelab') {
    detailTitle = backend?.model ? `LiteLLM health check model: ${modelName}` : `Configured fallback label: ${modelName}`
  }
  if (context) detailTitle += ` · Context: ${context.toLocaleString('en-US')} tokens`
  const state = status === 'primary' ? 'online' : status === 'fallback' ? 'degraded' : status === 'none' ? 'offline' : status
  return <article className="service-card" data-card={id} aria-labelledby={heading}>
    <div className="card-top"><div className="service-icon"><Icon name={content.icon} /></div>{content.role && <span className="role-label" title={content.role}>{content.role}</span>}</div>
    <h3 id={heading}>{content.title}</h3>
    <p className="hardware" title={content.description || undefined}>{subtitle}</p>
    <p className="model-name" title={detailTitle}><span>{content.detailLabel}</span> {detail}</p>
    <div className="service-state">{loading ? <span className="skeleton" aria-label="Checking availability" /> : <StatusPill status={state}>{content.statusLabels[status] ?? content.statusLabels.unknown}</StatusPill>}</div>
    <div className="card-foot"><span>{content.lastCheckedLabel}</span><CheckedTime timestamp={checkedAt} emptyLabel={content.notCheckedLabel} /></div>
  </article>
}

export default function App() {
  const { theme, toggleTheme, showCookieNotice, dismissCookieNotice } = useTheme()
  const [scenario, setScenario] = useState(import.meta.env.DEV ? 'both-online' : '')
  const { snapshot, refreshing, error, refresh } = useStatus(scenario)
  const loading = snapshot === null
  const overall = snapshot?.overall ?? 'unknown'
  const copy = overallCopy[overall]
  const stale = snapshot?.stale ?? false
  const cards = website.cards

  return <div className="app-shell">
    <a className="skip-link" href={`#${mainContentId}`}>Skip to status</a>
    <header className="site-header">
      <div className="brand"><div className="brand-mark"><Icon name="gateway" /></div><div className="brand-text"><p className="site-name">SD_NAS <span>AI Status</span></p><span className="app-version" aria-label={`Checker version ${__APP_VERSION__}`}>v{__APP_VERSION__}</span></div></div>
      <button type="button" className="theme-toggle" onClick={toggleTheme} aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
    </header>
    {showCookieNotice && <aside className="cookie-notice" aria-label="Cookie notice"><p>Cookies are used to save your theme preference.</p><button type="button" onClick={dismissCookieNotice}>Got it</button></aside>}
    <main id={mainContentId}>
      {MOCK_MODE && <aside className="mock-banner"><span><strong>Local demo</strong> · Simulated data</span><label>Scenario<select name="mock-scenario" value={scenario} onChange={(event) => setScenario(event.target.value)}><option value="both-online">All services online</option><option value="fallback">Homelab fallback</option><option value="desktop-only">Desktop only</option><option value="both-offline">Both backends offline</option><option value="gateway-offline">Gateway offline</option><option value="counts-only">Unidentified deployments</option><option value="auth-failure">Authentication failure</option><option value="partial-timeout">Partial timeout</option><option value="stale">Expired evidence</option><option value="malformed">Malformed response</option></select></label></aside>}
      <section className={`overall-panel overall-${overall}`} aria-labelledby="overall-heading" aria-busy={loading}>
        <div className="overall-summary"><div className="overall-icon"><Icon name={loading ? 'clock' : copy.icon} /></div><h1 id="overall-heading">{loading ? 'Checking availability…' : copy.title}</h1></div>
        {loading ? <span className="skeleton overall-placeholder" aria-label="Checking overall status" /> : <StatusPill status={overall}>{copy.label}</StatusPill>}
      </section>
      <section className="services-section" aria-labelledby="services-heading">
        <h2 id="services-heading" title="Inference-service reachability, not physical machine power.">Services</h2>
        <div className="service-grid">
          {(['desktop', 'homelab', 'gateway', 'routing'] as const).map(id =>
            <ServiceCard key={id} id={id} content={cards[id]} snapshot={snapshot} />
          )}
        </div>
      </section>
      <div className="update-panel"><div className="update-info"><Icon name="clock" /><p>Last updated <strong>{snapshot?.updatedAt ? <time dateTime={snapshot.updatedAt} title={new Date(snapshot.updatedAt).toUTCString()}>{new Date(snapshot.updatedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZoneName: 'short' })}</time> : 'Not checked yet'}</strong></p></div><button className="refresh-button" onClick={refresh} disabled={refreshing} aria-busy={refreshing}><Icon name="refresh" className={refreshing ? 'spinning' : ''} /><span>Refresh</span></button></div>
      <div className="status-message" role="status" aria-live="polite" aria-atomic="true">{error ? 'Status is unavailable. Retrying automatically.' : stale ? 'Status data is missing or expired. Waiting for a fresh check.' : ''}</div>
    </main>
    <footer className="site-footer">
      <div className="footer-info"><div><p>Updates every <strong>{snapshot?.refreshAfterSeconds ?? 30}s</strong> · Health checks cached for <strong>{snapshot?.cacheSeconds ?? 60}s</strong>.</p><p>Refresh reads the latest available check.</p></div></div>
    </footer>
  </div>
}
