async () => {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname)
    || !document.body.textContent.includes('LOCAL FIXTURE PREVIEW')) {
    throw new Error('Run only against npm run preview:php, using local fixture data.')
  }
  const assert = (condition, message) => { if (!condition) throw new Error(message) }
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function settled() {
    await wait(20)
    for (let attempt = 0; attempt < 100; attempt++) {
      if (!document.querySelector('.refresh-button').disabled) return
      await wait(20)
    }
    throw new Error('Refresh did not settle')
  }
  await settled()
  assert(document.querySelector('[data-card=gateway] .hardware').textContent === location.origin + '/v1/',
    'Gateway URL must use the current origin and exclude the status page path')
  const originalFetch = window.fetch
  const originalNow = Date.now
  const originalTheme = document.documentElement.dataset.theme
  const initialCache = sessionStorage.getItem('sdnas_status_v1')
  const probe = document.createElement('span')
  document.body.append(probe)
  const color = value => {
    probe.style.color = value
    return getComputedStyle(probe).color
  }
  let requests = 0
  let fail = false
  let ttl = 2000
  window.fetch = async (url, options) => {
    if (!String(url).endsWith('api/status.php')) return originalFetch(url, options)
    requests++
    await wait(50)
    if (fail) throw new Error('Local browser regression fixture: unavailable')
    const checked = Math.floor(Date.now() / 1000) * 1000
    const timestamp = new Date(checked).toISOString().replace('.000Z', 'Z')
    const snapshot = {
      overall: 'operational',
      publicGatewayUrl: 'https://gateway.example.org/v1/',
      gateway: { status: 'online', lastChecked: timestamp },
      desktop: { status: 'online', lastChecked: timestamp, model: 'dynamic-test-model', contextLength: 131072 },
      homelab: { status: 'online', lastChecked: timestamp, model: 'bonsai-2.5-27b', contextLength: 98304 },
      cacheSeconds: 60, routing: { status: 'primary', preferredBackend: 'desktop' },
      updatedAt: timestamp, expiresAt: new Date(checked + ttl).toISOString().replace('.000Z', 'Z'),
      stale: false, refreshAfterSeconds: 15,
    }
    return new Response(JSON.stringify(snapshot), { headers: { 'Content-Type': 'application/json' } })
  }
  try {
    for (const mode of ['dark', 'light']) {
      if (document.documentElement.dataset.theme !== mode) document.querySelector('.theme-toggle').click()
      await wait(50)
      assert(document.cookie.includes(`sdnas_theme=${mode}`), `${mode} preference was not persisted`)
      const root = getComputedStyle(document.documentElement)
      assert(document.querySelector('meta[name="theme-color"]').content.toLowerCase() === root.getPropertyValue('--background1').trim().toLowerCase(), 'Browser theme colour differs from the active theme')
      for (const card of document.querySelectorAll('.service-card')) {
        assert(getComputedStyle(card.querySelector('h3')).color === root.color, 'Card title does not inherit theme text')
        const pill = card.querySelector('.status-pill')
        const originalClass = pill.className
        try {
          for (const [state, token] of Object.entries({ online: 'positive', offline: 'negative', unknown: 'unknown', degraded: 'warning' })) {
            pill.className = `status-pill state-${state}`
            const style = getComputedStyle(pill)
            assert(style.color === color(`var(--${token}-ink)`), `${mode} ${state} text differs`)
            assert(style.backgroundColor === color(`var(--${token}-bg)`), `${mode} ${state} background differs`)
            assert(style.borderColor === color(`var(--${token}-line)`), `${mode} ${state} border differs`)
          }
        } finally { pill.className = originalClass }
      }
    }

    const button = document.querySelector('.refresh-button')
    button.click()
    button.click()
    await settled()
    assert(requests === 1, 'Concurrent refreshes issued duplicate requests')
    assert(document.querySelector('[data-card=gateway] .hardware').textContent === 'https://gateway.example.org/v1/',
      'The configured public gateway URL should override the current origin')
    assert(document.querySelector('.overall-panel').classList.contains('overall-operational'), 'Fresh evidence is unavailable')
    const model = document.querySelector('[data-card=desktop] .model-name')
    assert(model.textContent.includes('dynamic-test-model (128K)'), 'Reported model or context was not displayed')
    assert(model.title.includes('131,072 tokens'), 'Exact context is missing from the tooltip')
    const routing = document.querySelector('[data-card=routing] .model-name')
    assert(document.querySelector('[data-card=homelab] .model-name').textContent.endsWith('(96K)'), 'Homelab context is missing')
    assert(!/\(\d|tokens/.test(routing.textContent + routing.title), 'Routing displayed a model context')
    const checkedAt = document.querySelector('.card-foot time').dateTime
    await wait(3100)
    assert(document.querySelector('.overall-panel').classList.contains('overall-unknown'), 'Evidence stayed healthy after expiry')
    assert([...document.querySelectorAll('.service-card .status-pill')].every(pill => pill.classList.contains('state-unknown')), 'An expired card retained its health claim')
    assert(document.querySelector('.card-foot time').dateTime === checkedAt, 'Expiry lost the evidence timestamp')
    assert(document.querySelector('.status-message').textContent.includes('expired'), 'Expiry was not announced')
    assert(requests === 1, 'Expiry issued an extra network request')
    assert(model.textContent.endsWith('Qwen4-35B-A3B'), 'Expired model or context did not fall back to configured label')

    fail = true
    button.click()
    await settled()
    assert(document.querySelector('.status-message').textContent.includes('unavailable'), 'Fetch failure was not announced')
    assert(document.querySelector('.overall-panel').classList.contains('overall-unknown'), 'Fetch failure restored stale health')
    fail = false
    ttl = 60_000
    button.click()
    await settled()
    assert(document.querySelector('.overall-panel').classList.contains('overall-operational'), 'Refresh did not recover')

    Date.now = () => originalNow() + 120_000
    await wait(1100)
    assert(document.querySelector('.overall-panel').classList.contains('overall-unknown'), 'Forward clock adjustment retained expired health')
    Date.now = originalNow
    await wait(1100)
    assert(document.querySelector('.overall-panel').classList.contains('overall-operational'), 'Restoring the clock did not restore unexpired evidence')
    Date.now = () => originalNow() - 120_000
    await wait(1100)
    assert(document.querySelector('.overall-panel').classList.contains('overall-unknown'), 'Backward clock adjustment retained future-dated health')
    Date.now = originalNow
    await wait(1100)
    assert(document.querySelector('.overall-panel').classList.contains('overall-operational'), 'Unexpired evidence did not recover after backward clock adjustment')
    const beforePoll = requests
    await wait(15_200)
    await settled()
    assert(requests === beforePoll + 1, 'Automatic refresh did not follow the configured interval')
    assert(document.querySelector('.overall-panel').classList.contains('overall-operational'), 'Automatic refresh did not restore fresh health')
    return { passed: true, themes: 2, cardStatusChecks: 32, expiry: true, refreshDeduplicated: true, failureRecovery: true, clockSkew: true, polling: true }
  } finally {
    probe.remove()
    window.fetch = originalFetch
    Date.now = originalNow
    if (document.documentElement.dataset.theme !== originalTheme) document.querySelector('.theme-toggle').click()
    if (initialCache === null) sessionStorage.removeItem('sdnas_status_v1')
    else sessionStorage.setItem('sdnas_status_v1', initialCache)
    document.querySelector('.refresh-button').click()
    await settled()
  }
}
