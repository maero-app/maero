// 핸즈프리 속도: 즉시 명령 넓히기, 화면 미리 읽기, 세션을 뒤에서 바꾸기, 시간 기록.
// 가짜 claude와 가짜 엔진만 쓴다. 실제 앱·키보드·마우스·마이크를 건드리지 않는다
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { preRoute } from '../../src/main/voice/conversation/route'
import { isRiskyName, parseSimpleCommand, type UiCommand } from '../../src/main/voice/conversation/hands-free'
import { PEEK_CHARS, resultText, ScreenPeek, trimScreen, type Front } from '../../src/main/voice/conversation/hands-free-peek'
import { parseFound, runQuick } from '../../src/main/voice/conversation/hands-free-quick'
import { HANDS_FREE_ID, HandsFreeExecutor } from '../../src/main/voice/conversation/hands-free-executor'
import { makeHandsFreeGuard } from '../../src/main/voice/conversation/ide-ports'
import { ConversationService, type HandsFreePort } from '../../src/main/voice/conversation/service'
import { ComputerAgent } from '../../src/main/computer-agent'
import { BridgeTokens } from '../../src/main/bridge-tokens'
import * as V from '../../src/shared/voice'
import type { ConvEvent } from '../../src/shared/types'
import { fakeTts } from './helpers/fake-synth'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`시간 초과: ${cond.toString()}`)
    await wait(10)
  }
}
const ok = (app: string, text: string) => ({ __mcp: true, isError: false, content: [{ type: 'text', text: `[안내]\n<app-data app="${app}">\n${text}\n</app-data>` }] })
const bad = { __mcp: true, isError: true, content: [{ type: 'text', text: '실패' }] }

// ── 즉시 명령: 말 ──

const kind = (s: string): string => {
  const c = parseSimpleCommand(s)
  if (!c) return '-'
  if (c.kind === 'scroll') return `scroll ${c.to ?? c.dir}${c.to ? '' : ` ${c.pages}`}${c.app ? ` @${c.app}` : ''}`
  if (c.kind === 'nav') return c.go + (c.app ? ` @${c.app}` : '')
  if (c.kind === 'media') return c.play ? 'play' : 'pause'
  if (c.kind === 'press') return `press ${c.name}${c.app ? ` @${c.app}` : ''}`
  if (c.kind === 'open-app') return `app ${c.app}`
  if (c.kind === 'open-url') return `url ${c.label}`
  if (c.kind === 'volume') return `vol ${c.level ?? c.mute ?? c.delta}`
  return c.kind
}

test('즉시 명령: 자연스러운 한국어 변형을 받는다', () => {
  const table: [string, string[]][] = [
    ['scroll down 0.8', ['스크롤 내려 줘', '스크롤 좀 내려줘.', '화면 내려 줘', '아래로 스크롤해 줘', '아래로 내려가 줘', '스크롤해 줘', '어, 밑으로 내려 줄래?', '페이지 아래로 내려 주세요', '스크롤 다운']],
    ['scroll down 0.4', ['스크롤 조금 내려 줘', '살짝 아래로 내려 줘']],
    ['scroll down 3', ['화면 쭉 내려 줘', '스크롤 많이 내려 줘']],
    ['scroll up 0.8', ['스크롤 올려 줘', '위로 올려 줘', '화면 위로 올려 줄 수 있어?', '위로 올라가 줘']],
    ['scroll top', ['맨 위로 가 줘', '맨 위로', '페이지 맨 처음으로 올라가 줘']],
    ['scroll bottom', ['맨 아래로 내려 줘', '제일 끝으로 가 줘']],
    ['back', ['뒤로 가 줘', '뒤로', '뒤로 가기', '이전 페이지로 돌아가 줘', '이제 뒤로 좀 가 줘']],
    ['forward', ['앞으로 가 줘', '앞으로 가기']],
    ['new-tab', ['새 탭', '새 탭 열어 줘', '새 탭 하나 열어 줄래?', '새로운 탭 띄워 줘']],
    ['next-tab', ['다음 탭', '다음 탭으로 가 줘', '옆 탭으로 넘어가 줘', '다음 탭 보여 줘', '다음 탭 눌러 줘']],
    ['prev-tab', ['이전 탭으로 가 줘', '이전 탭', '왼쪽 탭으로 이동해 줘']],
    ['new-tab @Safari', ['사파리에서 새 탭 열어 줘']],
    ['scroll down 0.8 @Google Chrome', ['크롬 스크롤 내려 줘', '크롬에서 스크롤 내려 줘']],
    ['play', ['재생', '재생해 줘', '음악 재생해 줘', '영상 다시 재생해 줘']],
    ['pause', ['일시 정지', '일시정지해 줘', '음악 멈춰 줘', '영상 잠깐 멈춰', '재생 정지', '노래 정지해 줘']],
    ['press 공유', ['공유 눌러 줘', '공유 버튼 눌러 줘', '공유 버튼을 좀 눌러 줄래?', '공유 클릭해 줘']],
    ['press 공유 @Safari', ['사파리에서 공유 버튼 눌러 줘']],
    ['app Google Chrome', ['크롬으로 전환해 줘', '크롬으로 가 줘', '크롬 앞으로 가져와 줘', '크롬 좀 열어 줄 수 있어?', '저기 크롬 켜 봐']],
    ['app Notes', ['메모 앱으로 전환해 줘', '메모 열어 주시겠어요?']],
    // 실제 기록에서 모델로 넘어갔던 말
    ['vol 30', ['사운드 한 30으로 좀 키워줘.', '볼륨 30 정도로 맞춰 줘']],
    ['url 네이버 지도', ['네이버 지도 들어가 봐.', '네이버 지도 열어 줘']],
    ['vol true', ['소리 꺼 줘']],
    ['vol false', ['소리 켜 줘']],
    ['blocked-app', ['터미널에서 새 탭 열어 줘', '터미널로 전환해 줘', '마에로에서 목록 눌러 줘']]
  ]
  for (const [want, says] of table) for (const s of says) assert.equal(kind(s), want, s)
})

