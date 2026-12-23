import test from 'node:test'
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { createServer } from 'vite'
import { safeRemoveLocal } from '../helpers/local-stack.mjs'

test('Vite reloads config content and CSS, excludes runtime palettes, and ignores generated local files', async () => {
  mkdirSync('.local', { recursive: true })
  const directory = mkdtempSync(resolve('.local', 'website-'))
  let server
  try {
    for (const file of ['vite.config.ts', 'package.json', 'index.html', 'src/config/website.ts', 'src/config/website.json']) {
      const target = join(directory, file)
      mkdirSync(dirname(target), { recursive: true })
      cpSync(file, target)
    }
    const path = join(directory, 'src/config/website.json')
    const config = JSON.parse(readFileSync(path, 'utf8'))
    // An isolated source copy exercises the real plugin without editing the checkout.
    server = await createServer({ root: directory, configFile: join(directory, 'vite.config.ts'),
      logLevel: 'silent', server: { port: 0, host: '127.0.0.1' }, optimizeDeps: { noDiscovery: true } })
    await server.listen()
    const url = `http://127.0.0.1:${server.httpServer.address().port}/status/`
    async function content() {
      const response = await fetch(`${url}@id/__x00__virtual:website`)
      assert.equal(response.status, 200)
      const code = await response.text()
      assert.doesNotMatch(code, /validateWebsiteConfig|websiteCss|--card-|#252c40/)
      return JSON.parse(code.match(/export default (\{[^\n]*})/)[1])
    }
    const initial = await content()
    assert.equal(initial.cards.desktop.title, config.cards.desktop.title)
    assert.equal(initial.cards.desktop.colors, undefined)
    assert.deepEqual(Object.keys(initial.themes.dark), ['background1'])
    const html = await (await fetch(url)).text()
    assert.match(html, /--card-title:var\(--text\)/)

    config.cards.desktop.title = 'Updated by integration test'
    config.themes.dark.text = '#123456'
    config.cards.desktop.colors.light.title = '#654321'
    writeFileSync(path, JSON.stringify(config))
    // Wait for the actual file watcher and plugin reload, bounded to five seconds.
    let updatedHtml = ''
    for (let attempt = 0; attempt < 50; attempt++) {
      updatedHtml = await (await fetch(url)).text()
      if (updatedHtml.includes('--text:#123456')) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert.match(updatedHtml, /--text:#123456/)
    assert.match(updatedHtml, /--card-title:#654321/)
    assert.equal((await content()).cards.desktop.title, 'Updated by integration test')

    const events = []
    server.watcher.on('all', (_event, path) => events.push(path))
    const generated = join(directory, '.local', 'generated')
    mkdirSync(generated, { recursive: true })
    writeFileSync(join(generated, 'index.html'), '<html lang="en">Generated fixture</html>')
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.ok(!events.some(path => path.includes('generated')), 'Generated .local files must not trigger app reloads')
  } finally {
    await server?.close()
    safeRemoveLocal(directory)
  }
})
