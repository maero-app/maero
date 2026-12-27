// 폰 화면 조각(*-client.ts)의 클래스 이름이 다른 파일의 전역 모양과 겹치지 않는지 본다.
// 겹치면 목록 줄의 테두리·여백 같은 것이 새어 든다 (알림 시트의 .prow, 비밀값 시트의 .sec에서 실제로 있었다).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { PUSH_CSS, PUSH_JS } from '../../src/main/remote/push-client'

/** 어디서나 일부러 함께 쓰는 부품. 새 이름은 정말 같은 부품일 때만 더한다 */
const SHARED = ['ic', 'icw', 'gx', 'btn', 'icon-btn', 'text-btn', 'field', 'bar', 'sub', 'sheet', 'note', 'msg', 'tab', 'ucard', 'spin']
/** 한 파일이 다른 화면의 부품을 일부러 고쳐 쓰는 곳 */
const BORROWED: Record<string, string[]> = {
  'msgsource-client.ts': ['mwrap'],
  'push-client.ts': ['warnbox']
}

type Part = { css: string; js: string }
const RAW = /CSS = String\.raw`([\s\S]*?)`/g
const part = (src: string): Part => ({ css: [...src.matchAll(RAW)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, ''), js: src.replace(RAW, '') })
const selectors = (css: string): string[] => [...css.matchAll(/([^{};]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(',')).map((s) => s.trim())
/** 앞에 아무 조건 없이 클래스 하나로만 건 모양: 화면 어디에나 걸린다 */
const globals = (p: Part): string[] => selectors(p.css).flatMap((s) => /^\.([\w-]+)$/.exec(s)?.[1] ?? [])
const used = (p: Part): Set<string> =>
  new Set([
    ...selectors(p.css).flatMap((s) => [...s.matchAll(/\.([a-zA-Z][\w-]*)/g)].map((m) => m[1])),
    ...[...p.js.matchAll(/\bel\('\w+', '([^']+)'|className = '([^']+)'|classList\.\w+\('([^']+)'/g)].flatMap((m) => (m[1] ?? m[2] ?? m[3]).split(/\s+/)).filter(Boolean)
  ])

/** 겹친 이름: "쓰는 파일 .이름 (주인 파일)" */
function clashes(parts: Record<string, Part>): string[] {
  const owner = new Map<string, Set<string>>()
  for (const [f, p] of Object.entries(parts)) for (const c of globals(p)) owner.set(c, (owner.get(c) ?? new Set()).add(f))
  const out: string[] = []
  for (const [f, p] of Object.entries(parts)) {
    if (!f.endsWith('-client.ts')) continue
    for (const c of used(p)) {
      if (SHARED.includes(c) || BORROWED[f]?.includes(c)) continue
      // linear-css.ts는 다른 파일의 모양을 덮어쓰는 층이라, 조각이 주인인 이름을 다시 적는 것은 겹침이 아니다
      const others = [...(owner.get(c) ?? [])].filter((o) => o !== f && !(o === 'linear-css.ts' && owner.get(c)?.has(f)))
      if (others.length) out.push(`${f} .${c} (${others.join(', ')})`)
    }
  }
  return out
}

const dir = join(process.cwd(), 'src/main/remote')
const files = readdirSync(dir).filter((f) => /^(?:mobile-ui|linear-css|[\w-]+-client)\.ts$/.test(f))
const parts = Object.fromEntries(files.map((f) => [f, part(readFileSync(join(dir, f), 'utf8'))]))

test('폰 화면 조각의 클래스 이름은 다른 파일의 전역 모양과 겹치지 않는다', () => {
  // 읽는 방법이 깨져 아무것도 못 보고 통과하는 일을 막는다
  assert.ok(globals(parts['mobile-ui.ts']).includes('prow') && globals(parts['mobile-ui.ts']).includes('sec'))
  assert.ok(used(parts['push-client.ts']).has('push-opt'))
  assert.deepEqual(clashes(parts), [])
})

test('겹친 이름을 넣으면 잡는다 (모양 쪽, 코드 쪽 모두)', () => {
  const bad = (css: string, js: string) => {
    const p = parts['push-client.ts']
    return clashes({ ...parts, 'push-client.ts': { css: p.css + css, js: p.js + js } })
  }
  assert.deepEqual(bad('.pushcard .prow{display:flex}', ''), ['push-client.ts .prow (mobile-ui.ts)'])
  assert.deepEqual(bad('', "el('label', 'prow fixed')"), ['push-client.ts .prow (mobile-ui.ts)'])
})

test('알림 시트: 상자를 겹치지 않고, 종류 목록은 접지 않으며, 알림 끄기가 맨 아래다', () => {
  assert.match(PUSH_CSS, /\.sheet \.pushcard\{[^}]*border:0[^}]*padding:0/)
  assert.ok(!/el\('details', 'p/.test(PUSH_JS))
  assert.match(PUSH_JS, /fill\(\[prefsBox\(\), testBtn\(\), said, off\]\)/)
  // 승인 요청 줄에는 스위치가 없고, 일부만 켜진 줄은 글로도 알린다
  assert.match(PUSH_JS, /'push-name', '승인 요청'\)\)\n[^\n]*ic\('lock'\)[^\n]*'항상 켜짐'/)
  assert.match(PUSH_JS, /some\.hidden = !r\.i\.indeterminate/)
  assert.match(PUSH_CSS, /\.push-opt\{[^}]*min-height:48px/)
})