test('즉시 명령: 말 전체가 명령이 아니면 하지 않는다', () => {
  for (const s of [
    '스크롤하는 법 알려 줘', '스크롤이 왜 안 돼?', '스크롤 내리지 마', '스크롤 내려서 결제 버튼 찾아 줘', '뒤로 미뤄 줘', '뒤로 가기 버튼 어디 있어?', '앞으로 잘해 줘', '앞으로 뭐 할까?', '다음 페이지로 가 줘', '새 탭에서 네이버 검색해 줘',
    '새 탭 열고 유튜브 틀어 줘', '탭 닫아 줘', '창 닫아 줘', '크롬 꺼 줘', '크롬 종료해 줘', '유튜브 꺼 줘', '이 버튼 눌러 줘', '그거 눌러 줘', '저거 클릭해 줘', '두 번째 링크 눌러 줘', '왼쪽 위 버튼 눌러 줘', '공유 두 번 눌러 줘', '공유 누르지 마', '공유 눌러?', '공유 누르면 뭐가 돼?',
    '메뉴에서 공유 눌러 줘', '재생 목록 만들어 줘', '재생해?', '설정으로 가 줘', '다음으로 가 줘', '메모로 바꿔 줘', '계산기 열어?', '내려 줘', '정지', '볼륨이 왜 커졌어?', '크롬으로 네이버에서 뉴스 찾아 줘'
  ]) assert.equal(kind(s), '-', s)
})

test('즉시 명령: 보내기·삭제·결제·확인·로그인 류의 이름은 누르지 않는다', () => {
  for (const n of ['보내기', '메일 보내기', '전송', '답장', '게시', '올리기', '삭제', '지우기', '모두 지우기', '휴지통 비우기', '결제', '결제하기', '구매', '주문하기', '송금', '이체', '확인', '예', '네', '동의', '승인', '허용', '로그인', '로그아웃', '취소', '저장', '닫기', '종료', '설치', '업데이트', '재시동', '통화', '완료', '계속',
    'Send', 'Delete', 'Pay now', 'Buy', 'Place order', 'OK', 'Yes', 'Sign in', 'Log out', 'Submit', 'Confirm', 'Close', 'Quit', 'Save', 'Post', 'Move to Trash', 'Allow']) {
    assert.equal(isRiskyName(n), true, n)
    assert.equal(parseSimpleCommand(`${n} 버튼 눌러 줘`), null, n)
  }
  for (const n of ['공유', '검색', '다음', '목록', '받은 편지함', '굵게', 'Bookmarks', '더 보기']) assert.equal(isRiskyName(n), false, n)
})

test('즉시 명령: 꺼져 있거나 앱·앞 대화 이야기면 앞단이 가린다', () => {
  for (const s of ['스크롤 내려 줘', '공유 버튼 눌러 줘', '새 탭 열어 줘']) {
    assert.equal(preRoute(s, false), null, s)
    assert.equal(preRoute(s, true)?.plan.kind, 'simple', s)
  }
  assert.equal(preRoute('세션 목록 눌러 줘', true), null)
  assert.deepEqual(preRoute('터미널에서 새 탭 열어 줘', true)?.plan, { kind: 'blocked', reason: 'app-blocked' })
  assert.equal(preRoute('멈춰', true)?.plan.kind, 'stop')
})

