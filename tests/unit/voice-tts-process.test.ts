/** SupertonicTts ↔ 별도 프로세스. 가짜 합성 프로세스로 본다 */
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SupertonicTts, type SupertonicOptions } from '../../src/main/voice/conversation/supertonic'
import { nodeFork, synthEnv } from '../../src/main/voice/conversation/synth-host'
import { pidAlive, until, wait } from './helpers/wait'

const tmp = mkdtempSync(join(tmpdir(), 'st-test-'))
after(() => rmSync(tmp, { recursive: true, force: true }))
const FAKE = join(tmp, 'fake.js')
writeFileSync(
  FAKE,
  `const fs = require('node:fs')
const mode = process.argv[process.argv.indexOf('--model') + 1]
const jobs = []; let gen = 0, busy = false
async function pump() {
  if (busy) return; busy = true
  for (let j; (j = jobs.shift()); ) {
    await new Promise((r) => setTimeout(r, Number(j.text) || 5))
    if (j.gen !== gen && mode !== 'late') continue
    if (j.text === 'boom') { process.send({ t: 'error', id: j.id, message: 'boom' }); continue }
    if (j.text === 'die') process.exit(7)
    if (j.text === 'hang') for (;;) {}
    fs.writeFileSync(j.out, 'RIFF'); process.send({ t: 'synth', id: j.id, path: j.out, ms: 1, samples: 1 })
  }
  busy = false
}
process.on('message', (m) => {
  if (m.cmd === 'synth') { jobs.push({ gen, ...m }); pump() }
  if (m.cmd === 'cancel') { gen++; if (mode !== 'late') jobs.length = 0 }
  if (m.cmd === 'quit') process.exit(0)
})
process.on('disconnect', () => process.exit(0))
if (mode === 'fatal') { process.send({ t: 'fatal', message: '모델 없음' }); setTimeout(() => process.exit(2), 20) }
else if (mode !== 'slow') process.send({ t: 'ready', voice: 'fake', rate: 44100 })
`
)
const fake = (model = 'ok', o: Partial<SupertonicOptions> = {}): SupertonicTts => new SupertonicTts({ entry: FAKE, model, fork: nodeFork, ...o })

test('준비하고 받은 순서대로 합성한다', async () => {
  const st = fake()
  assert.equal((await st.start()).voice, 'fake')
  const order: string[] = []
  const r = await Promise.all(['60', '1', '20'].map((t) => st.synth(t).then((x) => (order.push(t), x))))
  assert.deepEqual(order, ['60', '1', '20'])
  assert.ok(r.every((x) => existsSync(x.path)))
  st.stop()
})

test('시작 실패·준비 시간 초과·없는 파일: 이유와 함께 거절하고 프로세스를 남기지 않는다', async () => {
  await assert.rejects(fake('fatal').start(), /시작 실패: 모델 없음/)
  const slow = fake('slow', { startTimeoutMs: 200 })
  const p = slow.start()
  const pid = slow.pid!
  await assert.rejects(p, /준비되지 않았습니다/)
  await until(() => !pidAlive(pid))
  await assert.rejects(fake('ok', { entry: join(tmp, 'none.js') }).start(), /끝났습니다/)
  await assert.rejects(fake().synth('x'), /프로세스가 없습니다/)
})

test('취소: 기다리던 조각은 바로 거절되고, 늦게 나온 파일은 지우며, 다음 조각은 읽는다', async () => {
  const st = fake('late')
  await st.start()
  const a = st.synth('80')
  const b = st.synth('1')
  await wait(20)
  st.cancel()
  await assert.rejects(a, /취소됨/)
  await assert.rejects(b, /취소됨/)
  const c = await st.synth('1')
  assert.ok(existsSync(c.path))
  assert.ok(!existsSync(c.path.replace(/3\.wav$/, '1.wav')) && !existsSync(c.path.replace(/3\.wav$/, '2.wav')))
  st.stop()
})

test('조각 오류는 그 조각만 거절한다', async () => {
  const st = fake()
  await st.start()
  await assert.rejects(st.synth('boom'), /합성 오류: boom/)
  assert.ok((await st.synth('1')).path)
  st.stop()
})

test('프로세스가 죽으면 기다리던 조각을 거절하고 exit를 한 번 낸다. 직접 멈춘 때는 내지 않는다', async () => {
  const st = fake()
  const exits: string[] = []
  st.on('exit', (w) => exits.push(w))
  await st.start()
  const a = st.synth('die')
  const b = st.synth('1')
  await assert.rejects(a, /코드 7/)
  await assert.rejects(b, /코드 7/)
  await until(() => exits.length > 0)
  assert.equal(exits.length, 1)
  assert.equal(st.alive, false)

  const st2 = fake()
  st2.on('exit', () => assert.fail('exit를 내면 안 된다'))
  await st2.start()
  const pid = st2.pid!
  const c = st2.synth('500')
  st2.stop()
  await assert.rejects(c, /멈춤/)
  await until(() => !pidAlive(pid))
  await wait(50)
})

test('먹통이 된 프로세스도 stop으로 끝난다', async () => {
  const st = fake()
  await st.start()
  const pid = st.pid!
  st.synth('hang').catch(() => {})
  await wait(50)
  st.stop()
  await until(() => !pidAlive(pid), 3000)
})

test('합성 프로세스에는 정한 환경 변수만 넘긴다', () => {
  assert.deepEqual(synthEnv({ HOME: '/h', PATH: '/bin', ANTHROPIC_API_KEY: 'x', GITHUB_TOKEN: 'y' }), { HOME: '/h', PATH: '/bin' })
})
