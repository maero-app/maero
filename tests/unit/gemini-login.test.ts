import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { geminiLogin } from '../../src/main/gemini-backend'
import { BIN } from '../../src/main/paths'
import { geminiLoginState } from '../../src/main/usage/gemini-login'
import { dropApiKeys } from '../../src/main/env'
import { UsageService } from '../../src/main/usage/service'


test('"Gemini 로그인"은 채팅이 쓰는 CLI의 로그인을 연다: agy면 agy login', () => {
  assert.deepEqual(geminiLogin('agy'), { name: 'agy', file: BIN.agy, args: ['login'] })
  assert.deepEqual(geminiLogin('gemini'), { name: 'gemini', file: BIN.gemini, args: [] })
})

test('geminiLoginState: oauth_creds.json 있으면 로그인됨 (내용은 읽지 않는다)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gl2-'))
  assert.equal(geminiLoginState(process.execPath, dir, {}), 'login-required')
  mkdirSync(join(dir, '.gemini'))
  writeFileSync(join(dir, '.gemini', 'oauth_creds.json'), '')
  assert.equal(geminiLoginState(process.execPath, dir, {}), 'ok')
})

test('UsageService.recheckGemini: 로그인 흔적이 생기면 login-required가 풀리고 스냅샷을 내보낸다', async () => {
  let state: 'ok' | 'login-required' = 'login-required'
  const out: string[] = []
  const s = new UsageService({ env: () => ({}), claudeProfile: () => 'default', geminiState: () => state, emit: (x) => out.push(x.gemini.state) })
  assert.equal((await s.recheckGemini()).state, 'login-required')
  state = 'ok'
  assert.notEqual((await s.recheckGemini()).state, 'login-required')
  assert.equal(out.length, 2)
  assert.notEqual(out[1], 'login-required')
})

test('dropApiKeys: 물려받은 유료 키를 지운다 (구독 로그인만 쓴다)', () => {
  const env = dropApiKeys({ GEMINI_API_KEY: 'x', GOOGLE_API_KEY: 'y', PATH: '/bin' })
  assert.deepEqual(env, { PATH: '/bin' })
})
