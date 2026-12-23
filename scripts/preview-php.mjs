import { startLocalStack, scenarios } from '../tests/helpers/local-stack.mjs'

const args = process.argv.slice(2)
const scenario = args.includes('--scenario') ? args[args.indexOf('--scenario') + 1] : 'both-online'
const port = Number(args.includes('--port') ? args[args.indexOf('--port') + 1] : 8090)
if (!scenarios.includes(scenario) || !Number.isInteger(port) || port < 1024 || port > 65535) {
  console.error(`Use --port 1024..65535 and --scenario ${scenarios.join('|')}`)
  process.exit(1)
}
const stack = await startLocalStack({ scenario, port })
console.log(`Local fixture preview: ${stack.url}\nScenario: ${scenario}. All upstream calls use a local stub; no real gateway is contacted.\nCompiled React + PHP + cURL. Private config/cache remain outside the document root.\nPress Ctrl+C to stop and remove the generated preview.`)
let stopping = false
async function stop() {
  if (stopping) return
  stopping = true
  await stack.stop()
}
process.on('SIGINT', () => { void stop() })
process.on('SIGTERM', () => { void stop() })