// ── 즉시 명령: 하기 ──

type El = { index: number; role: string; title?: string; description?: string; enabled?: boolean }
function quick(o: { front?: string | null; fronts?: string[]; els?: El[]; truncated?: boolean; fail?: string } = {}) {
  const calls: { m: string; a: Record<string, unknown> }[] = []
  let n = 0
  const run = (c: UiCommand, alive?: () => boolean) =>
    runQuick(c, {
      front: async (): Promise<Front | null> => {
        const b = o.fronts ? o.fronts[Math.min(n++, o.fronts.length - 1)] : o.front === undefined ? 'com.apple.Safari' : o.front
        return b ? { bundle: b, pid: b } : null
      },
      resolve: async (a) => ({ Safari: ['com.apple.Safari'], Notes: ['com.apple.Notes'] })[a] ?? [],
      call: async (m, a) => {
        calls.push({ m, a })
        if (o.fail === m) return bad
        if (m === 'computer_query') return ok(String(a.app), JSON.stringify({ elements: (o.els ?? []).filter((e) => [e.title, e.description].some((x) => x?.toLowerCase() === String(a.text).toLowerCase())), truncated: !!o.truncated }))
        return ok(String(a.app), '됨')
      }
    }, alive)
  return { run, calls, did: () => calls.filter((c) => c.m !== 'computer_query').map((c) => `${c.m.slice(9)} ${c.a.key ?? c.a.direction ?? c.a.element_index} ${c.a.app}`) }
}
const nav = (go: 'back' | 'new-tab' | 'next-tab' | 'prev-tab', app: string | null = null): UiCommand => ({ kind: 'nav', go, app })
const press = (name: string, app: string | null = null): UiCommand => ({ kind: 'press', name, app })

test('즉시 명령 실행: 맨 앞 앱이나 말한 앱에 하고, 키의 뜻을 모르는 앱은 실행 담당에게 넘긴다', async () => {
  let q = quick()
  assert.deepEqual(await q.run({ kind: 'scroll', dir: 'down', pages: 0.8, app: null }), { ok: true })
  for (const g of ['back', 'new-tab', 'next-tab', 'prev-tab'] as const) assert.equal((await q.run(nav(g))).ok, true)
  assert.deepEqual(q.did(), ['scroll down com.apple.Safari', 'press_key cmd+Left com.apple.Safari', 'press_key cmd+t com.apple.Safari', 'press_key ctrl+Tab com.apple.Safari', 'press_key ctrl+shift+Tab com.apple.Safari'])
  q = quick({ front: 'com.apple.Notes' })
  for (const c of [nav('new-tab'), nav('back'), { kind: 'scroll', dir: 'up', pages: 1, to: 'top', app: null } as UiCommand]) assert.deepEqual(await q.run(c), { ok: false, fallback: true })
  assert.deepEqual(q.did(), [], '메모의 cmd+t·cmd+[는 다른 뜻이다')
  assert.equal((await q.run(nav('new-tab', 'Safari'))).ok, true)
  assert.deepEqual(q.did(), ['press_key cmd+t com.apple.Safari'])
  assert.deepEqual(await quick({ front: null }).run(nav('back')), { ok: false, fallback: true })
  assert.deepEqual(await quick({ fail: 'computer_press_key' }).run(nav('back')), { ok: false }, '이미 눌렸을 수 있으니 실행 담당이 되풀이하지 않는다')
})

test('즉시 명령 실행: 금지 앱·인증창이 맨 앞이면 아무것도 부르지 않는다', async () => {
  for (const front of ['com.apple.Terminal', 'com.apple.keychainaccess', 'com.1password.1password', 'com.github.Electron', 'com.openai.codex', 'com.apple.SecurityAgent']) {
    const q = quick({ front })
    assert.deepEqual(await q.run({ kind: 'scroll', dir: 'down', pages: 1, app: null }), { ok: false, blocked: true }, front)
    assert.deepEqual(await q.run(press('공유')), { ok: false, blocked: true }, front)
    assert.deepEqual(q.calls, [], front)
  }
})

