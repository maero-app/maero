// 앱 업데이트 (updater.ts, update-engine.ts): 순서, 조용한 실패, 뒤에서 받되 설치는 누를 때만 하는지, 끈 설정을 지키는지, 입구가 앱 창뿐인지
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { DAY_MS, Updater, signedTeam, updateError, type UpdateEngine } from '../../src/main/updater'
import { releaseUrl, type UpdateOff, type UpdateState } from '../../src/shared/update'
import { REPO } from '../../src/shared/identity'

const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8')
const err = (message: string, code?: string) => Object.assign(new Error(message), { code })

/** auto: 자동 업데이트 설정. 단계를 하나씩 보는 시험은 꺼 두고 직접 누른다 */
function setup(o: { auto?: boolean; next?: string | null; off?: UpdateOff | null; engine?: Partial<UpdateEngine> } = {}) {
  const h = {
    calls: [] as string[],
    seen: [] as UpdateState[],
    logs: [] as Record<string, unknown>[],
    auto: o.auto ?? false,
    working: 0,
    now: 0,
    next: o.next === undefined ? '0.2.0' : o.next,
    fail: null as Error | null
  }
  const engine: UpdateEngine = {
    check: async () => {
      h.calls.push('check')
      if (h.fail) throw h.fail
      return h.next
    },
    download: async (p) => {
      h.calls.push('download')
      if (h.fail) throw h.fail
      p(12.7)
      p(12.9)
      p(100)
    },
    stage: async () => {
      h.calls.push('stage')
      if (h.fail) throw h.fail
    },
    ...o.engine
  }
  const u = new Updater({
    version: '0.1.0',
    off: async () => o.off ?? null,
    engine: async () => engine,
    auto: () => h.auto,
    working: () => h.working,
    quitAndInstall: () => void h.calls.push('quit'),
    changed: (s) => void h.seen.push(s),
    log: (r) => void h.logs.push(r),
    now: () => h.now
  })
  return Object.assign(h, { u })
}

test('자동 업데이트: 켤 때와 하루 한 번 확인하고 뒤에서 받아 둔다. 설치와 다시 시작은 하지 않는다', async () => {
  const h = setup({ auto: true, next: null })
  await h.u.tick()
  assert.deepEqual(h.calls, ['check'])
  h.now = DAY_MS - 1
  await h.u.tick()
  assert.equal(h.calls.length, 1)
  h.now = DAY_MS
  h.next = '0.2.0'
  await h.u.tick()
  assert.deepEqual(h.calls, ['check', 'check', 'download'])
  assert.deepEqual([(await h.u.state()).phase, (await h.u.state()).next], ['ready', '0.2.0'])
  h.now = DAY_MS * 9
  await h.u.tick()
  assert.deepEqual(h.calls, ['check', 'check', 'download'], '받아 둔 뒤에는 사용자가 누를 때까지 기다린다')
})

test('자동 업데이트를 끄면 확인도 내려받기도 하지 않는다. 직접 확인해도 내려받기는 따로 누른다', async () => {
  const h = setup({ auto: false })
  h.now = DAY_MS * 3
  await h.u.tick()
  assert.deepEqual(h.calls, [])
  await h.u.check(true)
  assert.deepEqual(h.calls, ['check'])
  assert.equal((await h.u.state()).phase, 'available')
  // 확인하는 사이에 꺼도 받지 않는다
  const g: ReturnType<typeof setup> = setup({ auto: true, engine: { check: async () => ((g.auto = false), '0.2.0') } })
  await g.u.tick()
  assert.deepEqual(g.calls, [])
})

test('뒤에서 받다가 실패하면 이유를 띄우지 않는다. 연결 문제는 다음 차례에, 나머지는 다음 날 다시 받는다', async () => {
  let fail: Error | null = err('net::ERR_CONNECTION_RESET')
  const h: ReturnType<typeof setup> = setup({ auto: true, engine: { download: async () => { h.calls.push('download'); if (fail) throw fail } } })
  await h.u.tick()
  assert.deepEqual([(await h.u.state()).phase, (await h.u.state()).error], ['available', undefined])
  fail = err('sha512 checksum mismatch', 'ERR_CHECKSUM_MISMATCH')
  await h.u.tick()
  assert.equal(h.calls.filter((c) => c === 'download').length, 2)
  await h.u.tick()
  assert.equal(h.calls.filter((c) => c === 'download').length, 2, '다른 파일이 올라와 있으면 시간마다 다시 받지 않는다')
  assert.ok(h.seen.every((s) => !s.error))
  await h.u.check(true)
  assert.equal((await h.u.state()).error, 'tampered', '직접 누르면 이유를 보인다')
  fail = null
  h.now = DAY_MS
  await h.u.tick()
  assert.equal((await h.u.state()).phase, 'ready')
})

