// 받아쓰기 엔진: 짧은 대답을 지우지 않기, 용어 교정, 모델 받기·지우기, 도우미 프로세스, 엔진 바꾸기와 실패 처리.
// 마이크와 네트워크는 쓰지 않는다. 도우미는 가짜 스크립트이고, 말소리는 say가 파일로 만든다.
import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { DICTATION_ENGINES, isDictationEngine, type DictationEngine, type DictationEngineView } from '../../src/shared/dictation'
import type { VoiceEvent } from '../../src/shared/types'
import { DictationService, FAILED_DIR, parseHelperLine } from '../../src/main/voice/index'
import { DictationModels, KOASR_FILES, TINYASR_FILES } from '../../src/main/voice/dictation-models'
import { HelperEngine, joinPieces, type Recognizer } from '../../src/main/voice/helper-engine'
import { fetchFiles, filesReady, type ModelFile } from '../../src/main/voice/model-files'
import { speechMs } from '../../src/main/voice/speech-check'
import { cleanText, hallucination, KeptError, longEnough, loadPrompt, WHISPER_FILES, WhisperError } from '../../src/main/voice/whisper'
import { fixTerms, parseWords } from '../../src/main/voice/words'

const W = mkdtempSync(join(tmpdir(), 'dictation-'))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, ms = 5000) {
  for (const end = Date.now() + ms; !f(); await sleep(10)) if (Date.now() > end) throw new Error('기다리던 일이 없음')
}
const script = (name: string, body: string) => {
  const f = join(W, name)
  writeFileSync(f, `#!${process.execPath}\n${body}`)
  chmodSync(f, 0o755)
  return f
}
/** 16kHz 모노 16비트 WAV */
function wav(name: string, pcm: number[]): string {
  const b = Buffer.alloc(44 + pcm.length * 2)
  b.write('RIFF', 0), b.writeUInt32LE(36 + pcm.length * 2, 4), b.write('WAVEfmt ', 8), b.writeUInt32LE(16, 16), b.writeUInt16LE(1, 20), b.writeUInt16LE(1, 22)
  b.writeUInt32LE(16000, 24), b.writeUInt32LE(32000, 28), b.writeUInt16LE(2, 32), b.writeUInt16LE(16, 34), b.write('data', 36), b.writeUInt32LE(pcm.length * 2, 40)
  pcm.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2))
  const f = join(W, name)
  writeFileSync(f, b)
  return f
}
let seed = 1
const rand = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1
const noise = (sec: number, amp: number) => Array.from({ length: sec * 16000 }, () => rand() * amp)

// ── 짧은 대답 ──

const VAD = join(process.cwd(), 'native/voice/silero_vad.onnx')
const sherpa = () => createRequire(join(process.cwd(), 'package.json'))('sherpa-onnx-node')
/** macOS의 기본 한국어 목소리: 한국어 이름으로 자기를 소개한다 (여러 언어를 함께 하는 목소리는 영어 이름이다) */
const voice = process.platform === 'darwin' ? (/^(\S+).*\bko_KR\b.*이름은 [가-힣]+입니다/m.exec((spawnSync('/usr/bin/say', ['-v', '?'], { encoding: 'utf8' }).stdout ?? '').normalize('NFC'))?.[1] ?? '') : ''
const needVoice = { skip: !voice && '한국어 목소리 없음' }
function say(name: string, text: string): string {
  const f = join(W, name)
  execFileSync('/usr/bin/say', ['-v', voice, '-o', f, '--file-format=WAVE', '--data-format=LEI16@16000', text])
  return f
}

