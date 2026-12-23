import { useEffect, useState } from 'react'
import { noticeCookie, noticeDismissed, readTheme, themeCookie } from './preferences'
import type { ThemeMode } from '../config/website'
import website from 'virtual:website'

export function useTheme() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try { return readTheme(document.cookie) } catch { return 'dark' }
  })
  const [showCookieNotice, setShowCookieNotice] = useState(() => {
    try { return !noticeDismissed(document.cookie) } catch { return true }
  })

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', website.themes[theme].background1)
    try {
      document.cookie = themeCookie(theme, location.protocol === 'https:')
    } catch {
      // The current tab still works when cookies are blocked.
    }
  }, [theme])

  function dismissCookieNotice() {
    try { document.cookie = noticeCookie(location.protocol === 'https:') } catch { /* Dismiss for this tab anyway. */ }
    setShowCookieNotice(false)
  }

  return { theme, toggleTheme: () => setTheme(current => current === 'dark' ? 'light' : 'dark'), showCookieNotice, dismissCookieNotice }
}
