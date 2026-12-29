'use strict'
// 값을 AI에게 보이지 않고 마에로의 카드(맥 창·폰)로만 보여 준다.
//   명령 | maero-show "제목"
//   maero-show "제목" -- 명령 인자…
//   maero-show --secret 변수명
//   maero-show --pair
// 표준 출력에는 상태만 적는다. 받은 출력, 명령의 표준 오류, 오류에 섞인 글은 어디에도 적지 않는다.
// 명령은 이 셸의 권한으로 돈다. bin/maero-show가 이 파일을 띄운다. 받는 쪽은 src/main/show-server.ts.
const { spawn, execFileSync } = require('node:child_process')
const { createHash, randomBytes } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')

// 앱 실행 파일을 Node로 쓰려고 켠 값이다. 사용자의 명령에는 넘기지 않는다
delete process.env.ELECTRON_RUN_AS_NODE

const MAX = 64 * 1024
const HOME = process.env.MAERO_SHOW_HOME || path.join(os.homedir(), 'Library', 'Application Support', 'Maero')
const SOCK = path.join(HOME, 'run', 'show-card.sock')
const PIPES = path.join(os.tmpdir(), `maero-show-${createHash('sha1').update(HOME).digest('hex').slice(0, 8)}`)
const USAGE = '쓰는 법: 명령 | maero-show "제목"   또는   maero-show "제목" -- 명령 인자…   또는   maero-show --secret 변수명   또는   maero-show --pair'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const finish = (text, code) => process.stdout.write(text + '\n', () => process.exit(code))

/** 한도까지만 모으고 나머지는 흘려보낸다 */
function collect(stream) {
  const c = { parts: [], size: 0, cut: false }
  stream.on('data', (b) => {
    const room = MAX - c.size
    if (b.length > room) c.cut = true
    if (room > 0) c.parts.push(b.subarray(0, room))
    c.size += Math.min(b.length, Math.max(0, room))
  })
  stream.on('error', () => {})
  return c
}
const b64 = (c) => Buffer.concat(c.parts).toString('base64')

function run(cmd) {
  return new Promise((resolve) => {
    const p = spawn(cmd[0], cmd.slice(1), { stdio: ['inherit', 'pipe', 'pipe'] })
    const out = collect(p.stdout)
    const err = collect(p.stderr)
    for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, () => (p.kill(s), process.exit(1)))
    p.on('error', () => resolve({ out, err, exit: 127 }))
    p.on('close', (code, sig) => resolve({ out, err, exit: code ?? 128 + (os.constants.signals[sig] || 0) }))
  })
}

function bySocket(line) {
  return new Promise((resolve, reject) => {
    let got = ''
    const s = net.connect(SOCK, () => s.write(line))
    s.setEncoding('utf8')
    s.on('data', (d) => (got += d))
    s.on('error', reject)
    s.on('close', () => resolve(got))
  })
}

/** 샌드박스가 소켓을 막을 때: 이름 있는 파이프 둘. 내용은 디스크에 남지 않는다 */
async function byPipe(line) {
  const st = fs.lstatSync(PIPES)
  if (!st.isDirectory() || st.uid !== process.getuid()) throw new Error('pipes')
  const base = path.join(PIPES, randomBytes(12).toString('hex'))
  const made = [`${base}.out`, `${base}.tmp`, `${base}.in`]
  const clean = () => made.forEach((f) => fs.rmSync(f, { force: true }))
  process.on('exit', clean)
  const RW = fs.constants.O_RDWR | fs.constants.O_NONBLOCK
  execFileSync('/usr/bin/mkfifo', ['-m', '600', made[0], made[1]], { stdio: 'ignore' })
  const back = fs.openSync(made[0], RW)
  const to = fs.openSync(made[1], RW)
  fs.renameSync(made[1], made[2])
  const buf = Buffer.from(line)
  const tryIt = (fn) => {
    try {
      return fn()
    } catch (e) {
      if (e.code === 'EAGAIN') return 0
      throw e
    }
  }
  for (let off = 0, until = Date.now() + 10_000; off < buf.length; ) {
    const n = tryIt(() => fs.writeSync(to, buf, off))
    off += n
    if (n) continue
    if (Date.now() > until) throw new Error('pipes')
    await sleep(10)
  }
  // 앱이 가져가면 파일을 지운다
  for (const until = Date.now() + 5000; fs.existsSync(made[2]); await sleep(20)) if (Date.now() > until) throw new Error('pipes')
  let got = ''
  const b = Buffer.alloc(4096)
  for (const until = Date.now() + 150_000; !got.endsWith('\n') && Date.now() < until; ) {
    const n = tryIt(() => fs.readSync(back, b))
    if (n) got += b.toString('utf8', 0, n)
    else await sleep(50)
  }
  return got
}

async function ask(o) {
  const line = JSON.stringify(o) + '\n'
  let got = ''
  try {
    got = await bySocket(line).catch((e) => (e.code === 'EPERM' || e.code === 'EACCES' ? byPipe(line) : ''))
    const r = JSON.parse(got)
    return { ok: r.ok === true, text: String(r.text) }
  } catch {
    return { ok: false, text: '실패: 마에로에 연결하지 못해 카드를 띄우지 않았습니다. 값은 출력하지 않았습니다.' }
  }
}

async function main() {
  const a = process.argv.slice(2)
  if (a[0] === '--pair' && a.length === 1) {
    const r = await ask({ op: 'pair' })
    return finish(r.text, r.ok ? 0 : 3)
  }
  if (a[0] === '--secret' && a.length === 2) {
    const r = await ask({ op: 'secret', name: a[1] })
    return finish(r.text, r.ok ? 0 : 3)
  }
  const [title, dash, ...cmd] = a
  const piped = a.length === 1 && !process.stdin.isTTY
  if (!title || title.startsWith('--') || !(piped || (dash === '--' && cmd.length))) return finish(USAGE, 2)
  let got
  if (piped) {
    const out = collect(process.stdin)
    await new Promise((r) => (process.stdin.on('end', r), process.stdin.on('error', r)))
    got = { out, err: { parts: [], cut: false }, exit: 0 }
  } else got = await run(cmd)
  const r = await ask({ op: 'output', title, cmd: cmd.join(' '), out: b64(got.out), outCut: got.out.cut, err: b64(got.err), errCut: got.err.cut, exit: got.exit })
  const bad = got.exit ? `명령 실패(종료 코드 ${got.exit}). ` : ''
  finish(bad + r.text, got.exit || (r.ok ? 0 : 3))
}

// 어떤 오류에도 받은 내용을 적지 않는다
process.on('uncaughtException', () => process.exit(1))
main().catch(() => process.exit(1))
