// 첫 실행 화면: 새 사용자에게만 한 번, 확인이 안 돼도 막히지 않는지, CLI에게만 묻는지, 파란 버튼의 대비
import './helpers/fake-home'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { canStart, GUIDE_VERSION, parseFirstRun, summarize } from '../../src/shared/first-run'
import { cancelLogin, checkTool, firstRunStep, isFreshInstall, loginStatus, loginTool } from '../../src/main/first-run'
import { BIN, DATA_DIR, STATE_FILE } from '../../src/main/paths'
import { loadState, saveState } from '../../src/main/state'
import { getRules, saveRules } from '../../src/main/rules'
import { uiKo as ko } from '../../src/shared/i18n/ui.ko'
import { uiEn as en } from '../../src/shared/i18n/ui.en'

const T = mkdtempSync(join(tmpdir(), 'maero-frs-'))
const cli = (name: string, body: string) => {
  const p = join(T, name)
  writeFileSync(p, `#!/bin/sh\n${body}\n`)
  chmodSync(p, 0o755)
  return p
}
/** 가짜 CLI를 화면 없이 띄운다. 앱에서는 pty.ts의 runLogin이다 */
const start = (t: 'claude' | 'codex' | 'gemini') => {
  const p = spawn(t === 'gemini' ? BIN.agy : BIN[t], t === 'claude' ? ['auth', 'login'] : ['login'], { stdio: 'ignore' })
  return { done: new Promise<void>((ok) => p.on('exit', () => ok())), cancel: () => void p.kill('SIGKILL') }
}
const src = (f: string) => readFileSync(join(process.cwd(), 'src', f), 'utf8')

test('새 설치에만 띄운다: 쓰던 흔적이 하나라도 있으면 아니다', () => {
  const d = join(T, 'data')
  assert.equal(isFreshInstall(d), true, '폴더가 없다')
  mkdirSync(join(d, 'chats'), { recursive: true })
  mkdirSync(join(d, 'logs'))
  assert.equal(isFreshInstall(d), true, '앱이 켜지며 만든 빈 폴더는 흔적이 아니다')
  for (const [name, dir] of [['state.json', false], ['projects.json', false], ['chats/a', true], ['profiles/claude', true]] as const) {
    const p = join(d, name)
    if (dir) mkdirSync(p, { recursive: true })
    else writeFileSync(p, '깨진 파일')
    assert.equal(isFreshInstall(d), false, name)
    rmSync(p, { recursive: true })
  }
})

test('단계는 저장되고, 끝나면 다시 나오지 않는다. 값이 없는 예전 설정에서는 나오지 않는다', () => {
  assert.equal(existsSync(STATE_FILE), false)
  mkdirSync(DATA_DIR, { recursive: true })
  writeFileSync(STATE_FILE, JSON.stringify({ settings: { language: 'ko' } }))
  assert.equal(firstRunStep(loadState().firstRun), null)
  saveState({ ...loadState(), firstRun: { step: 'check' } })
  assert.equal(firstRunStep(loadState().firstRun), 'check')
  saveState({ ...loadState(), firstRun: { step: 'guide', doneAt: '2026-01-01T00:00:00Z' }, guideSeen: 1 })
  assert.equal(firstRunStep(loadState().firstRun), null)
  assert.equal(loadState().guideSeen, 1)
  // 카드가 늘어 판이 올라가도, 예전 판을 본 사용자에게 저절로 다시 뜨지 않는다: 본 판은 저장만 하고 띄울지 정할 때 읽지 않는다
  assert.ok(GUIDE_VERSION > 1)
  const reads = ['main/index.ts', 'main/first-run.ts', 'preload/index.ts', 'renderer/src/App.tsx', 'renderer/src/components/firstRun/FirstRun.tsx'].flatMap((f) => src(f).match(/.*guideSeen.*/g) ?? [])
  assert.deepEqual(reads.map((l) => l.trim()), ['saveState({ ...st, guideSeen: GUIDE_VERSION })'])
  for (const bad of [null, 1, {}, { step: 'x' }]) assert.equal(parseFirstRun(bad), undefined)
})

test('로그인 확인: 종료 코드 0과 1만 믿고, 나머지와 멈춘 CLI는 "확인 못 함"이다', async () => {
  const st = (body: string, limit?: number) => loginStatus(cli('s', body), [], process.env, limit)
  assert.equal(await st('exit 0'), 'ok')
  assert.equal(await st('exit 1'), 'login')
  assert.equal(await st('exit 2'), 'unknown')
  assert.equal(await st('kill -9 $$'), 'unknown')
  const t0 = Date.now()
  assert.equal(await st('exec sleep 20', 200), 'unknown')
  assert.ok(Date.now() - t0 < 5000)
  assert.equal(await loginStatus(join(T, 'none'), [], process.env), 'unknown')
})