test('이름으로 누르기: 정확히 하나일 때만 누르고, 아니면 누르지 않고 넘긴다', async () => {
  const pass = { ok: false, fallback: true }
  const share: El = { index: 7, role: 'AXButton', title: '공유' }
  const good = quick({ els: [share, { index: 8, role: 'AXStaticText', title: '공유' }, { index: 9, role: 'AXButton', title: '공유 설정' }] })
  assert.deepEqual(await good.run(press('공유')), { ok: true })
  assert.deepEqual(good.did(), ['click 7 com.apple.Safari'])
  const no: [string, Parameters<typeof quick>[0]][] = [
    ['없음', { els: [] }],
    ['둘', { els: [share, { index: 12, role: 'AXLink', title: '공유' }] }],
    ['글자뿐', { els: [{ index: 8, role: 'AXStaticText', title: '공유' }] }],
    ['다 보지 못함', { els: [share], truncated: true }],
    ['꺼진 버튼', { els: [{ ...share, enabled: false }] }],
    ['설명이 위험', { els: [{ ...share, description: '메시지 보내기' }] }],
    ['찾기 실패', { els: [share], fail: 'computer_query' }],
    ['찾는 사이 앱이 바뀜', { els: [share], fronts: ['com.apple.Safari', 'com.apple.Notes'] }]
  ]
  for (const [why, o] of no) {
    const q = quick(o)
    assert.deepEqual(await q.run(press('공유')), pass, why)
    assert.deepEqual(q.did(), [], why)
  }
  const stop = quick({ els: [share] })
  assert.deepEqual(await stop.run(press('공유'), () => false), { ok: false }, '찾는 사이 "멈춰"')
  assert.deepEqual(stop.did(), [])
  const play = quick({ els: [{ index: 3, role: 'AXButton', description: '일시중지(k)' }] })
  assert.deepEqual(await play.run({ kind: 'media', play: false, app: null }), { ok: true })
  assert.deepEqual(await play.run({ kind: 'media', play: true, app: null }), pass, '이미 재생 중이면 재생 버튼이 없다')
  for (const t of ['', '글', '{}', '{"elements":[{"index":1}]}', '{"elements":[}']) assert.equal(parseFound(t), null, t)
})

// ── 화면 미리 읽기 ──

function peeker(o: { front?: string; tree?: string; others?: boolean; takeMs?: number; slow?: number } = {}) {
  const st = { front: o.front ?? 'com.apple.Notes', windows: '{"windows":[{"window_id":1}]}', now: 1000, others: !!o.others }
  const calls: string[] = []
  const logs: Record<string, unknown>[] = []
  const p = new ScreenPeek({
    front: async () => ({ bundle: st.front, pid: st.front }),
    call: async (m, a) => {
      calls.push(m.slice(9))
      if (o.slow) await wait(o.slow)
      return ok(String(a.app), m === 'computer_list_windows' ? st.windows : (o.tree ?? `App=${st.front}\n1 버튼 공유`))
    },
    others: () => st.others,
    now: () => st.now,
    takeMs: o.takeMs,
    log: (m) => logs.push(m)
  })
  return { p, st, calls, logs, reads: () => calls.filter((c) => c === 'get_app_state').length }
}

test('미리 읽기: 창이 그대로면 읽어 둔 것을 쓰고, 바뀌었거나 오래됐으면 다시 읽는다', async () => {
  const a = peeker()
  a.p.begin()
  await wait(5)
  assert.equal(a.reads(), 1)
  a.st.now += 500
  a.p.refresh()
  assert.equal(a.reads(), 1, '방금 읽었으면 다시 읽지 않는다')
  const t = await a.p.take()
  assert.equal(t.use, 'used')
  assert.match(t.peek!.text, /<app-data app="com\.apple\.Notes">[^]*1 버튼 공유[^]*<\/app-data>$/)
  assert.equal(a.reads(), 1)

  for (const change of [(s: typeof a.st) => (s.windows = '{"windows":[{"window_id":2}]}'), (s: typeof a.st) => (s.front = 'com.apple.Safari'), (s: typeof a.st) => (s.now += 6000)]) {
    const b = peeker()
    b.p.begin()
    await wait(5)
    change(b.st)
    const r = await b.p.take()
    assert.equal(r.use, 'reread')
    assert.equal(r.peek!.front.bundle, b.st.front)
    assert.equal(b.reads(), 2)
  }
  const c = peeker()
  c.p.begin()
  await wait(5)
  c.st.now += 2000
  c.p.refresh()
  await wait(5)
  assert.equal(c.reads(), 2, '긴 말이면 말 끝에 다시 읽어 둔다')
})

