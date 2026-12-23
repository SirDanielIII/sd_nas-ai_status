import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkExample, filesIn, PRIVATE_FOLDER, PROJECT_ROOT, privateSources, PUBLIC_FOLDER } from './deployment-files.mjs'

export function checkDist(root = PROJECT_ROOT) {
  const dist = join(root, 'dist')
  const top = readdirSync(dist, { withFileTypes: true })
  assert.deepEqual(top.map(entry => entry.name).sort(), [PUBLIC_FOLDER, PRIVATE_FOLDER].sort(), 'dist must contain exactly the public and private folders')
  assert.ok(top.every(entry => entry.isDirectory() && !entry.isSymbolicLink()))
  const publicRoot = join(dist, PUBLIC_FOLDER)
  const privateRoot = join(dist, PRIVATE_FOLDER)
  const files = filesIn(dist)
  assert.ok(statSync(join(publicRoot, 'index.html')).isFile())
  assert.equal(readFileSync(join(publicRoot, 'api/status.php'), 'utf8'), readFileSync(join(root, 'public/api/status.php'), 'utf8'))
  const html = readFileSync(join(publicRoot, 'index.html'), 'utf8')
  const assets = [...html.matchAll(/(?:src|href)="(\/status\/assets\/[^"?#]+)"/g)].map(match => match[1])
  assert.ok(assets.some(path => path.endsWith('.js')), 'Missing /status/ JavaScript asset')
  assert.ok(assets.some(path => path.endsWith('.css')), 'Missing /status/ stylesheet')
  for (const asset of assets) assert.ok(statSync(join(publicRoot, asset.slice('/status/'.length))).isFile())
  const sources = privateSources(root)
  const expectedPrivate = ['.env.example', ...sources.map(file => 'server/' + relative(join(root, 'server'), file).replaceAll('\\', '/'))].sort()
  assert.deepEqual(filesIn(privateRoot).map(file => relative(privateRoot, file).replaceAll('\\', '/')).sort(), expectedPrivate, 'Private package must contain exactly the source PHP and safe template')
  for (const source of sources) {
    assert.deepEqual(readFileSync(join(privateRoot, 'server', relative(join(root, 'server'), source))), readFileSync(source), 'Private PHP differs from source')
  }
  checkExample(join(privateRoot, '.env.example'))
  assert.deepEqual(readFileSync(join(privateRoot, '.env.example')), readFileSync(join(root, '.env.example')))
  for (const file of files) {
    const name = relative(dist, file).replaceAll('\\', '/')
    assert.ok(!/(^|\/)(\.env|node_modules|\.git|cache|tests|\.local)(\/|$)/i.test(name), `Forbidden deployment artifact: ${name}`)
    assert.ok(!file.endsWith('.map'), 'Source maps are not intended for deployment')
    if (name.startsWith(PUBLIC_FOLDER + '/')) {
      const publicName = relative(publicRoot, file).replaceAll('\\', '/')
      assert.ok(!/(^|\/)(\.env[^/]*|server)(\/|$)/i.test(publicName), 'Private configuration/source in public package')
      if (file.endsWith('.php')) assert.equal(publicName, 'api/status.php')
      else if (/\.(?:js|css|html|json|svg|txt|xml)$/i.test(file)) {
        assert.ok(!/127\.0\.0\.1|localhost:4000|(?:sdnas-[a-z0-9]+|example)-(?:desktop|homelab)|LITELLM_API_KEY|REPLACE_WITH_PRIVATE_API_KEY|healthy_endpoints|Simulated data|both-online/.test(readFileSync(file, 'utf8')), `Private or mock data in ${publicName}`)
      }
    }
  }
  console.log(`Deployment verified: two folders, ${files.length} files; complete private PHP, safe template, /status/ assets; no runtime files.`)
  return files
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) checkDist()
