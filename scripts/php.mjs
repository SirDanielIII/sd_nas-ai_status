import { spawnSync } from 'node:child_process'
import { phpRuntime } from './php-runtime.mjs'

try {
  const { executable, args } = phpRuntime()
  const result = spawnSync(executable, [...args, ...process.argv.slice(2)], { stdio: 'inherit', windowsHide: true })
  process.exitCode = result.status ?? 1
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
