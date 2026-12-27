import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tomlString } from './env'
import { codexAuthFiles, guardGlobs, privatePaths } from './private-paths'
import { guardProbe } from './shell-guard'

/**
 * Codex의 공식 권한 프로필(default_permissions + [permissions.<이름>])로 읽기 금지를 건다.
 * sandbox_mode와 같은 범위(작업 폴더 쓰기 또는 읽기 전용, 셸 네트워크 끔)에 금지 목록을 더한 것이고, 셸과 view_image 같은 파일 도구에 모두 걸린다.
 * Codex 본체와 MCP 서버(IDE 브리지)는 이 샌드박스 밖이라 로그인과 도구는 그대로 된다.
 * 확인: codex-cli 0.179.0, 문서 learn.chatgpt.com/docs/permissions. sandbox_mode와 함께 넘기지 않는다.
 */
const NAME = 'maero'

/** 금지 목록을 담은 -c 인자. danger-full-access는 프로필을 물려받을 수 없어 null (shell-guard.ts가 바깥에서 감싼다) */
export function codexPermissionArgs(o: { sandbox: string; cwd: string; codexHome?: string; home?: string; /** 신뢰한 폴더: 작업 폴더에 쓸 수 있을 때만 함께 쓰게 한다 */ trusted?: string[] }): string[] | null {
  const base = o.sandbox === 'workspace-write' ? ':workspace' : o.sandbox === 'read-only' ? ':read-only' : null
  if (!base) return null
  const p = privatePaths({ agent: 'codex', cwd: o.cwd, ownDir: o.codexHome, home: o.home })
  const fs = new Map<string, string>()
  for (const d of [...p.deny, ...codexAuthFiles(o.codexHome, o.home), ...guardGlobs()]) fs.set(d, 'deny')
  for (const r of p.read) fs.set(r, 'read')
  if (base === ':workspace') {
    for (const d of o.trusted ?? []) {
      fs.set(d, 'write')
      // 작업 폴더에서 Codex가 스스로 막는 곳과 같게: 나중에 저절로 실행되거나 Codex 설정이 되는 곳은 읽기만
      for (const n of ['.git', '.codex', '.agents']) fs.set(join(d, n), 'read')
    }
  }
  const table = [...fs].map(([k, v]) => `${tomlString(k)}=${tomlString(v)}`).join(',')
  return ['-c', `default_permissions=${tomlString(NAME)}`, '-c', `permissions.${NAME}={extends=${tomlString(base)},filesystem={${table}}}`]
}

const checked = new Map<string, boolean>()
/** 이 Codex가 프로필을 실제로 거는가: 막혀야 하는 파일을 읽어 본다. 옛 버전이면 false (부르는 쪽이 sandbox_mode로 돌아가고 알린다) */
export function codexEnforces(bin: string, args: string[], env: Record<string, string>): boolean {
  const key = [bin, ...args].join('\0')
  let ok = checked.get(key)
  if (ok === undefined) {
    // 이 앱이 이미 샌드박스 안이면 probe를 쓰지 못한다: 그때도 오류로 멈추지 않고 못 건 것으로 본다
    let probe = ''
    try {
      probe = guardProbe()
    } catch {
      /* 아래에서 실패로 처리 */
    }
    const r = spawnSync(bin, ['sandbox', '-P', NAME, ...args, '--', '/bin/sh', '-c', 'cat "$0" 2>/dev/null; echo sandboxed', probe], { env, encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'pipe'] })
    ok = !!probe && r.status === 0 && r.stdout === 'sandboxed\n'
    checked.set(key, ok)
    if (!ok) console.error('[codex-permissions] 이 Codex에서 읽기 금지 프로필을 쓸 수 없습니다:', String(r.stderr || r.error || '').split('\n')[0].slice(0, 200))
  }
  return ok
}
