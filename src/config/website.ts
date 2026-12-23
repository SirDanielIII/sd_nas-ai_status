export type CardId = 'desktop' | 'homelab' | 'gateway' | 'routing'
export type CardIcon = 'gpu' | 'gateway' | 'route'
export type ThemeMode = 'dark' | 'light'
const cardIds: CardId[] = ['desktop', 'homelab', 'gateway', 'routing']
const modes: ThemeMode[] = ['dark', 'light']
type Palette = Record<string, string>

export interface CardContent {
  title: string
  subtitle: string
  role: string
  detailLabel: string
  detail: string
  description: string
  lastCheckedLabel: string
  notCheckedLabel: string
  statusLabels: Record<string, string>
  icon: CardIcon
}
export interface WebsiteConfig {
  themes: Record<ThemeMode, Palette>
  cards: Record<CardId, CardContent & { colors: Record<ThemeMode, Palette> }>
}

// CSS inherits these theme tokens; JSON only needs to specify genuine overrides.
const cardThemeTokens: Palette = {
  background: 'surface-card', border: 'line', accent: 'accent-ink',
  title: 'text', subtitle: 'muted', detail: 'text', detailLabel: 'muted',
  iconBackground: 'unknown-bg', iconBorder: 'line',
  roleText: 'muted', roleBorder: 'line',
  checkedLabel: 'muted', checkedTime: 'text', checkedBorder: 'line',
}
for (const [status, token] of Object.entries({ online: 'positive', offline: 'negative', unknown: 'unknown', degraded: 'warning' })) {
  cardThemeTokens[`${status}Text`] = `${token}-ink`
  cardThemeTokens[`${status}Background`] = `${token}-bg`
  cardThemeTokens[`${status}Border`] = `${token}-line`
}
const cardCssDefaults: Palette = {
  ...Object.fromEntries(Object.entries(cardThemeTokens).map(([key, token]) => [key, `var(--${token})`])),
  backgroundTint: 'var(--card-background)', iconText: 'var(--card-subtitle)', roleBackground: '#00000000',
}
const requiredThemeTokens = [
  ...Object.values(cardThemeTokens),
  'background1', 'background2', 'header', 'focus', 'control-bg', 'control-ink', 'footer-bg',
  'brand-bg', 'brand-line', 'card-shadow', 'cookie-shadow', 'skip-bg', 'skip-ink', 'selection-bg', 'selection-ink',
]

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function colors(value: unknown, path: string): asserts value is Palette {
  if (!record(value)) throw new Error(`Missing colors in website.json at ${path}`)
  for (const [key, color] of Object.entries(value)) {
    if (!/^[a-z][a-zA-Z0-9-]*$/.test(key) || typeof color !== 'string'
      || !/^(?:#[\da-f]{6}(?:[\da-f]{2})?|@[a-z][a-zA-Z0-9-]*)$/i.test(color)) {
      throw new Error(`Invalid color at ${path}.${key}; use #RRGGBB, #RRGGBBAA or @theme-token`)
    }
  }
}

function cardDefaults(theme: Palette, overrides: Palette = {}): Palette {
  const palette = { ...Object.fromEntries(Object.entries(cardThemeTokens).map(([key, token]) => [key, theme[token]])), ...overrides }
  return { ...palette, backgroundTint: overrides.backgroundTint ?? palette.background,
    iconText: overrides.iconText ?? palette.subtitle, roleBackground: overrides.roleBackground ?? '#00000000' }
}

/** Validate and normalize both legacy full palettes and minimal inheriting palettes. Never mutates input. */
export function validateWebsiteConfig(input: unknown): WebsiteConfig {
  if (!record(input) || !record(input.themes) || !record(input.cards)) throw new Error('Invalid website.json')
  const themes = {} as WebsiteConfig['themes']
  for (const mode of modes) {
    const source = input.themes[mode]
    colors(source, `themes.${mode}`)
    // Legacy configurations predate the shared card surface token.
    const palette: Palette = { 'surface-card': mode === 'dark' ? '#252c40' : '@background2', ...source }
    const resolved: Palette = {}
    const resolving = new Set<string>()
    function resolve(key: string, path = `themes.${mode}.${key}`): string {
      if (!Object.hasOwn(palette, key)) throw new Error(`Unknown theme token at ${path}: @${key}`)
      if (resolving.has(key)) throw new Error(`Circular theme reference at themes.${mode}.${key}`)
      if (Object.hasOwn(resolved, key)) return resolved[key]
      resolving.add(key)
      const value = palette[key]
      resolved[key] = value.startsWith('@') ? resolve(value.slice(1), `themes.${mode}.${key}`) : value
      resolving.delete(key)
      return resolved[key]
    }
    for (const key of [...requiredThemeTokens, ...Object.keys(palette)]) resolve(key)
    themes[mode] = resolved
  }

  const cards = {} as WebsiteConfig['cards']
  for (const id of cardIds) {
    const card = input.cards[id]
    if (!record(card)) throw new Error(`Missing card settings for ${id}`)
    const content: Record<string, unknown> = { description: '', lastCheckedLabel: 'Last checked', notCheckedLabel: 'Not checked yet', ...card }
    for (const key of ['title', 'subtitle', 'role', 'detailLabel', 'detail', 'description', 'lastCheckedLabel', 'notCheckedLabel']) {
      if (typeof content[key] !== 'string') throw new Error(`Invalid text at cards.${id}.${key}`)
    }
    if (!['gpu', 'gateway', 'route'].includes(String(card.icon))) throw new Error(`Invalid icon at cards.${id}.icon`)
    if (card.statusLabels !== undefined && !record(card.statusLabels)) throw new Error(`Invalid labels at cards.${id}.statusLabels`)
    const statusLabels: Palette = { ...(id === 'routing' ? { unknown: 'Unknown' } : { online: 'Online', offline: 'Offline', unknown: 'Unknown' }), ...card.statusLabels as Palette }
    for (const [state, label] of Object.entries(statusLabels)) {
      if (typeof label !== 'string') throw new Error(`Invalid label at cards.${id}.statusLabels.${state}`)
    }
    for (const state of id === 'routing' ? ['primary', 'fallback', 'none', 'unknown'] : ['online', 'offline', 'unknown']) {
      if (typeof statusLabels[state] !== 'string') throw new Error(`Missing label at cards.${id}.statusLabels.${state}`)
    }
    const settings = card.colors === undefined ? {} : card.colors
    if (!record(settings)) throw new Error(`Invalid colors at cards.${id}.colors`)
    const shared = Object.fromEntries(Object.entries(settings).filter(([key]) => !modes.includes(key as ThemeMode)))
    colors(shared, `cards.${id}.colors`)
    const palettes = {} as Record<ThemeMode, Palette>
    for (const mode of modes) {
      const overrides = settings[mode] === undefined ? {} : settings[mode]
      colors(overrides, `cards.${id}.colors.${mode}`)
      const resolved = Object.fromEntries(Object.entries({ ...shared, ...overrides }).map(([key, value]) => {
        if (!value.startsWith('@')) return [key, value]
        const token = value.slice(1)
        if (!Object.hasOwn(themes[mode], token)) throw new Error(`Unknown theme token at cards.${id}.colors.${mode}.${key}: ${value}`)
        return [key, themes[mode][token]]
      }))
      palettes[mode] = cardDefaults(themes[mode], resolved)
    }
    cards[id] = { ...content as unknown as CardContent, statusLabels, colors: palettes }
  }
  return { themes, cards }
}

export function cardCssVariables(palette: Palette): Palette {
  return Object.fromEntries(Object.entries(palette).map(([key, value]) => [`--card-${key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase())}`, value]))
}

/** CSS handles theme switches. Only overrides differ per card; shared defaults are emitted once. */
export function websiteCss(config: WebsiteConfig): string {
  const declarations = (palette: Palette) => Object.entries(palette).map(([key, value]) => `${key}:${value}`).join(';')
  const rules = [`.service-card{${declarations(cardCssVariables(cardCssDefaults))}}`]
  for (const mode of modes) {
    const root = mode === 'dark' ? ':root' : ':root[data-theme="light"]'
    const scope = mode === 'dark' ? ':root:not([data-theme="light"])' : root
    rules.push(`${root}{${declarations(Object.fromEntries(Object.entries(config.themes[mode]).map(([key, value]) => [`--${key}`, value])))}}`)
    for (const id of cardIds) {
      const palette = config.cards[id].colors[mode]
      const defaults = cardDefaults(config.themes[mode])
      defaults.backgroundTint = palette.background
      defaults.iconText = palette.subtitle
      const overrides = Object.fromEntries(Object.entries(palette).filter(([key, value]) => value !== defaults[key]))
      if (Object.keys(overrides).length) {
        rules.push(`${scope} .service-card[data-card="${id}"]{${declarations(cardCssVariables(overrides))}}`)
      }
    }
  }
  return rules.join('\n')
}
