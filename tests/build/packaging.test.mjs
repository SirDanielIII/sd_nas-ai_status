import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, symlinkSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { cleanBuild, packagePrivate, buildProject } from '../../scripts/package-build.mjs'
import { checkDist } from '../../scripts/check-dist.mjs'
import { filesIn } from '../../scripts/deployment-files.mjs'
import { safeRemoveLocal } from '../helpers/local-stack.mjs'

function put(root, name, content) {
  const file = join(root, name)
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(file, content)
}

function fixture(context) {
  mkdirSync('.local', { recursive: true })
  const root = mkdtempSync(resolve('.local', 'packaging-'))
  context.after(() => safeRemoveLocal(root))
  put(root, 'server/bootstrap.php', "<?php require_once __DIR__ . '/Config.php';")
  put(root, 'server/Config.php', '<?php // fixture')
  put(root, '.env.example', 'LITELLM_API_KEY=REPLACE_WITH_YOUR_PRIVATE_KEY\nLITELLM_HEALTH_URL=http://127.0.0.1:4000/health\n')
  put(root, 'public/api/status.php', '<?php echo "{}";')
  return root
}

function publicBuild(root) {
  const publicRoot = 'dist/sd_nas-ai_status/'
  const assets = { script: 'assets/main.js', stylesheet: 'assets/main.css' }
  put(root, publicRoot + 'index.html', `<script src="/status/${assets.script}"></script><link href="/status/${assets.stylesheet}" rel="stylesheet">`)
  put(root, publicRoot + assets.script, 'console.log("fixture")')
  put(root, publicRoot + assets.stylesheet, 'body { color: white }')
  put(root, publicRoot + 'api/status.php', readFileSync(join(root, 'public/api/status.php')))
}

test('packaging includes complete nested PHP dependencies and only the safe environment template', context => {
  const root = fixture(context)
  put(root, 'server/lib/Extra.php', '<?php // nested dependency')
  put(root, 'server/Config.php', "<?php require __DIR__ . '/lib/Extra.php';")
  put(root, '.env', 'LITELLM_API_KEY=must-not-copy')
  put(root, 'server/.env', 'must-not-copy')
  put(root, 'server/cache/old.php', '<?php // live cache must not copy')
  put(root, 'server/backup.txt', 'must-not-copy')
  publicBuild(root)
  packagePrivate(root)
  const files = checkDist(root)
  assert.equal(files.length, 8)
  assert.equal(existsSync(join(root, 'dist/sd_nas-ai_status_private/.env')), false)
  assert.equal(existsSync(join(root, 'dist/sd_nas-ai_status_private/server/cache')), false)
  assert.equal(readFileSync(join(root, '.env'), 'utf8'), 'LITELLM_API_KEY=must-not-copy')
})

test('repeat packaging after build cleanup removes stale files and produces identical content', context => {
  const root = fixture(context)
  publicBuild(root)
  packagePrivate(root)
  const contents = () => filesIn(join(root, 'dist')).map(file => [file.slice(root.length), readFileSync(file, 'utf8')])
  const first = contents()
  put(root, 'dist/old-index.html', 'stale loose root file')
  put(root, 'dist/sd_nas-ai_status_private/server/Retired.php', '<?php // retired')
  cleanBuild(root)
  publicBuild(root)
  packagePrivate(root)
  checkDist(root)
  assert.deepEqual(contents(), first)
})

test('missing required private dependency rejects the build and leaves no partial dist', async context => {
  const root = fixture(context)
  put(root, 'server/bootstrap.php', "<?php require __DIR__ . '/Missing.php';")
  publicBuild(root)
  await assert.rejects(buildProject(root), /Missing packaged PHP dependency/)
  assert.equal(existsSync(join(root, 'dist')), false)
})

test('actual credentials or production/private hostnames in .env.example fail packaging', context => {
  const root = fixture(context)
  for (const content of ['LITELLM_API_KEY=real-secret-value', 'LITELLM_API_KEY=REPLACE_WITH_KEY\nLITELLM_HEALTH_URL=http://private-host.invalid/health']) {
    put(root, '.env.example', content)
    assert.throws(() => packagePrivate(root))
  }
})

test('public environment files and unexpected output artifacts fail validation', async context => {
  const root = fixture(context)
  put(root, 'public/.env', 'secret')
  await assert.rejects(buildProject(root), /Private\/runtime files/)
  publicBuild(root)
  packagePrivate(root)
  put(root, 'dist/sd_nas-ai_status/.env', 'secret')
  assert.throws(() => checkDist(root))
})

test('cleanup refuses a dist junction/symlink and preserves files outside the build', context => {
  const root = fixture(context)
  const outside = join(root, 'keep-this-directory')
  mkdirSync(outside)
  put(root, 'keep-this-directory/keep.txt', 'keep')
  symlinkSync(outside, join(root, 'dist'), process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => cleanBuild(root), /symbolic-link dist/)
  assert.equal(readFileSync(join(outside, 'keep.txt'), 'utf8'), 'keep')
})

test('build options cannot redirect output or cleanup paths', async context => {
  const root = fixture(context)
  await assert.rejects(buildProject(root, ['--outDir', '../outside']), /Supported build option/)
})