test('미리 읽기: 금지 앱·인증창·마에로는 읽지 않고, 다른 세션이 화면을 쓰는 중이면 하지 않는다', async () => {
  for (const front of ['com.apple.Terminal', 'com.apple.Passwords', 'com.apple.keychainaccess', 'com.1password.1password', 'com.anthropic.claudefordesktop', 'com.github.Electron', 'com.apple.SecurityAgent', 'com.apple.LocalAuthentication.UIAgent']) {
    const a = peeker({ front })
    a.p.begin()
    assert.deepEqual(await a.p.take(), { peek: null, use: 'none' }, front)
    assert.deepEqual(a.calls, [], front)
  }
  const b = peeker({ others: true })
  assert.equal((await b.p.take()).peek, null)
  assert.deepEqual(b.calls, [])
  const agent = new ComputerAgent()
  agent.resolveApp = async (x) => [x]
  agent.callEngine = async () => ({ content: [{ type: 'text', text: '1 버튼' }] })
  await agent.call({ id: HANDS_FREE_ID, title: '' }, 'computer_query', { app: 'com.apple.Notes', text: 'x' })
  assert.equal(agent.usedByOther(HANDS_FREE_ID), false)
  await agent.call({ id: '작업자', title: '' }, 'computer_query', { app: 'com.apple.Notes', text: 'x' })
  assert.equal(agent.usedByOther(HANDS_FREE_ID), true)
  await wait(5)
  assert.equal(agent.usedByOther(HANDS_FREE_ID, 1), false)
})

test('미리 읽기: 버리면 늦게 온 것도 쓰지 않고, 기록에 화면 글이 없고, 늦으면 기다리지 않는다', async () => {
  const a = peeker({ slow: 20, tree: '비밀 이야기' })
  a.p.begin()
  a.p.drop()
  await wait(80)
  assert.equal((a.p as unknown as { shot: unknown }).shot, null)
  a.p.begin()
  await wait(80)
  assert.doesNotMatch(JSON.stringify(a.logs), /비밀 이야기/)
  const slow = peeker({ slow: 100, takeMs: 30 })
  assert.deepEqual(await slow.p.take(), { peek: null, use: 'late' })
})

