import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanUserAgent, googleLoginBlocked, isGoogleLogin, isSitePage, loginUserAgent, outsideUrl } from '../../src/main/browser-url'

const G = 'https://accounts.google.com'
const err = (s: string) => encodeURIComponent(Buffer.from(`\n\x14${s}\x12\x05hello`).toString('base64'))

test('구글의 로그인 거부 화면에서만 안내한다', () => {
  for (const u of [
    `${G}/v3/signin/rejected?continue=https%3A%2F%2Fmail.google.com%2F&rrk=46`,
    `${G}/signin/rejected?rrk=46`,
    `${G}/signin/v2/deniedsigninrejected?flowName=GlifWebSignIn`,
    `${G}/signin/oauth/error?authError=${err('disallowed_useragent')}`,
    `${G}/signin/oauth/error/v2?authError=${err('disallowed_useragent')}&client_id=x`
  ]) assert.ok(googleLoginBlocked(u), u)
  for (const u of [
    '', 'about:blank', 'data:text/html,rejected', 'not a url',
    `${G}/`, `${G}/v3/signin/identifier?continue=https%3A%2F%2Fmail.google.com%2F`, `${G}/v3/signin/challenge/pwd`,
    `${G}/v3/signin/identifier?next=/signin/rejected`, `${G}/signin/rejected/other`,
    `${G}/signin/oauth/error?authError=${err('redirect_uri_mismatch')}`, `${G}/signin/oauth/error`,
    'http://accounts.google.com/signin/rejected',
    'https://accounts.google.com.evil.example/signin/rejected', 'https://accounts.google.com@evil.example/signin/rejected',
    'https://example.com/signin/rejected', 'https://www.google.com/signin/rejected',
    `https://example.com/?u=${encodeURIComponent(G + '/signin/rejected')}`
  ]) assert.ok(!googleLoginBlocked(u), u)
})

const rejected = (next: string) => `${G}/v3/signin/rejected?continue=${encodeURIComponent(next)}&TL=tok-SECRET-123&rrk=46`

test('원래 가려던 사이트를 열고, 없으면 로그인을 시작한 페이지, 그것도 없으면 구글 계정 첫 화면', () => {
  assert.equal(outsideUrl(rejected('https://mail.google.com/mail/u/0/'), 'https://www.google.com/'), 'https://mail.google.com/mail/u/0/')
  assert.equal(outsideUrl(rejected('https://www.youtube.com/watch?v=abc123')), 'https://www.youtube.com/watch?v=abc123')
  assert.equal(outsideUrl(rejected(`${G}/signin/oauth/consent?part=SECRET`), 'https://app.example.com/login'), 'https://app.example.com/login')
  assert.equal(outsideUrl(`${G}/signin/rejected`, 'http://localhost:3000/'), 'http://localhost:3000/')
  for (const next of [`${G}/signin/oauth/consent?part=SECRET`, 'https://accounts.youtube.com/accounts/SetSID?sidt=SECRET', 'javascript:alert(1)', 'file:///etc/hosts', '/relative', '']) assert.equal(outsideUrl(rejected(next)), `${G}/`, next)
})

test('넘기는 주소에 로그인 토큰이 남지 않는다', () => {
  const T = 'SECRETa1b2c3d4e5f6g7h8i9'
  for (const [next, want] of [
    [`https://app.example.com/home?code=${T}&state=x&tab=2`, 'https://app.example.com/home?tab=2'],
    [`https://app.example.com/home?next=${encodeURIComponent(`https://b.example/?access_token=${T}`)}`, 'https://app.example.com/home'],
    [`https://app.example.com/home#access_token=${T}`, 'https://app.example.com/home'],
    [`https://app.example.com/oauth/callback/${T}`, 'https://app.example.com/'],
    [`https://app.example.com/login/${T}`, 'https://app.example.com/'],
    [`https://me:${T}@app.example.com/home`, 'https://app.example.com/home']
  ]) {
    assert.equal(outsideUrl(rejected(next)), want)
    assert.equal(outsideUrl(`${G}/signin/rejected`, next), want)
  }
})

test('로그인을 시작한 사이트로 기억하는 주소', () => {
  assert.ok(isSitePage('https://app.example.com/login') && isSitePage('https://www.google.com/'))
  for (const u of [`${G}/v3/signin/identifier`, 'https://accounts.google.co.kr/accounts/SetSID', 'https://accounts.youtube.com/x', 'about:blank', 'data:text/html,x', '']) assert.ok(!isSitePage(u), u)
})

test('브라우저 이름: 구글 로그인에는 Electron 표시를 남기고, 앱 이름은 어디에도 보내지 않는다', () => {
  const raw = 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 (KHTML, like Gecko) maero/0.1.0 Chrome/150.0.0.0 Electron/45.8.2 Safari/537.36'
  const apps = ['maero', 'Maero', 'Sample App']
  assert.equal(loginUserAgent(raw, apps), raw.replace(' maero/0.1.0', ''))
  assert.equal(cleanUserAgent(raw, apps), raw.replace(' maero/0.1.0', '').replace(' Electron/45.8.2', ''))
  assert.equal(loginUserAgent(raw.replace('maero', 'SampleApp'), apps), raw.replace(' maero/0.1.0', ''))
})

test('구글 로그인 주소는 두 호스트와 정확히 같을 때만', () => {
  for (const u of [`${G}/`, `${G}/v3/signin/identifier?x=1`, `${G}:443/x`, 'https://accounts.youtube.com/accounts/SetSID', 'https://ACCOUNTS.google.com/']) assert.ok(isGoogleLogin(u), u)
  for (const u of ['', 'about:blank', 'http://accounts.google.com/', `${G}:8443/`, 'https://accounts.google.com.evil.example/', 'https://accounts.google.com@evil.example/', 'https://x.accounts.google.com/', 'https://accounts.google.co.kr/', 'https://mail.google.com/', 'https://www.youtube.com/', `https://example.com/?u=${G}/`]) assert.ok(!isGoogleLogin(u), u)
})