test('정말 "네", "감사합니다"라고만 말했으면 남기고, 무음과 잡음에서 지어낸 것은 거른다', needVoice, () => {
  const asApp = (f: string) => (t: string) => cleanText(t, '', (x) => longEnough(speechMs(f, VAD, sherpa) ?? 0, x))
  for (const [i, t] of ['네.', '예.', '오케이.', '감사합니다.', '고맙습니다.', '좋아요.', '구독.', '네, 네.'].entries()) assert.equal(asApp(say(`r${i}.wav`, t))(t), t)
  const silent: [string, number[]][] = [
    ['zero', new Array(32000).fill(0)],
    ['white', noise(2, 0.05)],
    ['hum', Array.from({ length: 32000 }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 60 * i) / 16000))],
    ['click', noise(2, 0.001).map((v, i) => (i % 8000 < 80 ? v + rand() * 0.6 : v))]
  ]
  for (const [n, pcm] of silent) for (const t of ['네.', '감사합니다.', '오케이, 오케이.', '시청해주셔서 감사합니다.']) assert.equal(asApp(wav(`${n}.wav`, pcm))(t), '', `${n}: ${t}`)
})

test('말소리를 재지 못하면 예전처럼 거르고, 방송 자막은 말소리가 있어도 거른다', () => {
  assert.equal(cleanText('네.', ''), '')
  for (const t of ['시청해주셔서 감사합니다.', 'MBC 뉴스 김철수입니다.', '구독과 좋아요 부탁', '자막 제공 및 자막']) if (hallucination(t)) assert.equal(cleanText(t, '', () => true), '', t)
  assert.equal(hallucination('시청해주셔서 감사합니다'), 'broadcast')
  assert.equal(hallucination('네, 감사합니다'), 'reply')
  for (const t of ['네, 그렇게 해 주세요.', '감사합니다만 괜찮아요', '예시를 보여 줘']) {
    assert.equal(hallucination(t), null, t)
    assert.equal(cleanText(t, ''), t)
  }
  assert.equal(longEnough(95, ''), false)
  assert.equal(longEnough(192, '네.'), true)
  assert.equal(longEnough(192, '시청 감사합니다'), false)
})

const built = join(process.cwd(), 'native/dictation/build/Dictation.app/Contents/MacOS/dictation')
test('도우미: "네" 한마디도 조각으로 내보내고 말소리 길이를 함께 알린다', { skip: (!voice && '한국어 목소리 없음') || (!existsSync(built) && '도우미를 빌드하지 않음') }, async () => {
  const f = say('yes.wav', '네.')
  const out = mkdtempSync(join(W, 'seg-'))
  // 표준 입력이 닫히면 도우미가 바로 끝나므로 열어 둔다
  const r = spawnSync('/bin/sh', ['-c', 'sleep 4 | "$0" --no-disclaim --engine vad --file "$1" --out-dir "$2"', built, f, out], { encoding: 'utf8', timeout: 20_000 })
  const segs = r.stdout.split('\n').map((l) => l && parseHelperLine(l)).filter((e) => e && e.type === 'segment') as { ms: number; voicedMs?: number }[]
  assert.equal(segs.length, 1, r.stdout + r.stderr)
  assert.ok(segs[0].voicedMs! >= 120 && segs[0].voicedMs! < 1000, String(segs[0].voicedMs))
})

// ── 용어 ──

test('용어 교정: 따로 떨어진 말과 조사가 붙은 말만 바꾸고, 다른 낱말의 일부는 그대로 둔다', () => {
  for (const [a, b] of [
    ['피알 올려 줘', 'PR 올려 줘'],
    ['피알을 만들고 제이슨으로 저장해', 'PR을 만들고 JSON으로 저장해'],
    ['클로드 코드에서 타입 스크립트를 써', 'Claude Code에서 TypeScript를 써'],
    ['클로드코드', 'Claude Code'],
    ['챗지피티랑 지피티', 'ChatGPT랑 GPT'],
    ['유알엘이에요.', 'URL이에요.'],
    ['리눅스에서도 돼', 'Linux에서도 돼']
  ]) assert.equal(fixTerms(a), b)
  for (const t of ['피알못', '제이슨스', '스피알', '깃을 세운다', '노드와 크롬', '커밋하고 브랜치를 따', '도커피', 'PR과 JSON']) assert.equal(fixTerms(t), t)
})

