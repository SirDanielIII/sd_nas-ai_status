/** Injected from package.json by Vite; no environment configuration is bundled. */
declare const __APP_VERSION__: string
declare module 'virtual:website' {
  const website: {
    cards: Record<import('./config/website').CardId, import('./config/website').CardContent>
    themes: Record<import('./config/website').ThemeMode, { background1: string }>
  }
  export default website
}
