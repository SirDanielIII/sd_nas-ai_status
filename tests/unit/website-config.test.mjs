import test from 'node:test'
import assert from 'node:assert/strict'
import source from '../../src/config/website.json' with { type: 'json' }
import { cardCssVariables, validateWebsiteConfig, websiteCss } from '../../src/config/website.ts'

const website = validateWebsiteConfig(source)
// Complete pre-inheritance palette: explicit values must survive normalization unchanged.
const legacyPalette = {
  background: '#111111', backgroundTint: '#222222', border: '#333333', accent: '#444444',
  title: '#555555', subtitle: '#666666', detail: '#777777', detailLabel: '#888888',
  iconText: '#999999', iconBackground: '#aaaaaa', iconBorder: '#bbbbbb',
  roleText: '#cccccc', roleBackground: '#00000000', roleBorder: '#dddddd',
  checkedLabel: '#eeeeee', checkedTime: '#ffffff', checkedBorder: '#123456',
  onlineText: '#112233', onlineBackground: '#223344', onlineBorder: '#334455',
  offlineText: '#445566', offlineBackground: '#556677', offlineBorder: '#667788',
  unknownText: '#778899', unknownBackground: '#8899aa', unknownBorder: '#99aabb',
  degradedText: '#aabbcc', degradedBackground: '#bbccdd', degradedBorder: '#ccddee',
}

function legacyConfig() {
  const config = structuredClone(source)
  config.themes = structuredClone(website.themes)
  for (const theme of Object.values(config.themes)) delete theme['surface-card']
  for (const [id, card] of Object.entries(config.cards)) {
    card.description ??= ''
    card.lastCheckedLabel ??= 'Last checked'
    card.notCheckedLabel ??= 'Not checked yet'
    card.statusLabels = { unknown: 'Unknown', ...(id === 'routing' ? {} : { online: 'Online', offline: 'Offline' }), ...card.statusLabels }
    card.colors = {
      dark: { ...legacyPalette },
      light: { ...legacyPalette, title: '#abcdef', onlineBackground: '#12345678' },
    }
  }
  return config
}

test('legacy configurations preserve every explicit color and display field in both modes', () => {
  const config = legacyConfig()
  const parsed = validateWebsiteConfig(config)
  assert.deepEqual(parsed.cards, config.cards)
  for (const mode of ['dark', 'light']) {
    for (const [key, value] of Object.entries(config.themes[mode])) assert.equal(parsed.themes[mode][key], value)
  }
})

test('legacy full palettes remain exact explicit overrides even when theme values change', () => {
  const config = legacyConfig()
  const originalCards = structuredClone(config.cards)
  config.themes.dark.text = '#123456'
  config.themes.light['positive-bg'] = '#11223344'
  assert.deepEqual(validateWebsiteConfig(config).cards, originalCards)
})

test('normalization is idempotent and does not mutate the configuration', () => {
  const original = structuredClone(source)
  assert.deepEqual(validateWebsiteConfig(website), website)
  assert.deepEqual(source, original)
})

test('JSON provides independent light/dark colors for each card element and status', () => {
  const original = structuredClone(website)
  const config = structuredClone(website)
  config.cards.desktop.colors.light.title = '#123456'
  config.cards.desktop.colors.dark.onlineBackground = '#11223344'
  config.cards.desktop.title = 'Custom desktop'
  const parsed = validateWebsiteConfig(config)
  assert.equal(cardCssVariables(parsed.cards.desktop.colors.light)['--card-title'], '#123456')
  assert.equal(cardCssVariables(parsed.cards.desktop.colors.dark)['--card-online-background'], '#11223344')
  assert.equal(parsed.cards.homelab.title, website.cards.homelab.title)
  assert.equal(parsed.cards.homelab.colors.light.title, website.cards.homelab.colors.light.title)
  assert.deepEqual(website, original)
})

test('invalid JSON colors and unknown references fail with the exact field to fix', () => {
  for (const value of ['red', '#12345', 'url(https://invalid.test/image)', null]) {
    const config = structuredClone(website)
    config.cards.gateway.colors.dark.iconBackground = value
    assert.throws(() => validateWebsiteConfig(config), /cards.gateway.colors.dark.iconBackground/)
  }
  const config = structuredClone(website)
  config.cards.routing.colors.light.accent = '@not-defined'
  assert.throws(() => validateWebsiteConfig(config), /cards.routing.colors.light.accent/)
  const global = structuredClone(website)
  global.themes.light.background1 = 'invalid'
  assert.throws(() => validateWebsiteConfig(global), /themes.light.background1/)
})

test('cards inherit text, border, status and surface tokens independently for each theme', () => {
  const config = structuredClone(source)
  for (const mode of ['dark', 'light']) {
    const theme = config.themes[mode]
    Object.assign(theme, { text: '#123456', muted: '#234567', line: '#345678', 'surface-card': '#456789',
      'positive-ink': '#567890', 'negative-bg': '#678901', 'unknown-line': '#789012', 'warning-ink': '#890123' })
    const palette = validateWebsiteConfig(config).cards.desktop.colors[mode]
    assert.equal(palette.title, theme.text)
    assert.equal(palette.detail, theme.text)
    assert.equal(palette.checkedTime, theme.text)
    assert.equal(palette.detailLabel, theme.muted)
    assert.equal(palette.roleText, theme.muted)
    assert.equal(palette.checkedLabel, theme.muted)
    assert.equal(palette.border, theme.line)
    assert.equal(palette.roleBorder, theme.line)
    assert.equal(palette.checkedBorder, theme.line)
    assert.equal(palette.background, theme['surface-card'])
    assert.equal(palette.onlineText, theme['positive-ink'])
    assert.equal(palette.offlineBackground, theme['negative-bg'])
    assert.equal(palette.unknownBorder, theme['unknown-line'])
    assert.equal(palette.degradedText, theme['warning-ink'])
  }
})

