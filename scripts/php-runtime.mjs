import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'

export function phpRuntime() {
  const executable = process.env.PHP_BINARY || 'php'
  const probe = spawnSync(executable, ['-m'], { encoding: 'utf8', windowsHide: true })
  if (probe.error || probe.status !== 0) throw new Error('PHP 8.3+ is required. Add PHP to PATH or set PHP_BINARY.')
  if (/^curl\s*$/im.test(probe.stdout)) return { executable, args: [] }
  // Windows PHP zip installs often have no php.ini. Enable the installed extension
  // for this child process only; never modify global PHP settings.
  if (process.platform === 'win32') {
    const location = spawnSync('where.exe', [executable], { encoding: 'utf8', windowsHide: true })
    const path = location.stdout?.trim().split(/\r?\n/)[0]
    if (path) {
      const args = ['-d', `extension_dir=${join(dirname(path), 'ext')}`, '-d', 'extension=curl']
      const check = spawnSync(executable, [...args, '-m'], { encoding: 'utf8', windowsHide: true })
      if (check.status === 0 && /^curl\s*$/im.test(check.stdout)) return { executable, args }
    }
  }
  throw new Error('PHP cURL is required. Enable extension=curl in your PHP configuration (Ubuntu: php-curl).')
}
