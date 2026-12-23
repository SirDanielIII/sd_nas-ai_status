import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { checkExample, distDirectory, filesIn, PRIVATE_FOLDER, PROJECT_ROOT, privateSources, PUBLIC_FOLDER } from './deployment-files.mjs'
import { checkDist } from './check-dist.mjs'

export function cleanBuild(root) {
  // Literal project-local dist only; validated before every recursive removal.
  rmSync(distDirectory(root), { recursive: true, force: true })
}

export function packagePrivate(root) {
  const sources = privateSources(root)
  checkExample(join(root, '.env.example'))
  const target = join(distDirectory(root), PRIVATE_FOLDER)
  mkdirSync(target, { recursive: true })
  for (const file of sources) {
    const destination = join(target, 'server', relative(join(root, 'server'), file))
    mkdirSync(dirname(destination), { recursive: true })
    copyFileSync(file, destination)
  }
  copyFileSync(join(root, '.env.example'), join(target, '.env.example'))
}

export async function buildProject(root = PROJECT_ROOT, args = []) {
  // No arbitrary outDir/config overrides can redirect build cleanup or output.
  if (args.length && !(args.length === 2 && args[0] === '--mode' && /^[a-zA-Z0-9_-]+$/.test(args[1]))) {
    throw new Error('Supported build option: --mode <name>')
  }
  cleanBuild(root)
  try {
    privateSources(root)
    checkExample(join(root, '.env.example'))
    for (const file of filesIn(join(root, 'public'))) {
      if (relative(join(root, 'public'), file).split(/[\\/]/).some(part => /^(?:\.env(?:\..*)?|cache|server|node_modules|\.git)$/i.test(part))) {
        throw new Error('Private/runtime files must not be placed in public/')
      }
    }
    const typecheck = spawnSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-b'], { cwd: root, stdio: 'inherit', windowsHide: true })
    if (typecheck.status !== 0) throw new Error('TypeScript build failed')
    const { build } = await import('vite')
    await build({ root, ...(args.length ? { mode: args[1] } : {}), build: { outDir: join(distDirectory(root), PUBLIC_FOLDER), emptyOutDir: true, sourcemap: false } })
    packagePrivate(root)
    checkDist(root)
  } catch (error) {
    cleanBuild(root)
    throw error
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { await buildProject(PROJECT_ROOT, process.argv.slice(2)) }
  catch (error) { console.error(`Production build failed: ${error.message}`); process.exitCode = 1 }
}
