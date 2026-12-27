import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type * as Rolldown from 'rolldown'

/** 지금 소스로 마에로 브리지(MCP 서버)를 묶어 dir에 두고 경로를 돌려준다. 이미 있으면 그대로 쓴다 */
export async function buildBridge(dir: string): Promise<string> {
  const file = join(dir, 'bridge.mjs')
  if (existsSync(file)) return file
  const root = process.cwd()
  const { rolldown } = (await import(createRequire(join(root, 'package.json')).resolve('rolldown'))) as typeof Rolldown
  const b = await rolldown({ input: join(root, 'src/mcp/bridge-server.ts'), platform: 'node', external: [/^node:/], resolve: { alias: { '@shared': join(root, 'src/shared') } }, logLevel: 'silent' })
  await b.write({ file, format: 'esm' })
  return file
}
