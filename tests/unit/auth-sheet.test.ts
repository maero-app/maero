import { TMP_HOME } from './helpers/tmp-home'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSettingsSheet, fillAuth, parseBundleId, type AuthDeps } from '../../src/main/computer-auth'

void TMP_HOME
const SECRET = 'S3cr3t-Pa55-ZZ'
const caller = { id: 'c1', title: '작업자 1' }

/** 실사용에서 읽힌 시스템 설정 인증 시트 트리 (암호 단계) */
const SHEET_PASS = [
  '앱: System Settings',
  '0 시트 (창 제목 "시스템 설정")',
  '  1 이미지 잠금 ID: lock.fill',
  '  2 텍스트 ‘개인정보 보호 및 보안’이(가) 시스템 설정을 수정하려고 합니다.',
  '  3 텍스트 …계속 진행하려면 암호를 입력하십시오.',
  '  4 텍스트 필드 (settable, string) Value: tester, Placeholder: 사용자 이름',
  '  5 보안 텍스트 필드 (settable) 암호',
  '  6 버튼 설정 수정',
  '  7 버튼 취소'
].join('\n')
const SHEET_TOUCH = [
  '0 시트 (창 제목 "시스템 설정")',
  '  1 이미지 잠금 ID: touchid',
  '  2 텍스트 ‘개인정보 보호 및 보안’이(가) 시스템 설정을 수정하려고 합니다.',
  '  3 텍스트 Touch ID를 사용하거나 암호를 입력하십시오.',
  '  4 버튼 암호 사용…',
  '  5 버튼 취소'
].join('\n')
const SHEET_EN = [
  '0 sheet (window title "System Settings")',
  '  2 text "Privacy & Security" is trying to modify System Settings. Enter your password to allow this.',
  '  4 text field (settable, string) Value: tester, Placeholder: User Name',
  '  5 secure text field (settable) Password',
  '  6 button Modify Settings',
  '  7 button Cancel'
].join('\n')

async function fill(front: string | null, tree: string) {
  const logs: Record<string, unknown>[] = []
  const fills: unknown[][] = []
  const deps: AuthDeps = {
    secrets: { allowed: (n) => n === 'MAC_LOGIN_PASSWORD', read: async () => SECRET },
    hasSecret: async () => true,
    frontmostBundle: async () => front,
    readDialog: async () => tree,
    fill: async (bundle, idx, _secret, confirm) => (fills.push([bundle, idx, confirm]), { ok: true }),
    stillOpen: async () => false,
    localAuth: { selfPid: '1', frontmostPid: async () => '2' } as AuthDeps['localAuth'],
    takeSeen: () => null,
    user: () => ({ username: 'tester' }),
    log: (r) => logs.push(r),
    attention: () => {}
  }
  return { out: await fillAuth(deps, caller, {}), logs, fills }
}

test('parseBundleId: lsappinfo의 bundleID="..." 형식을 읽는다 (예전 CFBundleIdentifier 형식도)', () => {
  assert.equal(parseBundleId('    bundleID="com.apple.systempreferences"\n bundle path=[ NULL ]'), 'com.apple.systempreferences')
  assert.equal(parseBundleId('"CFBundleIdentifier"="com.apple.x"'), 'com.apple.x')
  assert.equal(parseBundleId('[ NULL ]'), null)
})

test('checkSettingsSheet: 실제 시트 트리(한국어·영어)에서 보안 필드·확인 버튼을 찾는다', () => {
  for (const tree of [SHEET_PASS, SHEET_EN]) assert.deepEqual(checkSettingsSheet(tree, { username: 'tester' }), { ok: true, secureIndex: '5', confirmIndex: '6' })
})

test('checkSettingsSheet: Touch ID 단계·다른 사용자·시트 아님·확인 버튼 없음은 거부', () => {
  assert.equal(checkSettingsSheet(SHEET_TOUCH, { username: 'tester' }).ok, false)
  assert.equal(checkSettingsSheet(SHEET_PASS, { username: 'someone' }).ok, false)
  assert.equal(checkSettingsSheet(SHEET_PASS.replace('0 시트', '0 창'), { username: 'tester' }).ok, false)
  assert.equal(checkSettingsSheet(SHEET_PASS.replace('버튼 설정 수정', '버튼 다음'), { username: 'tester' }).ok, false)
})

test('fillAuth: 시스템 설정 시트에 보안 필드로 입력하고 확인 버튼을 누른다', async () => {
  const r = await fill('com.apple.systempreferences', SHEET_PASS)
  assert.equal(r.out.ok, true, r.out.text)
  assert.deepEqual(r.fills, [['com.apple.systempreferences', '5', '6']])
  assert.ok(!JSON.stringify([r.out, r.logs]).includes(SECRET))
})

test('fillAuth: 사용자 이름이 다르거나 Touch ID 단계, 다른 앱, 시트가 아닌 창이면 입력하지 않는다', async () => {
  const web = ['0 창 "로그인"', '1 텍스트 필드 Value: tester, Placeholder: 사용자 이름', '2 보안 텍스트 필드 암호', '3 버튼 확인'].join('\n')
  const sys = 'com.apple.systempreferences'
  for (const [front, tree] of [[sys, SHEET_TOUCH], [sys, SHEET_PASS.replace('tester', 'mallory')], [sys, web], ['com.google.Chrome', web], ['com.apple.Notes', web], [null, web]] as const) {
    const r = await fill(front, tree)
    assert.equal(r.out.ok, false)
    assert.equal(r.fills.length, 0)
  }
})
