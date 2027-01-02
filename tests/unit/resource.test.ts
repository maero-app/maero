// 맥 자원 보기: 명령 출력 해석, CPU 차이, 대화에 더하기, 재는 간격, 폰의 길. 가짜 시계와 가짜 출력만 쓴다
import './helpers/tmp-home'
import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { WebSocket } from 'ws'
import { appPath, cleanName, cpuPercent, cpuTimes, parsePs, parseSysctl, parseTime, parseTop, parseVmStat, procCpu } from '../../src/main/resource/parse'
import { share, type Proc } from '../../src/main/resource/share'
import { BAR_MS, OPEN_MS, PHONE_LEASE_MS, ResourceService, type ResourceDeps } from '../../src/main/resource/service'
import { macProbe, topReader } from '../../src/main/resource/probe'
import { procTags, tagProc } from '../../src/main/proc-tags'
import { formatCpu, formatDisk, formatMem, type ResourceSnapshot } from '../../src/shared/resource'
import { LockGate } from '../../src/main/remote/lock'
import { DeviceStore } from '../../src/main/remote/devices'
import { RemoteServer } from '../../src/main/remote/server'
import { makeCall, type RemoteBackend } from '../../src/main/remote/service'
import { WidgetTokenStore } from '../../src/main/remote/widget'
import type { ChatInfo } from '../../src/shared/types'
import { TMP_HOME } from './helpers/tmp-home'
import { freePort, openServer } from './helpers/port'

