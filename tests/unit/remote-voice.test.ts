import './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall } from '../../src/main/remote/service'
import { MAX_AUDIO_BYTES, VoiceError, VoiceTranscriber, audioExt } from '../../src/main/remote/voice'
import type { VoiceDeps } from '../../src/main/remote/voice'
import { WhisperError } from '../../src/main/voice/whisper'
import { wire } from '../../src/shared/i18n/wire'
import { VOICE_JS } from '../../src/main/remote/voice-client'
import type { RemoteBackend } from '../../src/main/remote/service'
import { freePort, openServer } from './helpers/port'

const TOKEN = 'cd'.repeat(32)
const noBackend = { chatList: () => [] } as unknown as RemoteBackend
const bearer = { Authorization: `Bearer ${TOKEN}` }

/** 길이(초)만큼의 16kHz mono WAV 흉내 */
const fakeWav = (sec: number) => Buffer.alloc(44 + sec * 32000)

function mkTmp() {
  return mkdtempSync(join(tmpdir(), 'maero-voice-test-'))
}

function deps(root: string, over: Partial<VoiceDeps> = {}, sec = 3): VoiceDeps & { calls: string[]; logs: Record<string, unknown>[] } {
  const calls: string[] = []
  const logs: Record<string, unknown>[] = []
  return {
    calls,
    logs,
    tmpRoot: root,
    convert: async (_src, dst) => void writeFileSync(dst, fakeWav(sec)),
    transcribe: async (wav) => {
      calls.push(wav)
      return '안녕하세요'
    },
    log: (r) => void logs.push(r),
    ...over
  }
}

async function withServer(voice: RemoteServer['o']['voice'] | undefined, fn: (port: number) => Promise<void>) {
  const port = freePort()
  const srv = new RemoteServer({ port, token: () => TOKEN, call: makeCall(noBackend), voice, listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true })
  await openServer(srv)
  try {
    await fn(port)
  } finally {
    await srv.stop()
  }
}

function post(port: number, headers: Record<string, string>, body: Buffer, declaredLength?: number): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: '/api/voice', method: 'POST', headers: { 'Content-Length': String(declaredLength ?? body.length), ...headers } }, (res) => {
      let b = ''
      res.on('data', (c) => (b += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: b }))
    })
    r.on('error', (e) => (declaredLength !== undefined ? resolve({ status: 0, body: String(e) }) : reject(e)))
    r.end(body)
  })
}
function rawStatus(port: number, length: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const sock = net.connect(port, '127.0.0.1', () => sock.write(`POST /api/voice HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAuthorization: Bearer ${TOKEN}\r\nContent-Type: audio/mp4\r\nContent-Length: ${length}\r\n\r\n`))
    sock.once('data', (d) => {
      sock.destroy()
      resolve(d.toString().split('\r\n')[0])
    })
    sock.on('error', reject)
  })
}
const mp4 = { 'Content-Type': 'audio/mp4' }

test('/api/voice: 토큰 없이는 401 (변환기는 호출되지 않는다)', async () => {
  const root = mkTmp()
  const d = deps(root)
  const t = new VoiceTranscriber(d)
  await withServer((a, c) => t.transcribe(a, c), async (port) => {
    assert.equal((await post(port, mp4, Buffer.alloc(2000))).status, 401)
    assert.equal((await post(port, { ...mp4, Authorization: 'Bearer ' + 'ee'.repeat(32) }, Buffer.alloc(2000))).status, 401)
    assert.equal(d.calls.length, 0)
  })
  rmSync(root, { recursive: true })
})

test('/api/voice: 서버가 음성을 켜지 않았으면 404', async () => {
  await withServer(undefined, async (port) => {
    assert.equal((await post(port, { ...bearer, ...mp4 }, Buffer.alloc(2000))).status, 404)
  })
})

test('/api/voice: 정상 변환은 글자를 돌려주고 임시 파일은 남지 않는다', async () => {
  const root = mkTmp()
  const d = deps(root)
  const t = new VoiceTranscriber(d)
  await withServer((a, c) => t.transcribe(a, c), async (port) => {
    const r = await post(port, { ...bearer, ...mp4 }, Buffer.alloc(5000, 1))
    assert.equal(r.status, 200)
    const j = JSON.parse(r.body)
    assert.equal(j.text, '안녕하세요')
    assert.equal(j.audioMs, 3000)
    assert.equal(d.calls.length, 1)
    assert.deepEqual(readdirSync(root), [])
    // 로그에는 길이·소요시간·글자 수만 있고 글자 내용은 없다
    assert.deepEqual(Object.keys(d.logs[0]).sort(), ['audioMs', 'chars', 'tookMs'])
    assert.ok(!JSON.stringify(d.logs).includes('안녕'))
  })
  rmSync(root, { recursive: true })
})

