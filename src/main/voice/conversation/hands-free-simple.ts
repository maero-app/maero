/**
 * 핸즈프리 단순 명령 실행기: 모델 없이 바로 실행한다 (앱·URL·폴더 열기는 open, 볼륨은 osascript).
 * 셸을 거치지 않고 고정 argv로만 실행한다. dryRun이면 실행하지 않고 할 일만 돌려준다(테스트·벤치).
 */
import { execFile } from 'node:child_process'
import { isUiCommand, type SimpleCommand } from './hands-free'

export interface SimpleResult {
  ok: boolean
  ms: number
  argv: string[][]
  detail: string
}

function run(cmd: string, args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 10_000 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(err ? stderr || err.message : stdout).trim() }))
  })
}

/** 실행할 명령 목록 (순수: 테스트가 본다) */
export function simpleArgv(c: SimpleCommand, currentVolume?: number): string[][] {
  switch (c.kind) {
    case 'open-app':
      return [['open', '-a', c.app]]
    case 'open-url':
      return [c.app ? ['open', '-a', c.app, c.url] : ['open', c.url]]
    case 'open-folder':
      return [['open', c.path]]
    case 'volume': {
      if (c.mute !== null) return [['osascript', '-e', `set volume output muted ${c.mute ? 'true' : 'false'}`]]
      const level = c.level ?? Math.max(0, Math.min(100, (currentVolume ?? 50) + c.delta))
      return [['osascript', '-e', `set volume output volume ${Math.round(level)}`]]
    }
    default: // 금지 앱, 화면 제어 엔진으로 하는 것(hands-free-quick.ts)
      return []
  }
}

export async function runSimple(c: SimpleCommand, o: { dryRun?: boolean } = {}): Promise<SimpleResult> {
  const t0 = Date.now()
  if (c.kind === 'blocked-app') return { ok: false, ms: 0, argv: [], detail: '조작 금지 앱' }
  if (isUiCommand(c)) return { ok: !!o.dryRun, ms: 0, argv: [], detail: o.dryRun ? 'dry-run' : '' }
  let cur: number | undefined
  if (c.kind === 'volume' && c.level === null && c.mute === null && !o.dryRun) {
    const r = await run('osascript', ['-e', 'output volume of (get volume settings)'])
    cur = Number(r.out) || 50
  }
  const argv = simpleArgv(c, cur)
  if (o.dryRun) return { ok: true, ms: Date.now() - t0, argv, detail: 'dry-run' }
  for (const [cmd, ...args] of argv) {
    const r = await run(cmd, args)
    if (!r.ok) return { ok: false, ms: Date.now() - t0, argv, detail: r.out.slice(0, 300) }
  }
  return { ok: true, ms: Date.now() - t0, argv, detail: '' }
}