test('shared card overrides apply to both modes and mode-specific overrides take precedence', () => {
  const config = structuredClone(source)
  config.cards.desktop.colors.title = '#123456'
  config.cards.desktop.colors.onlineBackground = '@control-bg'
  config.cards.desktop.colors.light.title = '#654321'
  const card = validateWebsiteConfig(config).cards.desktop
  assert.equal(card.colors.dark.title, '#123456')
  assert.equal(card.colors.light.title, '#654321')
  for (const mode of ['dark', 'light']) assert.equal(card.colors[mode].onlineBackground, website.themes[mode]['control-bg'])
  assert.equal(validateWebsiteConfig(config).cards.homelab.colors.dark.title, website.themes.dark.text)
})

test('theme aliases resolve chains and card references use the active mode', () => {
  const config = structuredClone(source)
  for (const mode of ['dark', 'light']) {
    config.themes[mode].brand = '@accent-ink'
    config.themes[mode].heading = '@brand'
    config.cards.desktop.colors[mode].title = '@heading'
    const parsed = validateWebsiteConfig(config)
    assert.equal(parsed.cards.desktop.colors[mode].title, website.themes[mode]['accent-ink'])
    assert.equal(parsed.themes[mode].heading, website.themes[mode]['accent-ink'])
  }
})

test('missing palettes and labels inherit defaults; tint and icon text follow card overrides', () => {
  const config = structuredClone(source)
  delete config.cards.desktop.colors
  const card = validateWebsiteConfig(config).cards.desktop
  assert.equal(card.colors.dark.backgroundTint, website.themes.dark['surface-card'])
  assert.equal(card.colors.light.iconText, website.themes.light.muted)
  assert.equal(card.statusLabels.online, 'Online')
  assert.equal(card.lastCheckedLabel, 'Last checked')
  config.cards.desktop.colors = { background: '#123456', subtitle: '#abcdef' }
  for (const palette of Object.values(validateWebsiteConfig(config).cards.desktop.colors)) {
    assert.equal(palette.backgroundTint, '#123456')
    assert.equal(palette.iconText, '#abcdef')
  }
})

test('explicit overrides equal to theme defaults remain fixed when themes are edited', () => {
  const config = structuredClone(source)
  config.cards.desktop.colors.dark.title = website.themes.dark.text
  config.cards.desktop.colors.light.onlineText = website.themes.light['positive-ink']
  config.themes.dark.text = '#123456'
  config.themes.light['positive-ink'] = '#654321'
  const parsed = validateWebsiteConfig(config)
  assert.equal(parsed.cards.desktop.colors.dark.title, website.themes.dark.text)
  assert.equal(parsed.cards.homelab.colors.dark.title, '#123456')
  assert.equal(parsed.cards.desktop.colors.light.onlineText, website.themes.light['positive-ink'])
  assert.equal(parsed.cards.homelab.colors.light.onlineText, '#654321')
})

test('invalid references, cycles, palettes, labels and missing theme tokens fail before rendering', () => {
  const cases = [
    [config => { config.themes.dark.header = '@not-defined' }, /themes.dark.header/],
    [config => { config.themes.dark.header = '@header' }, /Circular.*themes.dark.header/],
    [config => { config.themes.dark.a = '@b'; config.themes.dark.b = '@a' }, /Circular/],
    [config => { delete config.themes.dark.text }, /themes.dark.text/],
    [config => { config.cards.desktop.colors = null }, /cards.desktop.colors/],
    [config => { config.cards.desktop.colors.dark = null }, /cards.desktop.colors.dark/],
    [config => { config.cards.desktop.colors.title = 'var(--text)' }, /cards.desktop.colors.title/],
    [config => { config.cards.desktop.colors['bad;key'] = '#123456' }, /cards.desktop.colors/],
    [config => { config.cards.desktop.colors.title = '@constructor' }, /cards.desktop.colors.dark.title/],
    [config => { config.cards.desktop.statusLabels = { online: null } }, /cards.desktop.statusLabels.online/],
    [config => { delete config.cards.routing.statusLabels.primary }, /cards.routing.statusLabels.primary/],
    [config => { config.cards.desktop.title = null }, /cards.desktop.title/],
    [config => { config.cards.desktop.icon = 'invalid' }, /cards.desktop.icon/],
  ]
  for (const [mutate, error] of cases) {
    const config = structuredClone(source)
    mutate(config)
    assert.throws(() => validateWebsiteConfig(config), error)
  }
})

test('generated CSS shares defaults and scopes every override to its card and theme', () => {
  const config = structuredClone(source)
  config.cards.desktop.colors.dark.title = '#123456'
  config.cards.desktop.colors.light.title = '#654321'
  const css = websiteCss(validateWebsiteConfig(config))
  assert.match(css, /^\.service-card\{[^}]*--card-title:var\(--text\)/)
  assert.match(css, /--card-icon-text:var\(--card-subtitle\)/)
  assert.match(css, /--card-online-background:var\(--positive-bg\)/)
  assert.match(css, /:root:not\(\[data-theme="light"]\) \.service-card\[data-card="desktop"]\{[^}]*--card-title:#123456/)
  assert.match(css, /:root\[data-theme="light"] \.service-card\[data-card="desktop"]\{[^}]*--card-title:#654321/)
  assert.equal((css.match(/--card-online-background:/g) ?? []).length, 1)
})