test('/api/voice: Origin이 다르면 403, 형식이 다르면 415, 상한을 넘으면 413', async () => {
  const root = mkTmp()
  const d = deps(root)
  const t = new VoiceTranscriber(d)
  await withServer((a, c) => t.transcribe(a, c), async (port) => {
    assert.equal((await post(port, { ...bearer, ...mp4, Origin: 'https://evil.example' }, Buffer.alloc(2000))).status, 403)
    assert.equal((await post(port, { ...bearer, 'Content-Type': 'application/json' }, Buffer.alloc(2000))).status, 415)
    // 본문을 보내기 전에도 Content-Length만 보고 413 (원시 소켓으로 응답 첫 줄 확인)
    assert.match(await rawStatus(port, MAX_AUDIO_BYTES + 1), /^HTTP\/1\.1 413/)
    assert.equal((await post(port, { ...bearer, ...mp4 }, Buffer.alloc(MAX_AUDIO_BYTES + 10))).status, 413)
    assert.equal(d.calls.length, 0)
  })
  assert.deepEqual(readdirSync(root), [])
  rmSync(root, { recursive: true })
})

test('/api/voice: 분당 12건을 넘으면 429', async () => {
  const root = mkTmp()
  const t = new VoiceTranscriber(deps(root))
  await withServer((a, c) => t.transcribe(a, c), async (port) => {
    for (let i = 0; i < 12; i++) assert.equal((await post(port, { ...bearer, ...mp4 }, Buffer.alloc(2000))).status, 200)
    assert.equal((await post(port, { ...bearer, ...mp4 }, Buffer.alloc(2000))).status, 429)
  })
  rmSync(root, { recursive: true })
})

test('변환 길이 상한: 75초를 넘으면 거부하고 임시 파일을 지운다', async () => {
  const root = mkTmp()
  const t = new VoiceTranscriber(deps(root, {}, 80))
  await assert.rejects(t.transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => e.status === 413)
  assert.deepEqual(readdirSync(root), [])
  rmSync(root, { recursive: true })
})

test('동시 변환은 1건: 두 번째는 즉시 503, 첫 건이 끝나면 다시 받는다', async () => {
  const root = mkTmp()
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const t = new VoiceTranscriber(deps(root, { transcribe: async () => (await gate, '첫 번째') }))
  const first = t.transcribe(Buffer.alloc(2000), 'audio/mp4')
  await new Promise((r) => setTimeout(r, 30))
  assert.ok(t.inFlight)
  await assert.rejects(t.transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => e.status === 503 && e.code === 'busy')
  release()
  assert.equal((await first).text, '첫 번째')
  assert.ok(!t.inFlight)
  assert.deepEqual(readdirSync(root), [])
  rmSync(root, { recursive: true })
})

test('맥에서 받아쓰기 중이면 변환기를 부르지 않고 거절한다', async () => {
  const root = mkTmp()
  const d = deps(root, { busy: () => true })
  await assert.rejects(new VoiceTranscriber(d).transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => e.code === 'desktop-busy')
  assert.equal(d.calls.length, 0)
  assert.deepEqual(readdirSync(root), [])
  rmSync(root, { recursive: true })
})

test('엔진이 실패해도 임시 파일을 지우고 이유를 돌려준다', async () => {
  const root = mkTmp()
  const t = new VoiceTranscriber(deps(root, { transcribe: async () => { throw new Error('/Users/x/secret 경로가 든 내부 오류') } }))
  await assert.rejects(t.transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => e.code === 'engine-failed' && !e.message.includes('/Users'))
  assert.deepEqual(readdirSync(root), [])
  rmSync(root, { recursive: true })
})

test('whisper-cpp가 없으면 설치 방법을 알리고, 로그에는 실패 종류만 남긴다', async () => {
  const root = mkTmp()
  const fail = (e: Error) => deps(root, { transcribe: async () => { throw e } })
  const missing = fail(new WhisperError('missing-engine', '/Users/x 내부 오류'))
  await assert.rejects(new VoiceTranscriber(missing).transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => {
    assert.deepEqual([e.status, e.code], [503, 'missing-engine'])
    assert.match(e.message, /whisper-cpp.*brew install whisper-cpp/)
    assert.match(wire('en', e.message), /doesn't have the dictation program.*brew install whisper-cpp/)
    return true
  })
  const timeout = Object.assign(new Error('/Users/x 시간 초과'), { name: 'TimeoutError' })
  const cases: [Error, string][] = [[new WhisperError('server-exited', '/Users/x 로그'), 'server-exited'], [timeout, 'timeout'], [new Error('/Users/x 모름'), 'other']]
  for (const [err, kind] of cases) {
    const d = fail(err)
    await assert.rejects(new VoiceTranscriber(d).transcribe(Buffer.alloc(2000), 'audio/mp4'), (e: VoiceError) => e.code === 'engine-failed')
    assert.equal(d.logs[0].error, kind)
    assert.ok(!JSON.stringify(d.logs).includes('/Users'))
  }
  assert.equal(missing.logs[0].error, 'missing-engine')
  // 변환 단계에서 거절한 것도 종류가 남는다
  const long = deps(root, {}, 80)
  await assert.rejects(new VoiceTranscriber(long).transcribe(Buffer.alloc(2000), 'audio/mp4'))
  assert.equal(long.logs[0].error, 'too-long')
  rmSync(root, { recursive: true })
})

test('형식 판별과 클라이언트 스크립트 규칙', () => {
  assert.equal(audioExt('audio/mp4'), 'm4a')
  assert.equal(audioExt('audio/webm;codecs=opus'), 'webm')
  assert.equal(audioExt('application/json'), null)
  assert.equal(audioExt(undefined), null)
  assert.ok(!VOICE_JS.includes('`') && !VOICE_JS.includes('${'))
})
