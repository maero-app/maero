// 맥 화면: 계정은 설정에서만 바꾼다. 컴포넌트를 그려 글과 단추를 본다 (지어낸 계정)
import './helpers/window'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Section from '../../src/renderer/src/components/settings/AccountDetail'
import Accounts from '../../src/renderer/src/components/settings/AccountsSection'
import { UsageRow } from '../../src/renderer/src/components/UsageStatus'
import { accountLeft } from '../../src/shared/account'
import { accountWindows } from '../../src/shared/usage-format'
import type { AgentUsage, ChatInfo, ProfilesState } from '../../src/shared/types'

const src = join(process.cwd(), 'src/renderer/src')
const read = (f: string) => readFileSync(join(src, f), 'utf8')
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const chat = (id: string, profile: string, over: Partial<ChatInfo> = {}) => ({ id, agent: 'claude', profile, status: 'done', ...over }) as ChatInfo
const profiles = (names: string[], active: string) =>
  ({ claude: names.map((name) => ({ agent: 'claude', name, dir: null })), codex: [], gemini: [], active: { claude: active, codex: 'default', gemini: 'default' } }) as unknown as ProfilesState

test('옛 계정에 남은 대화: 옮겨 갈 예정이거나 다른 에이전트면 세지 않는다', () => {
  const l = [chat('a', 'default'), chat('b', 'work'), chat('c', 'default', { nextAccount: 'work' }), chat('d', 'default', { agent: 'codex' })]
  assert.deepEqual(accountLeft(l, 'claude', 'work').map((c) => c.id), ['a'])
})

