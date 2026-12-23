import type { ThemeMode } from '../config/website.ts'
export type { ThemeMode as Theme } from '../config/website.ts'

function readCookie(cookies: string, name: string): string | undefined {
  return cookies.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`))?.slice(name.length + 1)
}

export function readTheme(cookies: string): ThemeMode {
  return readCookie(cookies, 'sdnas_theme') === 'light' ? 'light' : 'dark'
}

export function noticeDismissed(cookies: string): boolean {
  return readCookie(cookies, 'sdnas_notice') === '1'
}

function preferenceCookie(name: string, value: string, https: boolean): string {
  return `${name}=${value}; Path=/status/; Max-Age=31536000; SameSite=Lax${https ? '; Secure' : ''}`
}

export function themeCookie(theme: ThemeMode, https: boolean): string {
  return preferenceCookie('sdnas_theme', theme, https)
}

export function noticeCookie(https: boolean): string {
  return preferenceCookie('sdnas_notice', '1', https)
}