test('도구마다 정해진 상태 명령을 부르고, 없으면 설치 안 됨이다. 로그인은 끝나거나 취소하면 다시 확인한다', async () => {
  const log = join(T, 'args')
  const signed = join(T, 'signed')
  const body = `echo "$(basename "$0") $*" >> '${log}'\ncase "$*" in *status) test -e '${signed}' ;; *) test -e '${T}/hang' && exec sleep 20; touch '${signed}' ;; esac`
  const was = { ...process.env }
  try {
    process.env.MAERO_CLAUDE_BIN = cli('claude', body)
    process.env.MAERO_CODEX_BIN = cli('codex', body)
    process.env.MAERO_AGY_BIN = cli('agy', body)
    process.env.MAERO_GEMINI_BIN = join(T, 'none')
    for (const t of ['claude', 'codex', 'gemini'] as const) assert.equal(await checkTool(t), 'login')
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['claude auth status', 'codex login status', 'agy login --status'])
    writeFileSync(join(T, 'hang'), '')
    const going = loginTool('codex', start)
    setTimeout(() => cancelLogin('codex'), 300)
    assert.equal(await going, 'login', '취소')
    rmSync(join(T, 'hang'))
    writeFileSync(join(T, 'hang'), '')
    assert.equal(await loginTool('codex', start, 200), 'login', '시간 초과')
    rmSync(join(T, 'hang'))
    writeFileSync(log, '')
    assert.equal(await loginTool('claude', start), 'ok')
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['claude auth login', 'claude auth status'])
    process.env.MAERO_CODEX_BIN = join(T, 'none')
    assert.equal(await checkTool('codex'), 'none')
    // 옛 gemini CLI만 있으면 로그인을 물을 명령이 없다
    process.env.MAERO_AGY_BIN = join(T, 'none')
    assert.equal(await checkTool('gemini'), 'none')
    process.env.MAERO_GEMINI_BIN = cli('gemini', 'exit 0')
    assert.equal(await checkTool('gemini'), 'unknown')
  } finally {
    for (const k of ['CLAUDE', 'CODEX', 'AGY', 'GEMINI'].map((x) => `MAERO_${x}_BIN`)) was[k] === undefined ? delete process.env[k] : (process.env[k] = was[k])
  }
})

test('준비 확인은 자격 증명 파일과 키체인을 보지 않고, 입구는 앱 창에만 있다', () => {
  assert.doesNotMatch(src('main/first-run.ts'), /readFile|oauth_creds|auth\.json|\.credentials|find-generic|safeStorage|gemini-login/)
  const calls = [...src('main/index.ts').matchAll(/ipcMain\.handle\('first-run:[\w-]+', (\w+)/g)].map((m) => m[1])
  assert.equal(calls.length, 7)
  assert.ok(calls.every((c) => c === 'fromUser'))
  assert.doesNotMatch(src('main/remote/server.ts') + src('main/remote/service.ts'), /first-run/)
})

test('요약: 하나라도 되거나 확인만 못 했으면 [다음], 아니어도 [나중에 하기]로 넘어간다', () => {
  assert.equal(summarize(['ok', 'ok', 'ok']), 'ready')
  assert.equal(summarize(['ok', 'checking', 'none']), 'some')
  assert.equal(summarize(['checking', 'login', 'none']), 'checking')
  assert.equal(summarize(['unknown', 'login', 'none']), 'unknown')
  assert.equal(summarize(['waiting', 'none', 'none']), 'login')
  assert.equal(summarize(['none', 'none', 'none']), 'none')
  assert.deepEqual((['ready', 'some', 'unknown', 'checking', 'login', 'none'] as const).map(canStart), [true, true, true, false, false, false])
  const step = src('renderer/src/components/firstRun/FirstRun.tsx')
  assert.doesNotMatch(step, /disabled/)
})

test('절대 규칙 카드: 승인 카드 바로 뒤에 있고, 글에 적은 화면 이름과 적용 시점이 실제와 같다', () => {
  const ids = [...src('renderer/src/components/firstRun/Guide.tsx').matchAll(/\{ pic: '(\w+)'/g)].map((m) => m[1])
  assert.deepEqual(ids, ['chat', 'split', 'ask', 'rules', 'remote', 'browser', 'voice'])
  for (const d of [ko, en]) for (const k of ['settings', 'setTabRules', 'global', 'save'] as const) assert.ok(d.frRulesText.includes(d[k]), d[k])
  assert.match(src('main/app-menu.ts'), /label: settingsLabel, accelerator: 'CmdOrCtrl\+,'/)
  // 저장한 글은 다음에 읽을 때 들어가고, 대화는 열 때 한 번 읽는다
  assert.ok(saveRules('global', T, '답은 한국어로 한다.', getRules(T).globalVersion).ok)
  assert.match(getRules(T).combined, /답은 한국어로 한다\./)
  assert.match(src('main/chat.ts'), /const rules = setup\.injectRules \? getRules\(cwd\)\.combined : ''/)
})

const lum = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

test('흰 글자를 얹는 파란 면은 4.5:1 이상이고, 어두운 바탕 위의 파란 글자도 4.5:1 이상이다 (맥과 폰)', () => {
  const css = src('renderer/src/styles.css')
  const token = (n: string) => css.match(new RegExp(`--color-${n}: (#[0-9a-f]{6});`))![1]
  for (const n of ['accent-solid', 'accent-solid-hover']) assert.ok(contrast(token(n), token('accent-fg')) >= 4.5, n)
  for (const bg of ['app', 'panel', 'elevated', 'overlay']) {
    assert.ok(contrast(token('accent'), token(bg)) >= 4.5, `accent / ${bg}`)
    assert.ok(contrast(token('accent-solid'), token(bg)) >= 3, `버튼 면 / ${bg}`)
  }
  // 밝은 파랑 위에 흰 글자를 얹는 곳이 다시 생기지 않게 한다
  for (const f of ['ui/button.tsx', 'components/ChatPane.tsx', 'components/firstRun/GuidePic.tsx'])
    assert.doesNotMatch(src(`renderer/src/${f}`), /bg-accent(?![-\w])[^'"`]*text-accent-fg/, f)
  const phone = src('main/remote/mobile-ui.ts')
  const acc = [...phone.matchAll(/--acc:(#[0-9a-f]{6});--acc-ink:#fff;/g)].map((m) => m[1])
  assert.equal(acc.length, 2)
  for (const c of acc) assert.ok(contrast(c, '#ffffff') >= 4.5, c)
  const ca = src('main/remote/ca-page.ts').match(/background:(#[0-9a-f]{6});color:#fff/)![1]
  assert.ok(contrast(ca, '#ffffff') >= 4.5, ca)
})
