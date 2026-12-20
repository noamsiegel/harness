import { resolve } from 'node:path'
import { resolveTarget } from './target'

const args = process.argv.slice(2)
const target = resolveTarget(args)
const budget = args.find(arg => arg.startsWith('--allow-writes='))?.slice(15)
const child = Bun.spawn(['bun', resolve(import.meta.dir, '../../artifacts.ts'), 'load', resolve(import.meta.dir, '../bundle'), '--config', target.config,
  ...(budget === undefined ? [] : ['--allow-writes', budget])], { stdout: 'inherit', stderr: 'inherit' })
process.exit(await child.exited)