test('미리 읽기: 길면 줄 단위로 자르고 데이터 표시와 초점 줄은 남긴다', () => {
  const body = Array.from({ length: 3000 }, (_, i) => `${i} 버튼 이름${i}`).join('\n') + '\n\nThe focused UI element is 5 텍스트 필드.'
  const t = trimScreen(resultText(ok('com.apple.Notes', body))!)
  assert.ok(t.length < PEEK_CHARS + 500, String(t.length))
  assert.match(t, /^\[안내\]\n<app-data app="com\.apple\.Notes">\n0 버튼 이름0\n/)
  assert.match(t, /\(길어서 여기까지만 붙였다[^\n]*\nThe focused UI element is 5 텍스트 필드\.\n<\/app-data>$/)
  const lines = t.split('\n').filter((l) => /^\d+ 버튼/.test(l))
  assert.match(lines.at(-1)!, /^(\d+) 버튼 이름\1$/, '줄 가운데를 자르지 않는다')
  assert.equal(trimScreen('짧은 글'), '짧은 글')
  assert.equal(trimScreen('표시가 없는 글'.repeat(5000)), '')
})

test('미리 읽기: 붙인 뒤 창이 바뀌었으면 첫 누르기를 거부하고, 다시 읽은 뒤에는 막지 않는다', async () => {
  const click = { app: 'com.apple.Notes', element_index: '1' }
  const batch = { app: 'Notes', steps: [{ tool: 'click', args: { element_index: '1' } }] }
  const load = async () => {
    const a = peeker()
    await a.p.take()
    return a
  }
  let a = await load()
  assert.equal(await a.p.stale('click', click, []), null, '그대로')
  for (const args of [click, batch]) {
    a = await load()
    a.st.windows = '{"windows":[]}'
    assert.equal(await a.p.stale('click', { app: 'Safari', element_index: '1' }, ['com.apple.Safari']), null, '다른 앱')
    assert.match((await a.p.stale('click', args, ['com.apple.Notes']))!, /다시 읽고/)
    assert.equal(await a.p.stale('click', args, ['com.apple.Notes']), null, '한 번만 알린다')
  }
  a = await load()
  a.st.windows = '{"windows":[]}'
  assert.equal(await a.p.stale('get_app_state', click, []), null)
  assert.equal(await a.p.stale('click', click, []), null, '모델이 다시 읽었다')
})

test('검사: 시킨 일이 없을 때는 읽기 두 가지만, 금지 앱은 그때도 거부한다', async () => {
  let acting = false
  const guard = makeHandsFreeGuard({ acting: () => acting, resolve: async (a) => [a], stale: async () => '낡음', log: () => {} })
  assert.equal(await guard('computer_get_app_state', { app: 'com.apple.Notes' }, true), null)
  assert.equal(await guard('computer_list_windows', { app: 'com.apple.Notes' }, true), null)
  for (const m of ['click', 'press_key', 'scroll', 'type_text', 'batch', 'open_settings']) assert.ok(await guard('computer_' + m, { app: 'com.apple.Notes' }, true), m)
  assert.ok(await guard('computer_get_app_state', { app: 'com.apple.Terminal' }, true))
  assert.match((await guard('computer_get_app_state', { app: 'com.apple.Notes' }))!, /멈췄거나/)
  acting = true
  assert.equal(await guard('computer_click', { app: 'com.apple.Notes' }), '낡음')
})

// ── 실행 담당: 붙이기·교체·기록 ──

const FAKE = `
const fs = require('node:fs')
const log = (o) => fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ pid: process.pid, ...o }) + '\\n')
const slow = Number(fs.readFileSync(process.env.FAKE_LOG + '.slow', 'utf8'))
if (slow < 0) process.exit(3)
log({ start: true, args: process.argv.slice(2) })
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
const done = (t, bad) => out({ type: 'result', result: t, is_error: !!bad, usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 } })
process.on('SIGTERM', () => { log({ end: true }); process.exit(0) })
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'control_request') return done('', true)
  if (m.type !== 'user') return
  const text = m.message.content
  if (text.includes('연결 확인')) return setTimeout(() => done('네'), slow)
  log({ text })
  if (text.includes('오래')) return
  out({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: '{' } } })
  for (const name of ['mcp__maero__computer_query', 'mcp__maero__computer_click']) out({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } })
  setTimeout(() => done('했어요.'), 20)
})
`
function executor(peek?: ScreenPeek) {
  const dir = mkdtempSync(join(tmpdir(), 'hf-fast-'))
  const bin = join(dir, 'claude')
  const file = join(dir, 'log')
  writeFileSync(bin, `#!${process.execPath}\n${FAKE}`)
  chmodSync(bin, 0o755)
  writeFileSync(file, '')
  const slow = (ms: number) => writeFileSync(file + '.slow', String(ms))
  slow(0)
  const mcps: boolean[] = []
  const retired: string[] = []
  const ex = new HandsFreeExecutor({
    bin: () => bin,
    env: () => ({ PATH: process.env.PATH ?? '', FAKE_LOG: file }),
    model: () => 'claude-sonnet-5-5',
    mcp: (keep) => (mcps.push(keep), { name: 'maero', command: 'node', args: [], env: { N: String(mcps.length) } }) as never,
    retire: (m) => retired.push(m.env.N),
    approvalRule: () => '규칙',
    need: async () => null,
    claudeNeed: async () => null,
    peek,
    log: () => {}
  })
  const run = (text: string) => {
    let job!: ReturnType<typeof ex.run>
    const result = new Promise<boolean>((r) => (job = ex.run(text, { done: (_t, good) => r(good) })))
    return { result, job }
  }
  const seen = () => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as { pid: number; start?: boolean; end?: boolean; text?: string; args?: string[] })
  return { ex, run, seen, slow, mcps, retired }
}

test('실행 담당: effort low로 뜨고, 읽어 둔 화면을 요청에 붙이고, 시각과 횟수를 잰다', async () => {
  const a = peeker()
  const r = executor(a.p)
  try {
    const { result, job } = r.run('공유 눌러 줘')
    assert.equal(await result, true)
    const args = r.seen()[0].args!
    assert.equal(args[args.indexOf('--effort') + 1], 'low')
    assert.equal(args[args.indexOf('--model') + 1], 'claude-sonnet-5-5', '고른 모델 그대로')
    const text = r.seen().find((x) => x.text)!.text!
    assert.match(text, /공유 눌러 줘\n\n\[미리 읽은 화면\] 맨 앞 앱 com\.apple\.Notes[^]*<app-data[^]*<\/app-data>$/)
    const t = job.timing
    assert.deepEqual([t.reads, t.acts, t.peek, t.tokens], [1, 1, 'reread', { input: 5, cached: 100, output: 7 }])
    assert.ok(t.peekChars > 0 && t.sent! <= t.firstToken! && t.firstToken! <= t.firstTool! && t.firstTool! <= t.firstAct! && t.firstAct! <= t.end!)
    // 일하는 중에는 미리 읽지 않는다
    const long = r.run('오래 걸리는 일')
    await until(() => r.seen().filter((x) => x.text).length === 2)
    const n = a.calls.length
    r.ex.peek('start')
    r.ex.peek('end')
    await wait(20)
    assert.equal(a.calls.length, n)
    long.job.interrupt()
    assert.ok(long.job.timing.end)
  } finally {
    r.ex.stop()
  }
})

