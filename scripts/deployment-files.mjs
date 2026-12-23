import assert from 'node:assert/strict'
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const PUBLIC_FOLDER = 'sd_nas-ai_status'
export const PRIVATE_FOLDER = 'sd_nas-ai_status_private'
const forbidden = /^(?:\.env(?:\..*)?|\.git|node_modules|cache|\.local|tests)$/i

export function filesIn(directory) {
  const files = []
  function walk(path) {
    assert.ok(!lstatSync(path).isSymbolicLink(), 'Deployment inputs/outputs must not be symbolic links')
    for (const item of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const child = join(path, item.name)
      assert.ok(!item.isSymbolicLink(), 'Deployment inputs/outputs must not be symbolic links')
      if (item.isDirectory()) walk(child)
      else { assert.ok(item.isFile(), 'Deployment artifacts must be regular files'); files.push(child) }
    }
  }
  walk(directory)
  return files
}

export function privateSources(root) {
  const directory = join(root, 'server')
  // Only source PHP is packaged. Runtime/cache/secret/backup files are ignored.
  const files = []
  function walk(path) {
    assert.ok(!lstatSync(path).isSymbolicLink(), 'Private source directory must not be a symbolic link')
    for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      if (forbidden.test(entry.name)) continue
      const file = join(path, entry.name)
      assert.ok(!entry.isSymbolicLink(), 'Private source must not use symbolic links')
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile() && entry.name.endsWith('.php')) files.push(file)
    }
  }
  walk(directory)
  assert.ok(files.includes(join(directory, 'bootstrap.php')), 'Missing server/bootstrap.php')
  for (const file of files) {
    for (const match of readFileSync(file, 'utf8').matchAll(/\brequire(?:_once)?\s+__DIR__\s*\.\s*['"]([^'"]+\.php)['"]/g)) {
      const dependency = resolve(dirname(file), match[1].replace(/^[/\\]+/, ''))
      assert.ok(dependency.startsWith(resolve(directory) + sep) && files.includes(dependency), `Missing packaged PHP dependency required by ${relative(directory, file)}`)
    }
  }
  return files
}

export function checkExample(path) {
  assert.ok(lstatSync(path).isFile(), '.env.example must be a regular file, not a symlink')
  const content = readFileSync(path, 'utf8')
  let hasKey = false
  for (const line of content.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const match = line.match(/^([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/)
    assert.ok(match, 'Invalid .env.example syntax')
    const [, name, raw] = match
    const value = raw.replace(/^(['"])(.*)\1$/, '$2')
    if (name === 'LITELLM_API_KEY') hasKey = true
    if (/(?:API_KEY|SECRET|PASSWORD|TOKEN|PRIVATE_KEY)$/.test(name)) {
      assert.match(value, /^REPLACE_[A-Z0-9_]+$/, 'Example credentials must contain placeholders only')
    }
    for (const url of value.matchAll(/https?:\/\/[^\s"']+/g)) {
      assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url[0]).hostname), 'Example URLs must use loopback, not production/private hostnames')
    }
  }
  assert.ok(hasKey, 'Missing API key placeholder in .env.example')
}

export function distDirectory(root) {
  const workspace = realpathSync(root)
  const dist = resolve(workspace, 'dist')
  assert.equal(dirname(dist), workspace, 'Build cleanup must remain inside the project')
  try { assert.ok(!lstatSync(dist).isSymbolicLink(), 'Refusing to clean a symbolic-link dist directory') }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  return dist
}
