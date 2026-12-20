import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { configUrl, requireLocalUrl } from '../../app/dev/port'

export function resolveTarget(args: string[]) {
  if (args.includes('--prod')) throw new Error('Local targets only; remote operations require a separate publisher')
  const configArg = args.find(arg => arg.startsWith('--config='))?.slice(9)
  const config = resolve(configArg ?? process.env.ARTIFACTS_CONFIG ?? `${import.meta.dir}/../../app/dev/app.json`)
  const saved = JSON.parse(readFileSync(config, 'utf8')) as { url: string }
  const url = requireLocalUrl(configUrl(config, saved.url))
  const host = args.find(arg => arg.startsWith('--host='))?.slice(7)
  if (host) requireLocalUrl(host)
  return { config, url, host }
}