test('실행 담당: 12턴이 되면 다음 세션을 뒤에서 띄우고, 사용자는 기다리지 않으며, 옛 연결만 폐기한다', async () => {
  const r = executor()
  const starts = () => r.seen().filter((x) => x.start).length
  try {
    for (let i = 0; i < 11; i++) assert.equal(await r.run(`일 ${i}`).result, true)
    await until(() => starts() === 2)
    assert.deepEqual(r.mcps, [false, true], '다음 세션은 지금 토큰을 남긴 채 만든다')
    await until(() => r.retired.length === 1)
    assert.deepEqual(r.retired, ['1'])
    assert.equal(await r.run('바꾼 뒤').result, true)
    const [first, second] = r.seen().filter((x) => x.start).map((x) => x.pid)
    assert.equal(r.seen().filter((x) => x.text).at(-1)!.pid, second)
    await until(() => r.seen().some((x) => x.end && x.pid === first))

    // 준비가 느려도 그동안 온 일은 쓰던 세션이 바로 하고, 그 일을 끊지 않는다
    r.slow(400)
    for (let i = 0; i < 10; i++) await r.run(`둘 ${i}`).result
    await until(() => starts() === 3)
    const long = r.run('오래 걸리는 일')
    await until(() => r.seen().filter((x) => x.text).at(-1)!.text!.includes('오래'))
    assert.equal(r.seen().filter((x) => x.text).at(-1)!.pid, second)
    await wait(600)
    assert.deepEqual(r.retired, ['1'], '일하는 중에는 바꾸지 않는다')
    long.job.interrupt()
    await until(() => r.retired.length === 2)
  } finally {
    r.ex.stop()
  }
})

test('실행 담당: 다음 세션을 띄우지 못하면 쓰던 것을 그대로 쓰고 다음 일 뒤에 다시 해 본다', async () => {
  const r = executor()
  try {
    await r.run('처음').result
    r.slow(-1)
    for (let i = 0; i < 10; i++) await r.run(`일 ${i}`).result
    await until(() => r.retired.length === 1)
    assert.deepEqual(r.retired, ['2'], '못 뜬 것만 버린다')
    r.slow(0)
    assert.equal(await r.run('그래도 된다').result, true)
    await until(() => r.retired.length === 2)
    assert.deepEqual(r.retired, ['2', '1'])
    assert.equal(r.mcps.length, 3)
  } finally {
    r.ex.stop()
  }
})

test('브리지 토큰: keep으로 만들면 옛 토큰이 남고, retire는 그것만 없앤다', () => {
  const t = new BridgeTokens(mkdtempSync(join(tmpdir(), 'hf-tok-')))
  const read = (f: string) => readFileSync(f, 'utf8')
  const a = t.issue('x', ['computer'])
  const ka = read(a)
  const b = t.issue('x', ['computer'], true)
  const kb = read(b)
  assert.ok(t.verify(ka) && t.verify(kb))
  t.retire(a)
  assert.equal(t.verify(ka), null)
  assert.ok(t.verify(kb))
  const kc = read(t.issue('x', ['computer']))
  assert.equal(t.verify(kb), null, '기본은 지금처럼 옛것을 없앤다')
  t.revoke('x')
  assert.equal(t.verify(kc), null)
})

// ── 서비스: 즉시 명령·넘기기·미리 읽기·기록 ──

