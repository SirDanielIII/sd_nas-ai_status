import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { phpRuntime } from './php-runtime.mjs'

const { executable, args } = phpRuntime()
function check(directory) {
  for (const file of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, file.name)
    if (file.isDirectory()) check(path)
    else if (file.name.endsWith('.php')) {
      const result = spawnSync(executable, [...args, '-l', path], { stdio: 'inherit', windowsHide: true })
      if (result.status !== 0) process.exitCode = 1
    }
  }
}
for (const directory of process.argv.length > 2 ? process.argv.slice(2) : ['public', 'server', 'tests']) check(directory)
