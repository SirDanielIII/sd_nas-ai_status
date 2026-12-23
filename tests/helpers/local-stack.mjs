import { createServer } from 'node:http'
import { createServer as createTcpServer } from 'node:net'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve, join, sep } from 'node:path'
import { phpRuntime } from '../../scripts/php-runtime.mjs'

const healthFixtures = JSON.parse(readFileSync(new URL('../fixtures/health.json', import.meta.url), 'utf8'))
export const scenarios = ['both-online', 'fallback', 'desktop-only', 'both-offline', 'gateway-offline', 'auth-failure', 'malformed', 'counts-only', 'partial-timeout', 'health-timeout', 'all-models-online', 'contradictory', 'stale']

async function freePort() {
  const server = createTcpServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((done) => server.close(done))
  return port
}

export function safeRemoveLocal(directory) {
  const base = resolve('.local') + sep
  const target = resolve(directory)
  if (!target.startsWith(base) || target === resolve('.local')) throw new Error('Refusing cleanup outside generated local workspace')
  rmSync(target, { recursive: true, force: true })
}

/** Local-only fixture transport. Nothing here is imported by production PHP or JS. */
export async function startLocalStack({ scenario = 'both-online', port = 0, denyModelInfo = false } = {}) {
  if (!scenarios.includes(scenario)) throw new Error(`Unknown fixture scenario: ${scenario}`)
  const runtime = phpRuntime()
  mkdirSync('.local', { recursive: true })
  const directory = mkdtempSync(resolve('.local', 'preview-'))
  const documentRoot = join(directory, 'www')
  const privateDirectory = join(directory, 'private')
  mkdirSync(privateDirectory, { recursive: true })
  mkdirSync(join(privateDirectory, 'cache'))
  mkdirSync(join(documentRoot, 'status'), { recursive: true })
  cpSync('dist/sd_nas-ai_status', join(documentRoot, 'status'), { recursive: true })
  cpSync('dist/sd_nas-ai_status_private/server', join(privateDirectory, 'server'), { recursive: true })
  cpSync('dist/sd_nas-ai_status_private/.env.example', join(privateDirectory, '.env.example'))
  // The copied preview alone is labeled; production dist remains unchanged.
  const index = join(documentRoot, 'status', 'index.html')
  const previewBanner = '<style>.app-shell{min-height:calc(100svh - 40px)}</style><div style="box-sizing:border-box;min-height:40px;padding:8px 12px;text-align:center;background:#30271d;color:#e9c683;font:12px/24px system-ui">LOCAL FIXTURE PREVIEW · Simulated data, not live availability</div>'
  writeFileSync(index, readFileSync(index, 'utf8').replace('<body>', `<body>${previewBanner}`))
  const requests = { gateway: 0, health: 0, modelInfo: 0 }
  const upstream = createServer((request, response) => {
    const name = { '/health/liveliness': 'gateway', '/health': 'health', '/model/info': 'modelInfo' }[request.url]
    if (!name || request.method !== 'GET') { response.writeHead(404).end(); return }
    requests[name]++
    response.setHeader('Content-Type', 'application/json')
    if (scenario === 'gateway-offline') { response.writeHead(503).end('{"status":"shutting_down"}'); return }
    if (scenario === 'partial-timeout' && name === 'gateway' || scenario === 'health-timeout' && name === 'health') {
      // cURL will hit its bounded timeout. No inference requests exist in this stub.
      return
    }
    if (name === 'gateway') { response.end(JSON.stringify("I'm alive!")); return }
    if (scenario === 'auth-failure') { response.writeHead(401).end('{"error":"fixture unauthorized"}'); return }
    if (scenario === 'malformed') { response.end('{malformed'); return }
    if (name === 'modelInfo') {
      if (denyModelInfo) { response.writeHead(403).end(); return }
      if (request.headers.authorization !== 'Bearer local-fixture-only-not-a-real-key') { response.writeHead(401).end(); return }
      response.end(JSON.stringify({ data: [
        { model_info: { id: 'example-homelab', max_input_tokens: 98304 }, litellm_params: { model: 'openai/bonsai-27b' } },
        { model_info: { id: 'example-desktop', max_input_tokens: 1048576 }, litellm_params: { model: 'openai/qwen4-35b' } },
      ] }))
      return
    }
    response.end(JSON.stringify(healthFixtures[scenario] || healthFixtures['both-online']))
  })
  upstream.listen(0, '127.0.0.1')
  await once(upstream, 'listening')
  const upstreamPort = upstream.address().port
  writeFileSync(join(privateDirectory, '.env'), [
    `LITELLM_HEALTH_URL=http://127.0.0.1:${upstreamPort}/health`,
    `LITELLM_LIVENESS_URL=http://127.0.0.1:${upstreamPort}/health/liveliness`,
    'LITELLM_API_KEY=local-fixture-only-not-a-real-key',
    'DEPLOYMENT_DESKTOP=example-desktop', 'DEPLOYMENT_HOMELAB=example-homelab',
    'STATUS_CACHE_SECONDS=60', 'CONNECT_TIMEOUT_SECONDS=1', 'REQUEST_TIMEOUT_SECONDS=2',
  ].join('\n'), { mode: 0o600 })
  port ||= await freePort()
  const child = spawn(runtime.executable, [...runtime.args, '-S', `127.0.0.1:${port}`, '-t', documentRoot, resolve('tests/helpers/router.php')], {
    env: { ...process.env, SDNAS_LOCAL_PRIVATE_DIR: privateDirectory },
    windowsHide: true,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  let logs = ''
  child.stderr.on('data', (chunk) => { logs = (logs + chunk).slice(-8000) })
  let exited = false
  let lockHolder = null
  child.on('exit', () => { exited = true })
  const url = `http://127.0.0.1:${port}/status/`
  const stop = async () => {
    if (lockHolder) {
      const done = once(lockHolder, 'exit')
      lockHolder.kill()
      await done
      lockHolder = null
    }
    if (!exited) {
      const done = once(child, 'exit')
      child.kill()
      await done
    }
    upstream.closeAllConnections()
    await new Promise((done) => upstream.close(done))
    safeRemoveLocal(directory)
  }
  let started = false
  try {
    let ready = false
    for (let attempt = 0; attempt < 60; attempt++) {
      if (exited) throw new Error(`Local PHP exited: ${logs}`)
      try {
        if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) { ready = true; break }
      } catch { /* Wait for the local listener only. */ }
      await new Promise((done) => setTimeout(done, 100))
    }
    if (!ready) throw new Error('Local PHP preview did not become ready')
    if (scenario === 'stale') {
      // A stale file and a lock prove the actual PHP endpoint suppresses old claims.
      const good = await (await fetch(`${url}api/status.php`)).json()
      const cachePath = join(privateDirectory, 'cache', 'status.json')
      const cache = JSON.parse(readFileSync(cachePath, 'utf8'))
      const checked = new Date(Date.now() - 120_000).toISOString().replace(/\.\d{3}Z$/, 'Z')
      good.updatedAt = checked
      good.expiresAt = new Date(Date.parse(checked) + 60_000).toISOString().replace('.000Z', 'Z')
      for (const name of ['gateway', 'desktop', 'homelab']) good[name].lastChecked = checked
      cache.snapshot = good
      writeFileSync(cachePath, JSON.stringify(cache))
      lockHolder = spawn(runtime.executable, [...runtime.args, 'tests/helpers/hold-lock.php', join(privateDirectory, 'cache', 'status.lock'), '3600'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      await once(lockHolder.stdout, 'data')
    }
    started = true
    return { url, requests, privateDirectory, documentRoot, directory, stop, getLogs: () => logs }
  } finally {
    if (!started) await stop()
  }
}
