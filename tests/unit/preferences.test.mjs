import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { readTheme, noticeDismissed, themeCookie, noticeCookie } from '../../src/theme/preferences.ts'

test('theme cookies recognize only explicit light/dark values and exact cookie names', () => {
  for (const [cookie, expected] of [
    ['', 'dark'], ['sdnas_theme=light', 'light'], ['sdnas_theme=dark', 'dark'],
    ['other=value; sdnas_theme=light; sdnas_notice=1', 'light'],
    ['sdnas_theme_extra=light', 'dark'], ['other_sdnas_theme=light', 'dark'],
    ['sdnas_theme=untrusted', 'dark'], ['sdnas_theme=light%3Balert(1)', 'dark'],
    ['sdnas_theme=bad; sdnas_theme=light', 'dark'],
  ]) assert.equal(readTheme(cookie), expected)
})

test('notice acknowledgment requires its exact cookie name and value', () => {
  assert.equal(noticeDismissed('sdnas_theme=light; sdnas_notice=1'), true)
  for (const cookie of ['', 'sdnas_notice=0', 'sdnas_notice_extra=1', 'other_sdnas_notice=1']) {
    assert.equal(noticeDismissed(cookie), false)
  }
})

test('preference cookies are host-only, scoped to the status site and bounded to a year', () => {
  for (const cookie of [themeCookie('light', true), themeCookie('dark', true), noticeCookie(true)]) {
    assert.match(cookie, /; Path=\/status\//)
    assert.match(cookie, /; Max-Age=31536000/)
    assert.match(cookie, /; SameSite=Lax/)
    assert.match(cookie, /; Secure$/)
    assert.doesNotMatch(cookie, /Domain=|HttpOnly|undefined/)
  }
})

test('HTTP loopback previews use readable preference cookies without requiring HTTPS', () => {
  assert.equal(themeCookie('light', false), 'sdnas_theme=light; Path=/status/; Max-Age=31536000; SameSite=Lax')
  assert.equal(noticeCookie(false), 'sdnas_notice=1; Path=/status/; Max-Age=31536000; SameSite=Lax')
})

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const boot = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]

test('the actual pre-paint script restores cookies consistently with React', () => {
  assert.ok(boot)
  for (const cookie of ['', 'sdnas_theme=light', 'sdnas_theme=dark', 'other=x; sdnas_theme=light; sdnas_notice=1', 'sdnas_theme_extra=light', 'sdnas_theme=bad; sdnas_theme=light']) {
    const document = { cookie, documentElement: { dataset: {} } }
    runInNewContext(boot, { document })
    assert.equal(document.documentElement.dataset.theme, readTheme(cookie))
  }
})

test('blocked cookie access defaults to dark without breaking initial rendering', () => {
  const document = { documentElement: { dataset: {} } }
  Object.defineProperty(document, 'cookie', { get() { throw new Error('Cookies blocked') } })
  assert.doesNotThrow(() => runInNewContext(boot, { document }))
  assert.equal(document.documentElement.dataset.theme, 'dark')
})