test('저장소가 비공개이거나 릴리스가 없어도 자동 확인은 아무것도 띄우지 않는다', async () => {
  for (const e of [err('404 "method: GET url: …"', 'HTTP_ERROR_404'), err('No published versions on GitHub', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS')]) {
    const h = setup({ auto: true })
    h.fail = e
    await h.u.tick()
    assert.deepEqual(h.seen, [])
    assert.equal((await h.u.state()).phase, 'idle')
  }
})

test('새로 설치하면 자동 업데이트가 켜져 있고, 사용자가 끈 값은 남는다', () => {
  const state = read('src/main/state.ts')
  assert.match(state, /const defaults: StateFile = \{\n\s+settings: \{[^\n]*autoUpdateCheck: true/)
  assert.match(state, /if \(typeof settings\.autoUpdateCheck !== 'boolean'\) settings\.autoUpdateCheck = true/)
})

test('조용한 확인이 실패하면 화면은 그대로이고 다음 차례에 다시 본다. 직접 누르면 이유를 보인다', async () => {
  const h = setup({ auto: true })
  h.fail = err('net::ERR_INTERNET_DISCONNECTED')
  await h.u.tick()
  assert.deepEqual(h.seen, [])
  await h.u.tick()
  assert.equal(h.calls.length, 2)
  await h.u.check(true)
  assert.deepEqual(h.seen.map((s) => [s.phase, s.error]), [['checking', undefined], ['idle', 'offline']])
  h.fail = null
  h.next = null
  await h.u.check(true)
  assert.deepEqual([h.seen.at(-1)!.phase, h.seen.at(-1)!.error], ['latest', undefined])
})

test('내려받기 → 다시 시작: 누른 순서대로만 가고, 앞 단계 없이는 아무것도 하지 않는다', async () => {
  const h = setup()
  await h.u.download()
  assert.deepEqual(await h.u.restart(true), { ok: false })
  assert.deepEqual(h.calls, [])
  await h.u.check(true)
  await h.u.download()
  assert.deepEqual(h.seen.filter((s) => s.phase === 'downloading').map((s) => s.percent), [0, 12, 100])
  assert.equal((await h.u.state()).phase, 'ready')
  h.now = DAY_MS * 2
  await h.u.tick()
  assert.deepEqual(h.calls, ['check', 'download'], '받아 둔 뒤에는 다시 확인하지 않고, macOS 업데이트 도구에도 넘기지 않는다')
  assert.deepEqual(await h.u.restart(false), { ok: true })
  assert.deepEqual(h.calls, ['check', 'download', 'stage', 'quit'])
})

test('작업 중인 대화가 있으면 끄지 않고 수를 알려 준다. 준비하는 사이에 시작된 일도 다시 묻는다', async () => {
  const h: ReturnType<typeof setup> = setup({ engine: { stage: async () => void (h.calls.push('stage'), (h.working = 1)) } })
  await h.u.check(true)
  await h.u.download()
  h.working = 2
  assert.deepEqual(await h.u.restart(false), { ok: false, working: 2 })
  assert.ok(!h.calls.includes('stage'))
  h.working = 0
  assert.deepEqual(await h.u.restart(false), { ok: false, working: 1 })
  assert.equal((await h.u.state()).phase, 'ready')
  assert.ok(!h.calls.includes('quit'))
  assert.deepEqual(await h.u.restart(true), { ok: true })
  assert.deepEqual(h.calls.slice(-2), ['stage', 'quit'], '이미 준비한 것은 다시 준비하지 않는다')
})

test('변조·다른 서명: 앱을 끄지 않고, 다시 받아야만 이어 갈 수 있다', async () => {
  const h = setup()
  await h.u.check(true)
  h.fail = err('sha512 checksum mismatch', 'ERR_CHECKSUM_MISMATCH')
  await h.u.download()
  assert.deepEqual([(await h.u.state()).phase, (await h.u.state()).error], ['available', 'tampered'])
  h.fail = null
  await h.u.download()
  h.fail = err('Code signature at URL file:///x/Maero.app/ did not pass validation: code failed to satisfy specified code requirement(s)')
  assert.deepEqual(await h.u.restart(true), { ok: false })
  assert.deepEqual([(await h.u.state()).phase, (await h.u.state()).error], ['available', 'signature'])
  assert.deepEqual(await h.u.restart(true), { ok: false })
  assert.ok(!h.calls.includes('quit'))
  assert.ok(!JSON.stringify(h.logs).includes('file://'), '기록에 경로를 남기지 않는다')
})

test('개발 버전과 서명 없는 앱에서는 꺼져 있고 까닭을 준다', async () => {
  for (const off of ['dev', 'unsigned'] as const) {
    const h = setup({ off, auto: true })
    await h.u.tick()
    await h.u.check(true)
    await h.u.download()
    assert.deepEqual(await h.u.restart(true), { ok: false })
    assert.deepEqual(h.calls, [])
    assert.equal((await h.u.state()).off, off)
  }
})

test('조용한 확인이 도는 중에 직접 누르면 요청 하나를 함께 쓴다', async () => {
  let go!: (v: string | null) => void
  let n = 0
  const h = setup({ auto: true, engine: { check: () => (n++, new Promise((r) => (go = r))) } })
  const quiet = h.u.tick()
  await new Promise((r) => setImmediate(r))
  const manual = h.u.check(true)
  await new Promise((r) => setImmediate(r))
  go(null)
  await Promise.all([quiet, manual])
  assert.equal(n, 1)
  assert.equal((await h.u.state()).phase, 'latest')
})

test('오류를 화면의 까닭으로 바꾼다', () => {
  assert.equal(updateError(err('Unable to find latest version on GitHub: Error: net::ERR_NAME_NOT_RESOLVED', 'ERR_UPDATER_LATEST_VERSION_NOT_FOUND')), 'offline')
  assert.equal(updateError(err('No published versions on GitHub', 'ERR_UPDATER_NO_PUBLISHED_VERSIONS')), 'none')
  assert.equal(updateError(err('404 "method: GET url: …"', 'HTTP_ERROR_404')), 'none')
  assert.equal(updateError(err('Cannot update while running on a read-only volume.')), 'readonly')
  assert.equal(updateError(err('Could not get code signature for running application')), 'signature')
  assert.equal(updateError(err('500')), 'failed')
  assert.equal(updateError(undefined), 'failed')
})

test('서명한 팀: Developer ID만 팀이 있다', () => {
  assert.equal(signedTeam('Identifier=x\nTeamIdentifier=ABCDE12345\nSealed Resources'), 'ABCDE12345')
  assert.equal(signedTeam('Signature=adhoc\nTeamIdentifier=not set\n'), null)
  assert.equal(signedTeam(''), null)
})

test('업데이트 입구는 앱 창뿐이다: IPC는 창을 확인하고, 폰과 에이전트 쪽에는 이름이 없다', () => {
  const index = read('src/main/index.ts')
  const handlers = [...index.matchAll(/ipcMain\.handle\('update:(\w+)', (\w+)/g)].map((m) => [m[1], m[2]])
  assert.deepEqual(handlers, ['get', 'check', 'download', 'restart'].map((n) => [n, 'fromUser']))
  assert.match(index, /patch\.autoUpdateCheck === 'boolean' && fromMain\(e\)/)
  assert.match(index, /changed: \(s\) => toWindow\('update:state', s\)/)
  for (const f of ['src/main/remote/service.ts', 'src/main/remote/server.ts', 'src/main/orchestrator.ts', 'src/mcp/bridge-server.ts']) assert.doesNotMatch(read(f), /updater|update:(check|download|restart)|autoUpdateCheck/, f)
})

test('설치는 정리가 끝난 뒤에 한다', () => {
  assert.match(read('src/main/index.ts'), /quitAndInstall: \(\) => autoUpdater\.quitAndInstall\(\),\n  quit: quitApp,/)
  assert.match(read('src/main/index.ts'), /\n  quit: last\.quit,/)
})

test('electron-updater: 받기·설치를 스스로 하지 않고, 설치마다 다른 번호를 보내지 않는다', () => {
  const src = read('src/main/update-engine.ts')
  for (const k of ['autoDownload', 'autoInstallOnAppQuit', 'allowPrerelease', 'allowDowngrade']) assert.match(src, new RegExp(`u\\.${k} = false`))
  assert.match(read('node_modules/electron-updater/out/AppUpdater.js'), /new lazy_val_1\.Lazy\(\(\) => this\.getOrCreateStagingUserId\(\)\)/)
})

test('포장 설정: 우리 저장소에서 확인하고, zip을 만들고, 올리지 않고, 쓰는 패키지가 모두 들어간다', () => {
  const cfg = createRequire(join(root, 'package.json'))('./electron-builder.config.cjs')
  assert.deepEqual([cfg.publish.provider, `${cfg.publish.owner}/${cfg.publish.repo}`], ['github', REPO])
  assert.deepEqual(cfg.mac.target, ['dmg', 'zip'])
  assert.match(read('scripts/package-mac.mjs'), /'--publish', 'never'/)
  assert.equal(releaseUrl('0.2.0'), `https://github.com/${REPO}/releases/tag/v0.2.0`)
  const lock = JSON.parse(read('package-lock.json')).packages
  const need = new Set<string>()
  const walk = (n: string) => {
    if (need.has(n)) return
    need.add(n)
    assert.ok(!Object.keys(lock).some((k) => k.startsWith(`node_modules/${n}/node_modules/`)), `${n} 안에 따로 든 패키지`)
    for (const d of Object.keys(lock[`node_modules/${n}`].dependencies ?? {})) walk(d)
  }
  walk('electron-updater')
  for (const n of need) assert.ok(cfg.files.includes(`node_modules/${n}/**/*`), n)
})

test('포장: 공증 정보가 없거나 모자라면 만들기 전에 멈춘다', () => {
  const { notaryProblem } = createRequire(join(root, 'package.json'))('./build/notary-env.cjs')
  assert.match(notaryProblem({}), /공증 정보가 없습니다/)
  assert.equal(notaryProblem({ APPLE_KEYCHAIN_PROFILE: 'p' }), null)
  assert.match(notaryProblem({ APPLE_KEYCHAIN_PROFILE: 'p', APPLE_API_KEY: 'k' }), /APPLE_API_KEY_ID, APPLE_API_ISSUER/, 'electron-builder는 API 키를 먼저 고른다')
  assert.match(notaryProblem({ APPLE_ID: 'a', APPLE_APP_SPECIFIC_PASSWORD: 's3cret' }), /빠졌습니다: APPLE_TEAM_ID$/)
  const env: NodeJS.ProcessEnv = { ...process.env, MAERO_SIGN: '1', MAERO_NOTARIZE: '' }
  for (const k of Object.keys(env)) if (k.startsWith('APPLE_')) delete env[k]
  const r = spawnSync(process.execPath, ['scripts/package-mac.mjs'], { cwd: root, env, encoding: 'utf8', timeout: 20_000 })
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /공증 정보가 없습니다/)
  assert.equal(r.stdout, '', '빌드를 시작하지 않는다')
})

test('포장: 업데이트 시험용은 이름과 폴더가 배포용과 다르다', () => {
  const cfg = (extra: Record<string, string>) => {
    const env: NodeJS.ProcessEnv = { ...process.env, MAERO_NOTARIZE: '', MAERO_DIST: '', ...extra }
    const r = spawnSync(process.execPath, ['-p', "const c=require(process.argv[1]);JSON.stringify([c.directories.output,c.artifactName,c.publish.provider,c.forceCodeSigning,c.mac.notarize,c.mac.hardenedRuntime])", join(root, 'electron-builder.config.cjs')], { cwd: root, env, encoding: 'utf8' })
    return JSON.parse(r.stdout)
  }
  const name = '${productName}-${version}-${arch}'
  assert.deepEqual(cfg({ MAERO_SIGN: '1', MAERO_UPDATE_URL: '' }), ['dist', name + '.${ext}', 'github', true, true, true])
  assert.deepEqual(cfg({ MAERO_SIGN: '1', MAERO_UPDATE_URL: 'http://127.0.0.1:8123' }), ['dist/localtest', name + '-localtest.${ext}', 'generic', true, true, true])
  assert.deepEqual(cfg({ MAERO_SIGN: '1', MAERO_NOTARIZE: '0', MAERO_UPDATE_URL: '' }), ['dist', name + '-unnotarized.${ext}', 'github', true, false, true], '서명만')
  assert.deepEqual(cfg({ MAERO_SIGN: '1', MAERO_NOTARIZE: '0', MAERO_DIST: '/x', MAERO_UPDATE_URL: 'http://127.0.0.1:8123' }).slice(0, 2), ['/x/localtest', name + '-unnotarized-localtest.${ext}'])
  assert.deepEqual(cfg({ MAERO_SIGN: '', MAERO_UPDATE_URL: '' }).slice(0, 2), ['dist', name + '-unsigned.${ext}'])
})

test('포장: 시험용 버전과 데이터 폴더는 배포용 설정에 들어가지 않는다', () => {
  const get = (url: string) => {
    const r = spawnSync(process.execPath, ['-p', "const c=require(process.argv[1]);JSON.stringify([c.extraMetadata.version??null,c.mac.extendInfo.LSEnvironment??null])", join(root, 'electron-builder.config.cjs')], { cwd: root, encoding: 'utf8', env: { ...process.env, MAERO_UPDATE_URL: url, MAERO_TEST_VERSION: '9.9.9', MAERO_TEST_HOME: '/t' } })
    return JSON.parse(r.stdout)
  }
  assert.deepEqual(get(''), [null, null])
  assert.deepEqual(get('http://127.0.0.1:8123'), ['9.9.9', { MAERO_HOME: '/t' }])
})

test('포장: 서명 확인은 애드혹, 다른 팀, runtime이나 시각 도장이 빠진 것을 잡는다', async () => {
  const { signatureProblems } = await import(pathToFileURL(join(root, 'scripts/signature.mjs')).href)
  const good = 'CodeDirectory v=20500 size=1 flags=0x10000(runtime) hashes=1\nAuthority=Developer ID Application: Example (AAAAAAAAAA)\nTimestamp=1 Jan 2026\nTeamIdentifier=AAAAAAAAAA\n'
  assert.deepEqual(signatureProblems(good, 'AAAAAAAAAA'), [])
  assert.deepEqual(signatureProblems(good, 'BBBBBBBBBB'), ['앱과 팀이 다름'])
  assert.deepEqual(signatureProblems(good.replace('(runtime)', '(none)').replace('Timestamp=', 'Signed Time='), 'AAAAAAAAAA'), ['hardened runtime이 꺼짐', '시각 도장이 없음'])
  assert.equal(signatureProblems('flags=0x2(adhoc)\nTeamIdentifier=not set\n', null).length, 4)
})

test('포장: 권한은 필요한 실행 파일에만 준다', () => {
  const { entitlementsFor, withEntitlements } = createRequire(join(root, 'package.json'))('./build/sign-mac.cjs')
  const app = '/a/Maero.app'
  const f = (p: string) => entitlementsFor(app, p ? join(app, 'Contents', p) : app)?.split('/').at(-1) ?? null
  const main = 'entitlements.mac.plist', jit = 'entitlements.mac.inherit.plist', mic = 'entitlements.mac.helper.plist'
  assert.deepEqual(['', 'MacOS/Maero'].map(f), [main, main])
  assert.deepEqual(['Frameworks/Maero Helper.app', 'Frameworks/Maero Helper (GPU).app/Contents/MacOS/Maero Helper (GPU)'].map(f), [jit, jit])
  assert.deepEqual(['Resources/helpers/Voice.app', 'Resources/helpers/Voice.app/Contents/MacOS/appleasr'].map(f), [mic, mic])
  for (const p of ['Frameworks/Electron Framework.framework', 'Frameworks/Squirrel.framework/Versions/A/Resources/ShipIt', 'Resources/helpers/koasr', 'Resources/helpers/tinyasr', 'Resources/app.asar.unpacked/node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper', 'Resources/app.asar.unpacked/node_modules/sherpa-onnx-darwin-arm64/libonnxruntime.dylib']) assert.equal(f(p), null, p)
  const o = withEntitlements({ app, optionsForFile: () => ({ entitlements: 'x', timestamp: 't' }) }).optionsForFile(join(app, 'Contents/x.dylib'))
  assert.deepEqual(o, { entitlements: [], hardenedRuntime: true, timestamp: 't' })
  assert.match(read('build/sign-mac.cjs'), /\.signAsync\(/, 'sign은 서명이 끝나기를 기다리지 않는다')
  for (const p of [main, jit, mic]) assert.doesNotMatch(read(`build/${p}`), /disable-library-validation|unsigned-executable-memory|get-task-allow|dyld-environment/)
})

test('공증 스크립트: --send 없이는 보내지 않고, 배포용 서명이 아닌 앱은 거부한다', () => {
  const src = read('scripts/notarize-mac.mjs')
  assert.ok(src.indexOf('if (!send)') > 0 && src.indexOf('if (!send)') < src.indexOf("'notarytool', 'submit'"))
  const r = spawnSync(process.execPath, ['scripts/notarize-mac.mjs', '/bin/ls', '--out=/nonexistent-maero-out', '--send'], { cwd: root, encoding: 'utf8', timeout: 20_000 })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /보낼 수 없습니다/)
})