const GB = 1024 ** 3
const VM = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                               10000.
Pages wired down:                        100000.
Pages purgeable:                          10000.
"Translation faults":                1234567890.
File-backed pages:                       500000.
Anonymous pages:                         400000.
Pages stored in compressor:              900000.
Pages occupied by compressor:             50000.
`
const SYS = `kern.memorystatus_vm_pressure_level: 1
vm.swapusage: total = 2048.00M  used = 512.50M  free = 1535.50M  (encrypted)
hw.memsize: 34359738368
hw.memsize_usable: 33743880192
`
const top = (rows: string) => `Processes: 3 total\n2026/12/28 19:06:01\nLoad Avg: 1.0, 2.0, 3.0\nPhysMem: 29G used.\n\nPID    MEM    COMMAND\n${rows}\n`

test('메모리: 앱 메모리 + 와이어드 + 압축. 줄이 빠지거나 실패하면 0이 아니라 모름이다', () => {
  assert.equal(parseVmStat(VM), (400000 - 10000 + 100000 + 50000) * 16384)
  assert.equal(parseVmStat(''), null)
  assert.equal(parseVmStat('vm_stat: command not found'), null)
  assert.equal(parseVmStat(VM.replace(/Pages occupied.*\n/, '')), null)
  assert.equal(parseVmStat(VM.replace('100000.', 'abc')), null)
  assert.equal(parseVmStat(VM.replace(/\(page size.*\)/, '')), null)
})

test('압박·스왑: 이름 붙은 줄만 읽고, 모르는 값은 비운다', () => {
  assert.deepEqual(parseSysctl(SYS), { pressure: 'normal', swap: { total: 2 * GB, used: 512.5 * 1024 ** 2 }, reserved: 615858176 })
  assert.equal(parseSysctl(SYS.replace('level: 1', 'level: 2')).pressure, 'warn')
  assert.equal(parseSysctl(SYS.replace('level: 1', 'level: 4')).pressure, 'critical')
  assert.equal(parseSysctl(SYS.replace('level: 1', 'level: 9')).pressure, null)
  assert.deepEqual(parseSysctl(''), { pressure: null, swap: null, reserved: 0 })
  assert.equal(parseSysctl(SYS.replace(/hw.memsize_usable.*\n/, '')).reserved, 0)
})

test('CPU: 두 시점의 차이만. 전체 코어가 100이고, 비교할 수 없으면 모름이다', () => {
  const core = (user: number, idle: number) => ({ times: { user, nice: 0, sys: 0, irq: 0, idle } })
  const a = cpuTimes([core(1000, 1000), core(0, 2000)])
  const b = cpuTimes([core(1100, 1000), core(0, 2100)])
  assert.equal(cpuPercent(a, b), 50, '두 코어 가운데 하나만 바쁘면 50')
  assert.equal(cpuPercent(null, b), null)
  assert.equal(cpuPercent(a, a), null)
  assert.equal(cpuPercent(b, a), null)
  assert.equal(cpuTimes([]), null)
})

test('프로세스 CPU: 새 프로세스와 번호를 다시 쓴 프로세스도 이 구간의 것만 센다', () => {
  assert.deepEqual([parseTime('1:02.50'), parseTime('123:45.67'), parseTime('1:02:03'), parseTime('2-01:00:00'), parseTime('x'), parseTime('')], [62.5, 7425.67, 3723, 176400, null, null])
  const rows = parsePs('  10     1   0:12.00 /usr/bin/a\n  11    10   0:01.00 b c\n이상한 줄\n  12 1 -- z\n  13    10   0:00.50 d\n')!
  assert.deepEqual(rows.map((r) => [r.pid, r.ppid, r.time]), [[10, 1, 12], [11, 10, 1], [13, 10, 0.5]])
  const c = procCpu(new Map([[10, 6], [11, 50]]), rows, 3, 4)
  assert.deepEqual([...c], [[10, 50], [11, (1 / 3 / 4) * 100], [13, (0.5 / 3 / 4) * 100]])
  assert.equal(procCpu(new Map(), rows, 0, 4).size, 0)
  assert.equal(parsePs(''), null)
  assert.equal(parsePs('ps: illegal option'), null)
})

test('top: 줄어듦·늘어남 표시와 빈칸 든 이름을 읽고, 머리줄이 없으면 버린다', () => {
  const r = parseTop(top('123    176M+  Google Chrome He \n45     57K-   zsh\n6*     1.5G   x\n7      N/A    y'))!
  assert.deepEqual(r.get(123), { mem: 176 * 1024 ** 2, name: 'Google Chrome He' })
  assert.deepEqual([r.get(45)?.mem, r.get(6)?.mem, r.get(7)?.mem], [57 * 1024, 1.5 * GB, null])
  assert.equal(r.size, 4, '날짜 줄은 프로세스가 아니다')
  assert.equal(parseTop(''), null)
  assert.equal(parseTop('Processes: 3 total\n2026/12/28 19:06:01\n'), null)
})

test('앱 이름: 가장 바깥 .app만. 화면을 흔드는 글자는 뺀다', () => {
  assert.equal(appPath('/Applications/A B.app/Contents/Frameworks/H.app/Contents/MacOS/H'), '/Applications/A B.app')
  assert.equal(appPath('node --token=x /a.app/Contents/b'), null)
  assert.equal(appPath('/usr/bin/a'), null)
  assert.equal(cleanName('a\u202eb\n' + 'x'.repeat(99)).length, 40)
})

test('글 형식: 메모리는 1024, 디스크는 1000 단위', () => {
  assert.deepEqual([formatMem(22 * GB), formatMem(300 * 1024 ** 2), formatMem(0), formatDisk(494e9), formatDisk(12.34e9)], ['22.0GB', '300MB', '0MB', '494GB', '12.3GB'])
  assert.deepEqual([formatCpu(0), formatCpu(0.04), formatCpu(3.14), formatCpu(9.97), formatCpu(100)], ['0%', '<0.1%', '3.1%', '10%', '100%'])
})

const chat = (o: Partial<ChatInfo>): ChatInfo => ({ id: 'x', agent: 'claude', profile: 'default', cwd: '/Users/x/비밀폴더', title: 't', role: 'chat', status: 'idle', rulesInjected: 'RULES', commandLine: 'claude --token=비밀', sessionId: 'sid', ...o })
const CHATS = [chat({ id: 'o', title: '지휘자', role: 'orchestrator' }), chat({ id: 'w', title: '작업자', role: 'worker', parentId: 'o', status: 'running' }), chat({ id: 'z', title: '쉬는 대화' })]
const p = (pid: number, ppid: number, cpu: number | null, mem: number | null, app: string | null = null, name: string | null = 'x'): Proc => ({ pid, ppid, cpu, mem, app, name })

test('대화의 CLI가 띄운 자식과 손자는 그 대화에, 나머지 마에로 프로세스는 앱에 더한다', () => {
  const d = share({
    procs: [p(1, 0, 1, 10, null, 'launchd'), p(100, 1, 2, 100, 'Maero'), p(101, 100, 3, 50, 'Maero'), p(200, 100, 5, 20), p(201, 200, 20, 30), p(202, 201, 10, 5), p(300, 100, 1, 1), p(400, 100, 4, 7), p(500, 1, 6, 8, 'ego lite'), p(501, 500, 1, 2, 'ego lite'), p(600, 1, 9, 900, 'Safari'), p(601, 1, 1, 100, 'Safari'), p(700, 701, 0, 1, null, 'a'), p(701, 700, 0, 1, null, 'a')],
    self: 100, chatPids: [{ id: 'w', pid: 200 }, { id: 'o', pid: 300 }], tags: new Map([[400, 'voice' as const]]), chats: CHATS, totalMem: 1000, measuring: false
  })
  assert.deepEqual(d.chats.map((c) => [c.id, c.cpu, c.mem, c.parentTitle]), [['w', 35, 55, '지휘자'], ['o', 1, 1, undefined]], '프로세스가 없는 대화는 나오지 않는다')
  assert.deepEqual(d.parts, [{ kind: 'app', cpu: 5, mem: 150 }, { kind: 'browser', cpu: 7, mem: 10 }, { kind: 'voice', cpu: 4, mem: 7 }])
  assert.deepEqual(d.maero, { cpu: 52, mem: 223 })
  assert.deepEqual(d.others[0], { name: 'Safari', cpu: 10, mem: 1000 })
})

test('재지 못한 값은 0이 아니라 모름으로 남는다', () => {
  const d = share({ procs: [p(100, 1, null, null), p(200, 1, null, 5, 'A')], self: 100, chatPids: [], tags: new Map(), chats: [], totalMem: 1000, measuring: true })
  assert.deepEqual(d.maero, { cpu: null, mem: null })
  assert.deepEqual(d.others, [{ name: 'A', cpu: null, mem: 5 }])
})

test('도우미 꼬리표는 프로세스가 끝나면 지워진다', () => {
  let end = () => {}
  tagProc({ pid: 77, once: (_e, cb) => (end = cb) }, 'voice')
  assert.equal(procTags().get(77), 'voice')
  end()
  assert.equal(procTags().has(77), false)
  tagProc({ pid: undefined }, 'voice')
  assert.equal(procTags().size, 0)
})

function rig(t: TestContext, o: Partial<ResourceDeps> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 })
  const n = { sys: 0, ps: 0, top: 0, topEnd: 0, emit: [] as ResourceSnapshot[], gone: () => {} }
  const view = { shown: true }
  let tick = 0
  const s = new ResourceService({
    now: () => Date.now(),
    cpus: () => [{ times: { user: (tick += 100), nice: 0, sys: 0, irq: 0, idle: tick * 3 } }],
    totalMem: 32 * GB,
    vmStat: async () => (n.sys++, VM),
    sysctl: async () => SYS,
    ps: async () => (n.ps++, `100 1 0:0${n.ps % 10}.00 /Applications/M.app/Contents/MacOS/M\n200 100 0:0${n.ps % 10}.00 claude --token=비밀값 /Users/x/비밀폴더\n300 1 0:01.00 npm exec --key=비밀값\n301 1 0:01.00 /비밀값.app/Contents/x\n302 1 0:01.00 /usr/libexec/com.apple.LongServiceName\n303 1 0:01.00 /tmp/com.apple.LongServ --비밀값\n`),
    top: (rows, gone) => { n.top++; n.gone = gone; queueMicrotask(() => rows(parseTop(top('100 10M M\n200 20M 2.1.0\n300 30M node\n301 5M sh\n302 4M com.apple.LongSe\n303 3M com.apple.LongSe'))!)); return () => void n.topEnd++ },
    disk: async () => ({ free: 100e9, total: 500e9 }),
    exists: (x) => x === '/Applications/M.app' || x === '/usr/libexec/com.apple.LongServiceName',
    shown: () => view.shown,
    self: 100, chats: () => CHATS, chatPids: () => [{ id: 'w', pid: 200 }], tags: () => new Map(),
    emit: (x) => void n.emit.push(x),
    ...o
  })
  const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  const go = async (ms: number) => { for (let at = 0; at < ms; at += 500) { t.mock.timers.tick(Math.min(500, ms - at)); await flush() } }
  return { s, n, view, go, flush }
}

test('간격: 닫혀 있으면 10초마다 전체만, 열면 3초마다 프로세스까지, 가려지면 멈춘다', async (t) => {
  const { s, n, view, go } = rig(t)
  assert.ok(BAR_MS >= 10_000 && OPEN_MS >= 2000 && OPEN_MS <= 3000)
  await go(60_000)
  assert.equal(n.sys, 0, '아무도 보지 않으면 재지 않는다')
  s.watch('bar')
  await go(2000)
  assert.equal(n.sys, 2, 'CPU를 구하려고 처음에만 곧 한 번 더 잰다')
  assert.equal(n.emit[0].cpu, null)
  assert.equal(n.emit[0].measuring, true)
  assert.equal(n.emit[1].cpu, 25)
  await go(60_000)
  assert.equal(n.sys, 8)
  assert.deepEqual([n.ps, n.top], [0, 0], '닫혀 있으면 프로세스를 읽지 않는다')
  s.watch('open')
  const at = n.sys
  await go(30_000)
  assert.ok(n.sys - at >= 9 && n.sys - at <= 12, String(n.sys - at))
  assert.equal(n.top, 1, 'top은 하나만 띄운다')
  s.watch('bar')
  assert.equal(n.topEnd, 1, '닫으면 top을 끈다')
  view.shown = false
  s.refresh()
  const hid = [n.sys, n.ps]
  await go(120_000)
  assert.deepEqual([n.sys, n.ps], hid, '창이 숨으면 멈춘다')
  view.shown = true
  s.watch('off')
  await go(60_000)
  assert.deepEqual([n.sys, n.ps], hid, '창이 가려져도 멈춘다')
  s.watch('open')
  await go(3000)
  s.stop()
  assert.equal(n.topEnd, n.top)
  const end = n.sys
  await go(60_000)
  assert.equal(n.sys, end)
})

test('폰: 묻는 동안만 자세히 재고, 묻지 않으면 멈춘다. 맥과 함께 봐도 한 번만 잰다', async (t) => {
  const { s, n, view, go } = rig(t)
  view.shown = false
  const [a, b] = await Promise.all([s.phone(), s.phone()])
  assert.equal(a, b)
  assert.equal(n.sys, 1, '겹친 요청은 측정 하나를 나눈다')
  assert.equal(n.emit.length, 0, '보이지 않는 창에는 보내지 않는다')
  for (let i = 0; i < 5; i++) { await go(3000); await s.phone() }
  assert.ok(n.sys <= 8, String(n.sys))
  await go(PHONE_LEASE_MS + 5000)
  assert.equal(s.mode, 'off')
  assert.equal(n.topEnd, 1)
  const end = n.sys
  await go(60_000)
  assert.equal(n.sys, end)
  view.shown = true
  s.watch('open')
  await go(10_000)
  const both = n.sys
  for (let i = 0; i < 10; i++) { await go(3000); await s.phone() }
  assert.ok(n.sys - both <= 11, String(n.sys - both))
  s.stop()
})

test('측정이 실패하면 그 값만 비고, top이 죽어도 이어 간다', async (t) => {
  const { s, n, go } = rig(t, { vmStat: async () => '', sysctl: async () => '', disk: async () => { throw new Error('x') } })
  s.watch('open')
  await go(4000)
  let x = s.get()!
  assert.deepEqual([x.mem.used, x.mem.pressure, x.swap, x.disk], [null, null, null, null])
  assert.equal(x.cpu, 25)
  n.gone()
  await go(6000)
  x = s.get()!
  assert.equal(n.top, 1, '죽은 top을 되풀이해 띄우지 않는다')
  assert.equal(x.detail!.maero.mem, null)
  assert.notEqual(x.detail!.maero.cpu, null)
  s.stop()
  const bad = new ResourceService({ ...macProbe(), top: (_r, gone) => (gone(), () => {}), ps: async () => '', shown: () => true, self: 1, chats: () => [], chatPids: () => [], tags: () => new Map(), emit() {} })
  t.mock.timers.reset()
  assert.equal((await bad.phone()).detail, null)
  bad.stop()
})

test('바쁜 맥: top이 늦으면 모름이 아니라 재는 중이고, 온 뒤에 채운다. 끝내 안 오면 그만 기다린다', async (t) => {
  let give = () => {}
  const { s, n, go } = rig(t, { top: (rows) => { give = () => rows(parseTop(top('100 10M M\n200 20M x'))!); return () => {} } })
  s.watch('open')
  await go(6000)
  let d = s.get()!.detail!
  assert.deepEqual([d.maero.mem, d.measuring], [null, true])
  assert.notEqual(d.maero.cpu, null)
  give()
  await go(1500)
  d = s.get()!.detail!
  assert.deepEqual([d.maero.mem, d.measuring], [30 * 1024 ** 2, false])
  s.watch('off')
  s.watch('open')
  await go(40_000)
  assert.equal(s.get()!.detail!.measuring, false)
  const was = n.ps
  await go(30_000)
  assert.ok(n.ps - was <= 11, '포기한 뒤에는 보통 간격이다')
  s.stop()
})

test('top 출력이 여러 조각으로 갈라져 와도 다 온 뒤에 한 번만 넘긴다', () => {
  const one = top('1 10M a\n2 20M b\n3 30M c')
  for (const size of [1, 7, 60, 10_000]) {
    const got: number[][] = []
    const feed = topReader((r) => got.push([...r.keys()]))
    const all = one + one.replace('Processes: 3', 'Processes: 9') + one
    for (let i = 0; i < all.length; i += size) feed(all.slice(i, i + size))
    assert.deepEqual(got, [[1, 2, 3], [1, 2, 3], [1, 2, 3]], `조각 ${size}`)
  }
  const got: unknown[] = []
  const feed = topReader((r) => got.push(r))
  feed(one.slice(0, one.indexOf('3 30M')))
  assert.equal(got.length, 0, '덜 온 것은 넘기지 않는다')
})

test('값에는 이름과 숫자뿐이다: 인자·경로·폴더·프로세스 번호가 없다', async (t) => {
  const { s, go } = rig(t)
  s.watch('open')
  await go(5000)
  const x = await s.phone()
  s.stop()
  const j = JSON.stringify(x)
  for (const bad of ['비밀', 'token', '--', '/Applications', '/Users', 'RULES', 'commandLine', 'cwd', 'pid', 'npm exec']) assert.ok(!j.includes(bad), bad)
  assert.deepEqual(x.detail!.others.map((o) => o.name).sort(), ['com.apple.LongSe', 'com.apple.LongServiceName', 'node', 'sh'], '꾸민 이름 대신 커널이 아는 실행 파일 이름')
  assert.equal(x.detail!.chats[0].title, '작업자')
})

test('진짜 명령: 인자에 든 비밀값은 결과에 나오지 않는다', { skip: process.platform !== 'darwin', timeout: 40_000 }, async () => {
  const secret = 'zq9secret' + Date.now()
  const kid = spawn('/bin/bash', ['-c', `exec -a "fake --token=${secret}" /bin/sleep 20`], { env: { ...process.env, ZQ9: secret }, stdio: 'ignore' })
  const s = new ResourceService({ ...macProbe(), shown: () => false, self: process.pid, chats: () => CHATS, chatPids: () => [{ id: 'w', pid: kid.pid! }], tags: () => new Map(), emit() {} })
  try {
    await new Promise((r) => setTimeout(r, 300))
    // 맥이 바쁘면 top의 첫 값이 늦다: 다 쟀다고 할 때까지 묻는다
    let x = await s.phone()
    while (!x.detail || x.detail.measuring) {
      await new Promise((r) => setTimeout(r, 100))
      x = await s.phone()
    }
    assert.ok(x.mem.used! > GB && x.mem.used! <= x.mem.total)
    assert.ok(x.detail!.maero.mem! > 0)
    assert.deepEqual(x.detail!.chats.map((c) => c.id), ['w'])
    assert.ok(!JSON.stringify(x).includes(secret))
  } finally {
    s.stop()
    kid.kill()
  }
})

test('명령은 정해 둔 것만: ps는 comm만 읽고 인자·환경 변수를 묻지 않는다', () => {
  const src = readFileSync(join(process.env.INIT_CWD ?? process.cwd(), 'src/main/resource/probe.ts'), 'utf8')
  assert.deepEqual(src.match(/'\/(usr\/)?s?bin\/[^':]+'/g), ["'/usr/bin/top'", "'/usr/bin/vm_stat'", "'/usr/sbin/sysctl'", "'/bin/ps'"])
  assert.ok(src.includes("['-axo', 'pid=,ppid=,time=,comm=']"))
  assert.ok(!/shell:|\bexec\(/.test(src))
})

const TOKEN = 'ab'.repeat(32)
test('폰: 인증한 폰만 읽는다. 인증 안 된 폰과 위젯 토큰은 거절하고, 인자도 받지 않는다', async () => {
  let asked = 0
  const backend = { chatList: () => [], resource: async () => (asked++, { at: 1 }) } as unknown as RemoteBackend
  const call = makeCall(backend)
  await assert.rejects(async () => call('resource.get', ['x']), /bad argument/)
  await assert.rejects(async () => makeCall({ chatList: () => [] } as unknown as RemoteBackend)('resource.get', []), /not allowed/)
  for (const m of ['resource.watch', 'resource.kill', 'resource.stop']) await assert.rejects(async () => call(m, []))
  const gate = new LockGate({ chatList: () => [], permPending: () => [] })
  assert.throws(() => gate.check('resource.get'), /잠겨/)

  const port = freePort()
  const store = new WidgetTokenStore(join(TMP_HOME, 'res-w.json'))
  const srv = new RemoteServer({
    port, token: () => TOKEN, call, devices: new DeviceStore(join(TMP_HOME, 'res-d.json')), listAddrs: () => [{ address: '127.0.0.1', kind: 'tailscale', iface: 'lo0' }], isPeerAllowed: () => true, selfPeer: async () => 'other',
    widget: { tokens: store, summary: () => ({}) as never, issue: (n, d) => ({ ...store.add(n, d), urls: [] }), list: () => store.list(), revoke: (id) => store.revoke(id) }
  })
  await openServer(srv)
  const Origin = `http://127.0.0.1:${port}`
  const open = (headers: Record<string, string>) => new Promise<WebSocket | number>((ok) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin, ...headers } })
    ws.on('open', () => ok(ws)).on('unexpected-response', (_q, r) => ok(r.statusCode ?? 0)).on('error', () => {})
  })
  try {
    const { token } = store.add('위젯')
    assert.equal(await open({}), 401)
    assert.equal(await open({ Authorization: `Bearer ${'cd'.repeat(32)}` }), 401)
    assert.equal(await open({ Authorization: `Bearer ${token}` }), 403)
    assert.equal(asked, 0)
    const ws = (await open({ Authorization: `Bearer ${TOKEN}` })) as WebSocket
    const r = await new Promise<{ r?: unknown }>((ok) => { ws.on('message', (d) => { const m = JSON.parse(String(d)); if (m.id === 1) ok(m) }); ws.send(JSON.stringify({ id: 1, m: 'resource.get', a: [] })) })
    assert.deepEqual(r.r, { at: 1 })
    assert.equal(asked, 1)
    ws.terminate()
  } finally {
    await srv.stop()
  }
})