test('설정의 Claude 계정: 둘 이상이면 고르는 단추·안내·남은 대화, 하나면 이름만', () => {
  const draw = (names: string[], active: string, chats: ChatInfo[]) => renderToStaticMarkup(createElement(Section, { agent: 'claude', profiles: profiles(names, active), chats, usage: undefined, names: { default: { state: 'ok', login: 'a@ex.example', plan: 'max' }, work: { state: 'unknown' } }, onBack() {}, onChange() {}, onLogin() {}, onGeminiLogin() {} }))
  const many = draw(['default', 'work'], 'work', [chat('a', 'default')])
  assert.equal(many.match(/aria-pressed="true"/g)?.length, 1)
  assert.equal(many.match(/aria-pressed="false"/g)?.length, 1)
  assert.match(text(many), /기본 계정 a@ex\.example 요금제 max 아직 확인 안 함 .*work 사용 중 로그인 이름 확인 불가 아직 확인 안 함/)
  assert.match(text(many), /열린 대화 1개가 기본 계정에 남아 있습니다.*모든 Claude 대화가 다음 메시지부터.*관리자가 볼 수 있습니다/)
  assert.doesNotMatch(text(draw(['default', 'work'], 'work', [chat('a', 'work')])), /남아 있습니다/)
  const one = draw(['default'], 'default', [])
  assert.doesNotMatch(one, /aria-pressed="/)
  assert.match(text(one), /기본 계정 사용 중/)
  assert.doesNotMatch(text(one), /지난 기록이/)
})

test('사용량 창: 확인하는 동안 "조회 중"은 한 번만 보인다', () => {
  const draw = (u: Partial<AgentUsage>) => text(renderToStaticMarkup(createElement(UsageRow, { u: { agent: 'claude', state: 'pending', windows: [], fetchedAt: null, source: 's', note: '조회 중', ...u } })))
  assert.equal(draw({}).match(/조회 중/g)?.length, 1)
  assert.equal(draw({ state: 'ok', checking: true, fetchedAt: 1, windows: [{ id: 'five_hour', label: '5시간 세션', usedPercent: 3, resetsAt: null }] }).match(/조회 중/g)?.length, 1, '값이 있으면 확인 중임을 한 줄로 알린다')
  assert.match(draw({ state: 'error', note: '확인 실패' }), /확인 실패/)
})

test('계정 첫 화면은 세 AI이고, 하나뿐인 Gemini(agy)에는 고르기도 추가도 없다', () => {
  const state = { ...profiles(['default', 'work'], 'work'), codex: [{ agent: 'codex', name: 'default', dir: null }], gemini: [{ agent: 'gemini', name: 'default', dir: null }, { agent: 'gemini', name: 'old', dir: null }], geminiOne: true } as ProfilesState
  const p = { profiles: state, chats: [], onChange() {}, onLogin() {}, onGeminiLogin() {} }
  const list = renderToStaticMarkup(createElement(Accounts, p))
  assert.deepEqual([...list.matchAll(/data-account="(\w+)"/g)].map((m) => m[1]), ['claude', 'codex', 'gemini'])
  assert.match(text(list), /Claude work .*GPT 기본 계정 .*Gemini 기본 계정/)
  const gem = renderToStaticMarkup(createElement(Accounts, { ...p, start: 'gemini' }))
  assert.doesNotMatch(gem, /aria-pressed=|<input|>old</)
  assert.match(text(gem), /로그인을 하나만 지원해 계정을 전환할 수 없습니다.*Gemini 로그인/)
})

test('계정 한 줄에 보일 창: GPT는 모델별 창을, Gemini는 다른 AI 몫을 뺀다', () => {
  const w = (id: string, over = {}) => ({ id, label: id, usedPercent: 10, resetsAt: null, ...over })
  assert.deepEqual(accountWindows('claude', [w('five_hour'), w('seven_day_opus')]).map((x) => x.id), ['five_hour'])
  assert.deepEqual(accountWindows('codex', [w('codex:primary'), w('spark:primary')]).map((x) => x.id), ['codex:primary'])
  assert.deepEqual(accountWindows('codex', [w('other:primary')]).map((x) => x.id), ['other:primary'])
  assert.deepEqual(accountWindows('gemini', [w('agy:gemini:5h'), w('agy:3p:5h', { aside: true })]).map((x) => x.id), ['agy:gemini:5h'])
})

test('초기화된 창은 "초기화됨"으로 알리고 남은 양을 짐작하지 않는다', () => {
  const w = (id: string, label: string) => ({ id, label, usedPercent: 24, resetsAt: 1 })
  const five = w('five_hour', '5시간 세션'), week = w('seven_day', '주간')
  const usage = { agent: 'claude', state: 'ok', source: '', account: 'default', windows: [week], expired: [five], fetchedAt: Date.now(), others: [{ account: 'work', windows: [], expired: [five, week], limitReached: false, fetchedAt: Date.now() }] } as AgentUsage
  const html = renderToStaticMarkup(createElement(Section, { agent: 'claude', profiles: profiles(['default', 'work'], 'default'), chats: [], usage, names: {}, onBack() {}, onChange() {}, onLogin() {}, onGeminiLogin() {} }))
  assert.match(text(html), /기본 계정 사용 중 로그인 이름 확인 중 주간 76% 남음 5시간 세션 초기화됨 \d\d:\d\d 확인/)
  assert.match(text(html), /work 로그인 이름 확인 중 초기화됨 \d\d:\d\d 확인/)
  assert.doesNotMatch(text(html), /100%/)
  // 묶음 하나에 얇은 줄: 고른 줄에 테두리를 또 그리지 않는다
  assert.match(html, /role="group"[^>]*class="[^"]*divide-y divide-line overflow-hidden rounded-lg border border-line/)
  assert.doesNotMatch(html, /border-accent\/50/)
})

test('맥에서 계정을 바꾸는 곳은 설정 하나이고, 입력칸의 이름은 설정의 그 AI로 간다', () => {
  const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f))
  assert.deepEqual(files.filter((f) => /profiles\.setActive\(/.test(read(f))), ['components/settings/AccountDetail.tsx'])
  const label = read('components/AccountLabel.tsx')
  assert.match(label, /openSettings\('accounts', undefined, agent\)/)
  assert.match(label, /profiles\[agent\]\.length < 2/)
})