test('서비스: 말하는 동안 읽고, 조작이 아니면 버리고, 즉시 명령이 안 되면 실행 담당에게 넘기고, 시간을 숫자로 남긴다', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hf-svc-'))
  const claude = join(dir, 'claude')
  const audio = join(dir, 'rvaudio')
  writeFileSync(claude, `#!${process.execPath}\nrequire('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.type !== 'user') return; const r = m.message.content.includes('적어') ? 'R: act\\nS: 네, 적을게요.\\nU: x' : 'R: chat\\nS: 안녕하세요.\\nU: x'; console.log(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: r } } })); console.log(JSON.stringify({ type: 'result', result: r, is_error: false })) })\n`)
  writeFileSync(audio, `#!${process.execPath}
const out = (o) => console.log(JSON.stringify(o))
let talk = 0
const pcm = (v) => { const b = Buffer.alloc(1024); for (let i = 0; i < 512; i++) b.writeInt16LE(v, i * 2); return b.toString('base64') }
out({ t: 'ready', voice: 'fake', rate: 16000 })
setInterval(() => { const ts = Date.now(); const on = talk > 0; if (on) talk--; out({ t: 'pcm', ts, d: pcm(on ? 29000 : 0) }); if (on && !talk) out({ t: 'speech_end', ts: ts + 32 }) }, 32)
require('node:readline').createInterface({ input: process.stdin }).on('line', (l) => { const m = JSON.parse(l); if (m.cmd === 'quit') process.exit(0); if (m.cmd === 'inject') talk = 15; if (m.cmd === 'play') out({ t: 'tts_start', id: m.id, ts: Date.now(), lat: 0 }); if (m.cmd === 'play' || m.cmd === 'skip') out({ t: 'tts_done', id: m.id, ts: Date.now() }) })
`)
  for (const f of [claude, audio]) chmodSync(f, 0o755)
  const seen: string[] = []
  const logs: Record<string, unknown>[] = []
  const events: ConvEvent[] = []
  const says: string[] = []
  let next: { ok: boolean; fallback?: boolean; blocked?: boolean } | null = { ok: true }
  const port: HandsFreePort = {
    need: async () => null,
    peek: (at) => void seen.push(at),
    dropPeek: () => void seen.push('drop'),
    quick: (c, done) => {
      seen.push(`quick ${c.kind}`)
      if (next) setTimeout(done, 5, next)
      return { interrupt: () => void seen.push('quick stop') }
    },
    run: (_h, cb) => {
      seen.push('run')
      setTimeout(() => cb.done('적었어요.', true), 5)
      return { interrupt: () => {}, timing: { reads: 0, acts: 1, peek: 'used', peekChars: 10, waitMs: 0, firstTool: Date.now(), end: Date.now() } }
    }
  }
  const svc = new ConversationService({
    emit: (ev) => events.push(ev),
    paths: { helperDir: dir, vadModel: '' },
    claudeBin: claude,
    claudeEnv: () => ({ PATH: process.env.PATH ?? '' }),
    models: () => ({ front: 'f' }),
    handsFree: port,
    session: { resolve: () => null, send: () => () => {}, interrupt: () => {} },
    log: (m) => logs.push(m),
    tts: fakeTts(),
    makeRecognizer: () => ({ start: async () => {}, transcribe: async () => says[0] ?? '', stop: () => {} }),
    makeDetector: () => ({ feed: (f: Float32Array) => ({ voiced: f[0] > 0.5, db: 0 }) })
  })
  const timings = () => logs.filter((l) => l.t === 'hands_free_timing')
  const replies = () => events.filter((e) => e.type === 'reply').length
  const say = async (text: string) => {
    const n = replies()
    says[0] = text
    seen.length = 0
    svc.inject('u', '/dev/null')
    await until(() => replies() > n)
  }
  assert.deepEqual(await svc.start({ mic: false, mute: true, engine: { tailMs: 150, longTailMs: 150, specMs: 64, draftMs: 0, opener: false } }), { ok: true })
  try {
    await say('안녕')
    assert.deepEqual(seen, ['drop'], '꺼져 있으면 읽지 않는다')
    svc.setHandsFree(true)
    await wait(20)
    await say('안녕')
    assert.deepEqual(seen, ['start', 'end', 'drop'])
    await say('메모에 우유 사기라고 적어 줘')
    await until(() => timings().length === 1)
    assert.deepEqual(seen, ['start', 'end', 'run'])
    await say('스크롤 내려 줘')
    await until(() => timings().length === 2)
    assert.deepEqual(seen, ['start', 'end', 'drop', 'quick scroll'])
    next = { ok: false, fallback: true }
    await say('공유 눌러 줘')
    await until(() => timings().length === 4)
    assert.deepEqual(seen, ['start', 'end', 'drop', 'quick press', 'run'])
    next = { ok: false, blocked: true }
    await say('새 탭 열어 줘')
    await until(() => events.some((e) => e.type === 'result' && e.summary === V.APP_BLOCKED_SAY))
    next = null
    await say('뒤로 가 줘')
    await until(() => seen.includes('quick nav'))
    await say('멈춰')
    await until(() => seen.includes('quick stop'))
    assert.deepEqual(timings().map((t) => [t.how, t.instant, t.peek]), [['done', false, true], ['done', true, false], ['fallback', true, false], ['done', false, true], ['failed', true, false], ['stopped', true, false]])
    for (const t of timings()) for (const [k, v] of Object.entries(t)) if (!['t', 'how'].includes(k)) assert.ok(v === null || ['number', 'boolean'].includes(typeof v), `${k}: ${String(v)}`)
    assert.ok((timings()[1].end as number) >= (timings()[1].routed as number))
    const simple = logs.filter((l) => l.t === 'simple')
    assert.doesNotMatch(JSON.stringify(simple), /공유/, '누른 이름을 새로 남기지 않는다')
  } finally {
    svc.stop()
  }
})