test('용어 파일: 예전 파일은 그대로 읽히고, "표기 = 소리" 줄만 교정에 쓴다', () => {
  const old = '# 설명\nClaude\na = b\nC++\nkey=값\n  마에로  \n'
  assert.deepEqual(parseWords(old), { terms: ['Claude', 'a = b', 'C++', 'key=값', '마에로'], aliases: [] })
  const w = parseWords('Supabase = 수파베이스, 슈파베이스\nX = 엑\nPR = 피알')
  assert.deepEqual(w.terms, ['Supabase', 'X', 'PR'])
  assert.deepEqual(w.aliases, [['수파베이스', 'Supabase'], ['슈파베이스', 'Supabase'], ['피알', 'PR']])
  assert.equal(fixTerms('수파베이스에 피알', w.aliases), 'Supabase에 PR')
  assert.equal(fixTerms('피알', [['피알', '홍보(PR)']]), '홍보(PR)', '사용자가 적은 것이 먼저')
  assert.equal(fixTerms('씨플플로', [['씨플플', 'C++$&']]), 'C++$&로')
  // 사용자의 파일은 고치지 않는다
  writeFileSync(join(TMP_HOME, 'dictation-words.txt'), old)
  const made = readdirSync(TMP_HOME).length
  loadPrompt()
  assert.ok(readdirSync(TMP_HOME).length >= made)
  assert.equal(readFileSync(join(TMP_HOME, 'dictation-words.txt'), 'utf8'), old)
})

// ── 모델 파일 ──

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const body = Buffer.from('모델'.repeat(5000))
const zip = gzipSync(body)
let hits: string[] = []
const srv = createServer((q, r) => {
  hits.push(q.url!)
  if (q.url === '/404') return void r.writeHead(404).end()
  if (q.url === '/slow') return void (r.writeHead(200), r.write(body.subarray(0, 100)))
  r.writeHead(200).end(q.url === '/gz' ? zip : body)
})
const site = new Promise<string>((ok) => srv.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(srv.address() as { port: number }).port}`)))
test.after(() => {
  srv.closeAllConnections()
  srv.close()
  for (const d of [W, TMP_HOME]) rmSync(d, { recursive: true, force: true })
})
const file = async (path: string, name: string, more: Partial<ModelFile> = {}): Promise<ModelFile> => ({ url: (await site) + path, path: join(W, 'm', name), bytes: body.length, sha256: sha(body), ...more })

test('고정한 주소와 해시: 커밋이 들어 있고 공식 저장소다', () => {
  for (const f of [...KOASR_FILES, ...TINYASR_FILES, ...WHISPER_FILES]) {
    assert.match(f.url, /^https:\/\/huggingface\.co\/(minpeter\/koasr-nano-450m-gguf|TelegramMessenger\/TinyASR|ggerganov\/whisper\.cpp)\/resolve\/[0-9a-f]{40}\//)
    for (const x of [f, ...(f.unpacked ? [f.unpacked] : [])]) assert.ok(/^[0-9a-f]{64}$/.test(x.sha256) && x.bytes > 1e6)
  }
})

test('모델 받기: 크기와 SHA-256이 맞아야 제 이름이 붙고, gzip은 풀어서 한 번 더 본다', async () => {
  const gz = await file('/gz', 'a.bin', { bytes: zip.length, sha256: sha(zip), unpacked: { bytes: body.length, sha256: sha(body) } })
  const plain = await file('/ok', 'b.bin')
  const seen: number[] = []
  await fetchFiles([gz, plain], (n) => seen.push(n))
  assert.ok(filesReady([gz, plain]))
  assert.deepEqual(readFileSync(gz.path), body)
  assert.equal(seen.at(-1), zip.length + body.length)
  hits = []
  await fetchFiles([gz, plain], () => {})
  assert.deepEqual(hits, [], '있는 것은 다시 받지 않는다')
  for (const [f, why] of [
    [await file('/ok', 'bad1', { sha256: sha(zip) }), /SHA-256/],
    [await file('/ok', 'bad2', { bytes: 10 }), /./],
    [await file('/gz', 'bad3', { bytes: zip.length, sha256: sha(zip), unpacked: { bytes: body.length, sha256: sha(zip) } }), /SHA-256/],
    [await file('/404', 'bad4'), /HTTP 404/]
  ] as [ModelFile, RegExp][]) await assert.rejects(fetchFiles([f], () => {}), why)
  assert.deepEqual(readdirSync(join(W, 'm')).sort(), ['a.bin', 'b.bin'], '받다 만 파일이 남지 않는다')
})

test('모델 상태: 받기, 함께 기다리기, 취소, 실패한 까닭, 지우기', async () => {
  const seen: DictationEngineView[][] = []
  const slow = await file('/slow', 'slow'), ok = await file('/ok', 'ok'), bad = await file('/404', 'no')
  const m = new DictationModels({ onChange: (v) => seen.push(v), files: { whisper: [bad], koasr: [slow], tinyasr: [ok] }, hasProgram: (e) => e !== 'whisper' })
  const at = (e: DictationEngine) => m.views().find((v) => v.engine === e)!
  assert.deepEqual(m.views().map((v) => v.engine), [...DICTATION_ENGINES])
  assert.deepEqual(DICTATION_ENGINES.map((e) => at(e).state), ['missing', 'absent', 'absent', 'ready'])
  hits = []
  await Promise.all([m.ensure('tinyasr'), m.ensure('tinyasr')])
  assert.deepEqual(hits, ['/ok'], '한 번만 받는다')
  assert.equal(at('tinyasr').state, 'ready')
  const going = m.ensure('koasr')
  await until(() => at('koasr').state === 'downloading')
  m.cancel('koasr')
  await assert.rejects(going, /취소/)
  assert.deepEqual([at('koasr').state, at('koasr').error], ['absent', undefined])
  await assert.rejects(m.ensure('whisper'), /404/)
  assert.match(at('whisper').error!, /404/)
  await m.remove('tinyasr', () => { throw new Error('받아쓰는 중에는 모델을 지울 수 없습니다') })
  assert.deepEqual([at('tinyasr').state, at('tinyasr').error], ['ready', '받아쓰는 중에는 모델을 지울 수 없습니다'])
  await m.remove('tinyasr', () => {})
  assert.deepEqual([at('tinyasr').state, at('tinyasr').error, existsSync(ok.path)], ['absent', undefined, false])
  assert.ok(seen.length > 4)
})

// ── 도우미 프로세스 ──

const fakeEngine = script('engine', `
  const say = (o) => console.log(JSON.stringify(o))
  if (process.argv[2] === 'never') setInterval(() => {}, 1000)
  else if (process.argv[2] === 'dead') { say({ t: 'error', message: 'model' }); process.exitCode = 1 }
  else {
    say({ t: 'ready', ms: 1 })
    require('readline').createInterface({ input: process.stdin }).on('line', (p) => {
      if (p === 'crash') process.abort()
      if (p === 'hang') return
      if (p === 'bad') return say({ t: 'error', message: 'read' })
      if (p === 'pid') return say({ t: 'result', text: String(process.pid) })
      if (p === 'pieces') return say({ t: 'result', pieces: [[{ text: '네' }, { text: ',', join: true }], [{ text: '좋아요' }]] })
      say({ t: 'result', text: ' ' + p + '  끝 ' })
    }).on('close', () => process.exit(0))
  }`)
const engine = (arg = 'run', limits = { startMs: 5000, runMs: 300, idleMs: 60 }) => new HelperEngine('시험', () => ({ bin: fakeEngine, args: [arg] }), limits)
const alive = (pid: number) => { try { return process.kill(pid, 0) } catch { return false } }

test('도우미가 죽거나 멈추거나 파일을 못 읽어도 앱은 살고, 다음 조각은 새로 띄워 받는다', async () => {
  const e = engine()
  assert.equal(await e.transcribe('가'), '가 끝')
  assert.equal(await e.transcribe('pieces'), '네, 좋아요')
  await assert.rejects(e.transcribe('bad'), /도우미 오류: read/)
  const pid = await e.transcribe('pid')
  await assert.rejects(e.transcribe('crash'), /도우미가 끝났습니다/)
  assert.notEqual(await e.transcribe('pid'), pid)
  await assert.rejects(e.transcribe('hang'), (x: WhisperError) => x.kind === 'timeout')
  assert.equal(await e.transcribe('나'), '나 끝')
  e.dispose()
  await assert.rejects(engine('dead').prepare(), /model/)
  await assert.rejects(engine('never', { startMs: 200, runMs: 200, idleMs: 60 }).prepare(), (x: WhisperError) => x.kind === 'server-not-ready')
  await assert.rejects(new HelperEngine('없음', () => ({ bin: join(W, 'none'), args: [] })).prepare(), /ENOENT/)
  assert.equal(joinPieces('x'), '')
})

test('쓰지 않으면 정한 시간 뒤 내리고, 그사이 쓰면 내리지 않는다', async () => {
  const e = engine()
  const pid = Number((await e.transcribe('pid')).split(' ')[0])
  e.idleLater()
  assert.equal(Number(await e.transcribe('pid')), pid)
  await sleep(120)
  assert.ok(alive(pid), '다시 썼으므로 그대로')
  e.idleLater()
  await until(() => !alive(pid))
})

// ── 받아쓰기 전체 ──

/** 가짜 마이크 도우미: FAKE_SEGS의 조각을 내고, stop을 받으면 끝난다 */
process.env.MAERO_DICTATION_BIN = script('mic', `
  const fs = require('fs'), a = process.argv, dir = a[a.indexOf('--out-dir') + 1]
  const say = (o) => console.log(JSON.stringify(o))
  if (a.includes('--locale')) { say({ type: 'ready', engine: 'analyzer' }); say({ type: 'final', text: '애플' }) }
  else {
    say({ type: 'ready', engine: 'vad' })
    for (const s of JSON.parse(process.env.FAKE_SEGS)) { const path = dir + '/' + s.name + '.wav'; fs.writeFileSync(path, s.name); say({ type: 'segment', path, ms: 900, at: Date.now(), voicedMs: s.voicedMs ?? 900 }) }
  }
  const lag = +process.env.FAKE_LAG || 0
  process.stdin.on('data', () => (say({ type: 'stopped' }), setTimeout(() => process.exit(0), lag))).on('end', () => lag || process.exit(0))`)
const mac = { skip: process.platform !== 'darwin' && '맥이 아님' }

interface Fake extends Recognizer { used: string[]; down: number }
function fake(answer: (name: string, n: number) => string): Fake {
  let n = 0
  return {
    used: [], down: 0,
    prepare: async () => {},
    async transcribe(w) { const name = readFileSync(w, 'utf8'); this.used.push(name); return answer(name, n++) },
    idleLater() {},
    dispose() { this.down++ }
  }
}
const fail = (m: string) => () => { throw new WhisperError('server-exited', m) }
function service(over: Partial<Record<DictationEngine, Fake>> = {}, o: { ready?: DictationEngine[]; speech?: number } = {}) {
  const events: VoiceEvent[] = []
  const set = { engine: 'whisper' as DictationEngine }
  const engines = { whisper: fake((n) => `W:${n}`), koasr: fake((n) => `K:${n}`), tinyasr: fake((n) => `T:${n}`), apple: fake((n) => `A:${n}`), ...over }
  const ready = o.ready ?? ['whisper', 'koasr', 'tinyasr']
  const absent = (e: DictationEngine): ModelFile[] => (ready.includes(e) ? [] : [{ url: 'http://127.0.0.1:1/', path: join(W, 'none', e), bytes: 1, sha256: '' }])
  const models = new DictationModels({ onChange: () => {}, files: { whisper: absent('whisper'), koasr: absent('koasr'), tinyasr: absent('tinyasr') }, hasProgram: (e) => e !== 'apple' })
  const s = new DictationService((ev) => events.push(ev), () => set.engine, models, { engines, speechMs: () => o.speech ?? 0 })
  /** 켜서 조각을 모두 받고 끈다 */
  const talk = async (...segs: { name: string; voicedMs?: number }[]) => {
    process.env.FAKE_SEGS = JSON.stringify(segs)
    events.length = 0
    assert.deepEqual(s.start(), { ok: true })
    await until(() => events.some((e) => e.type === 'ready' || e.type === 'error'))
    await sleep(80)
    s.stop()
    await until(() => events.some((e) => e.type === 'stopped'))
    return events.flatMap((e) => (e.type === 'final' ? e.text : []))
  }
  return { s, set, engines, events, talk }
}
const errors = (ev: VoiceEvent[]) => ev.flatMap((e) => (e.type === 'error' ? e.message : []))

test('설정을 바꾸면 앱을 다시 켜지 않아도 다음 받아쓰기부터 그 엔진을 쓰고, 안 쓰는 엔진은 내린다', mac, async () => {
  const t = service()
  for (const [e, want] of [['whisper', 'W:가'], ['koasr', 'K:가'], ['tinyasr', 'T:가'], ['apple', '애플'], ['whisper', 'W:가']] as const) {
    t.set.engine = e
    assert.deepEqual(await t.talk({ name: '가' }), [want], e)
    const r = t.events.find((x) => x.type === 'ready')
    assert.equal(r?.type === 'ready' && r.engine, e === 'apple' ? 'analyzer' : e)
    for (const o of DICTATION_ENGINES) if (o !== e) assert.ok(t.engines[o].down > 0 || e === 'whisper', `${e}를 쓸 때 ${o}`)
  }
})

test('멈췄다고 알린 뒤 바로 다시 켜면, 앞 도우미가 아직 끝나지 않았어도 새로 받아쓴다', mac, async () => {
  process.env.FAKE_LAG = '1500'
  try {
    const t = service()
    for (const name of ['하나', '둘', '셋']) {
      assert.equal(t.s.active, false)
      assert.deepEqual(await t.talk({ name }), [`W:${name}`])
    }
    assert.deepEqual(errors(t.events), [])
  } finally {
    delete process.env.FAKE_LAG
  }
})

test('조각은 말한 순서대로 들어가고, 새 두 엔진만 용어를 고친다', mac, async () => {
  const text = fake((n) => `피알 ${n}`)
  const t = service({ koasr: text, whisper: text })
  t.set.engine = 'koasr'
  assert.deepEqual(await t.talk({ name: '1' }, { name: '2' }, { name: '3' }), ['PR 1', 'PR 2', 'PR 3'])
  t.set.engine = 'whisper'
  assert.deepEqual(await t.talk({ name: '1' }), ['피알 1'])
})

test('아주 짧은 조각은 말소리일 때만 엔진에 보낸다', mac, async () => {
  const segs = [{ name: '네', voicedMs: 270 }, { name: '긴말', voicedMs: 900 }]
  assert.deepEqual(await service({}, { speech: 192 }).talk(...segs), ['W:네', 'W:긴말'])
  assert.deepEqual(await service({}, { speech: 0 }).talk(...segs), ['W:긴말'])
})

test('엔진이 한 번 실패하면 다시 띄워 받고, 계속 실패하면 준비된 다른 엔진으로 받고 까닭을 한 번 알린다', mac, async () => {
  const once = fake((n, i) => (i === 0 ? fail('죽음')() : `T:${n}`))
  const a = service({ tinyasr: once })
  a.set.engine = 'tinyasr'
  assert.deepEqual(await a.talk({ name: '가' }), ['T:가'])
  assert.deepEqual(errors(a.events), [])
  const b = service({ tinyasr: fake(fail('죽음')) }, { ready: ['whisper', 'tinyasr'] })
  b.set.engine = 'tinyasr'
  assert.deepEqual(await b.talk({ name: '가' }, { name: '나' }), ['W:가', 'W:나'], '받지 않은 KoASR은 건너뛴다')
  assert.deepEqual(errors(b.events), ['TinyASR 대신 Whisper로 받아썼습니다: 죽음'])
})

test('모두 실패하면 녹음을 남기고 그 자리를 알린다. 20개까지만 둔다', mac, async () => {
  mkdirSync(FAILED_DIR, { recursive: true })
  for (let i = 0; i < 25; i++) writeFileSync(join(FAILED_DIR, `2000-01-01T00-00-${10 + i}.wav`), 'x')
  const dead = { whisper: fake(fail('w')), koasr: fake(fail('k')), tinyasr: fake(fail('t')), apple: fake(fail('a')) }
  const t = service(dead)
  t.set.engine = 'koasr'
  assert.deepEqual(await t.talk({ name: '중요한말' }), [])
  const m = /^인식하지 못해 녹음을 (.+\.wav)에 남겼습니다: k$/.exec(errors(t.events)[0])
  assert.ok(m, errors(t.events)[0])
  assert.equal(readFileSync(m[1], 'utf8'), '중요한말')
  assert.equal(readdirSync(FAILED_DIR).length, 20)
  // 폰에서 온 녹음도 남긴다
  const phone = join(W, 'phone.wav')
  writeFileSync(phone, '폰에서 한 말')
  await assert.rejects(t.s.transcribeFile(phone), (e) => e instanceof KeptError)
  assert.ok(readdirSync(FAILED_DIR).some((f) => readFileSync(join(FAILED_DIR, f), 'utf8') === '폰에서 한 말'))
})

test('폰에서 온 녹음도 설정에서 고른 엔진으로 바꾸고, 모델이 없으면 그 이름을 알린다', mac, async () => {
  const phone = join(W, 'p.wav')
  writeFileSync(phone, '폰')
  const t = service({}, { ready: ['koasr', 'tinyasr'] })
  for (const [e, want] of [['koasr', 'K:폰'], ['tinyasr', 'T:폰']] as const) {
    t.set.engine = e
    assert.equal(t.s.missingModel(), null)
    assert.equal(await t.s.transcribeFile(phone), want)
  }
  const u = service({}, { ready: [] })
  u.set.engine = 'koasr'
  assert.equal(u.s.missingModel(), 'KoASR-Nano')
})

test('쓰는 중인 엔진의 모델은 지우지 않는다', mac, async () => {
  const t = service()
  t.set.engine = 'koasr'
  process.env.FAKE_SEGS = '[]'
  t.s.start()
  await until(() => t.events.some((e) => e.type === 'ready'))
  assert.throws(() => t.s.release('koasr'), /받아쓰는 중/)
  t.s.release('tinyasr')
  t.s.stop()
  await until(() => t.events.some((e) => e.type === 'stopped'))
  t.s.release('koasr')
})

test('모델 내려받기가 실패하면 까닭을 알리고 받아쓰기를 끝낸다', mac, async () => {
  const t = service({}, { ready: [] })
  t.set.engine = 'tinyasr'
  t.s.start()
  await until(() => t.events.some((e) => e.type === 'stopped'))
  assert.match(errors(t.events)[0], /^TinyASR 엔진을 준비하지 못했습니다: 모델을 받지 못했습니다\. 인터넷 연결을 확인하세요$/)
})

test('엔진 값은 정해 둔 넷만 받는다', () => {
  for (const v of ['', 'Whisper', '__proto__', null, 1]) assert.equal(isDictationEngine(v), false)
  assert.ok(DICTATION_ENGINES.every(isDictationEngine))
})
