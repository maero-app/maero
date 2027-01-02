import { spawn, type ChildProcess } from 'node:child_process'
import { APP_NAME_EN } from '@shared/app-name'
import { createServer, type Server, type Socket } from 'node:net'
import { chmodSync, existsSync, renameSync, rmSync, statSync, unlinkSync } from 'node:fs'
import { basename, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { DATA_DIR, ensureDir } from './paths'
import { baseEnv } from './env'
import { TabClosedError, UserControlError, type AgentTab, type AgentTabInfo, type TabProvider } from './agent-tab'
import { MAX_DOWNLOAD_BYTES, downloadDir, downloadPath, quarantine } from './browser-files'
import { formatSize } from '@shared/attachments'
import { egoBin } from './ego-bin'
import { tagProc } from './proc-tags'

/**
 * ego lite 백엔드 (설정 browserEngine='ego'. 기본은 내장 브라우저이고, 사용자가 고를 때만 쓴다).
 * ego lite는 MCP가 아니라 `ego-browser nodejs` 스크립트로 조작한다. 스크립트 한 번(round)마다 프로세스를 띄우면
 * 호출당 수백 ms가 들므로, 오래 사는 작업 스크립트(WORKER) 하나를 띄워 IDE의 유닉스 소켓에 붙게 하고
 * 그 위로 CDP 명령을 줄 단위 JSON으로 주고받는다 (명령당 수 ms).
 * - 에이전트(대화)마다 ego lite TaskSpace 하나("<대화 제목> · 앱 이름")와 그 안의 Page 하나를 쓴다.
 *   사용자는 ego lite 창에서 에이전트의 작업을 보고, 직접 넘겨받을 수 있다.
 * - 스냅샷·diff·비밀번호 칸 거부·<page-data> 감싸기는 browser-agent.ts가 백엔드와 상관없이 똑같이 처리한다.
 * - 대화상자는 여기서 답하고(alert 닫음, confirm 취소), 내려받기는 IDE 폴더로 옮기고, 스스로 닫힌 팝업 뒤에는 원래 탭으로 돌아온다.
 * - 사용자가 넘겨받은 공간은 되가져오지 않고 돌려줄 때까지 기다린다.
 * - 10분 동안 쓰지 않은 TaskSpace는 finish로 닫는다. IDE가 끝날 때도 닫는다.
 */

const IDLE_MS = 10 * 60_000
const CALL_MS = 30_000
const GOTO_MS = 45_000
const HELLO_MS = 20_000

/** ego lite 안에서 도는 작업 스크립트. __SOCK__·__TOKEN__ 자리에 값을 넣는다 (JSON 문자열) */
const WORKER = String.raw`
const net = await import('node:net')
const readline = await import('node:readline')
const spaces = new Map()
const conn = net.connect(__SOCK__)
const send = (x) => conn.write(JSON.stringify(x) + '\n')
send({ hello: __TOKEN__ })

async function open(name) {
  let s = spaces.get(name)
  if (s) return s
  const entry = (await listTaskSpaces()).find((x) => x.name === name)
  // 사용자가 넘겨받은 공간은 되가져오지 않는다. 돌려줄 때까지 기다린다 (waitControl)
  if (entry && entry.ownership === 'agentDelegatedToUser') throw new Error('EGO_USER_CONTROL')
  const task = !entry
    ? await createTaskSpace(name)
    : entry.ownership === 'user'
      ? await claimTaskSpace(name)
      : await useTaskSpace(name)
  const tabs = await task.tabs()
  const mine = tabs.filter((t) => t.label && t.openedBy !== 'unknown')
  let cur = mine.length ? mine[mine.length - 1].label : null
  if (!cur) cur = (await task.newPage()).label
  s = { task, cur, known: new Set(tabs.map((t) => t.label).filter(Boolean)), parent: new Map(), notes: [], files: [], armed: new Set(), loading: 0, expect: null, leave: false }
  spaces.set(name, s)
  const page = task.page(cur)
  const url = await page.url()
  if (!url || /^chrome:/i.test(url)) await page.goto('about:blank')
  return s
}

// 사용자가 이 공간을 넘겨받은 상태의 오류인가 (ego lite 0.6의 문구: "Control of this task space is with the user, …")
const heldBy = (e) => /Control of this task space is with the user|agentDelegatedToUser|EGO_USER_CONTROL/.test(String((e && e.code) || '') + ' ' + String((e && e.message) || e))

const ownTabs = async (s) => (await s.task.tabs()).filter((t) => t.label && t.openedBy !== 'unknown')

/** 보던 탭이 닫혔으면(스스로 닫히는 로그인 창 등) 연 탭으로, 없으면 남은 탭이나 새 탭으로 돌아온다 */
async function alive(s) {
  try {
    await run(s, s.task.page(s.cur), (p) => p.cdp('Target.getTargetInfo'))
    return
  } catch (e) {
    if (heldBy(e)) throw e
  }
  const mine = await ownTabs(s)
  if (mine.some((t) => t.label === s.cur)) return
  await comeBack(s, mine)
}
/** 명령이 실패한 까닭이 보던 탭이 닫힌 것인가 (닫히는 중이면 목록에서 빠질 때까지 잠깐 기다린다) */
async function vanished(name) {
  const s = spaces.get(name)
  if (!s) return false
  const label = s.cur
  try { await s.task.page(label).cdp('Target.getTargetInfo'); return false } catch (e) { if (heldBy(e) || dialogOf(e)) return false }
  for (let i = 0; i < 10; i++) {
    if (!(await s.task.tabs()).some((t) => t.label === label)) return true
    await new Promise((r) => setTimeout(r, 50))
  }
  return false
}
async function comeBack(s, mine) {
  const up = s.parent.get(s.cur)
  const next = mine.find((t) => t.label === up) || mine[mine.length - 1]
  s.cur = next ? next.label : (await s.task.newPage()).label
  s.known.add(s.cur)
  s.notes.push('보던 탭이 닫혀 ' + (next ? '원래 탭으로 돌아옴' : '새 탭을 엶'))
}

// ── 대화상자 ──
// alert은 닫고, confirm·prompt는 기본으로 취소한다. IDE가 미리 알려 준 글(expect)과 똑같은 confirm만 한 번 확인을 누른다
const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 500)
function dialogOf(e) {
  if (e && e.dialog) return e.dialog
  const m = /JavaScript (\w+) dialog \("([\s\S]*)"\) is open/.exec(String((e && e.message) || ''))
  return m ? { type: m[1], message: m[2] } : null
}
async function answer(s, page, d) {
  const t = norm(d.message)
  const q = JSON.stringify(t)
  if (d.type === 'alert') {
    await page.acceptDialog()
    s.notes.push('알림창: ' + q + ' → 닫음')
  } else if (d.type === 'beforeunload') {
    if (s.leave) { s.leave = false; await page.acceptDialog(); return }
    await page.dismissDialog()
    s.notes.push('페이지가 나가기를 막아 그대로 머무름 (저장하지 않은 내용이 있을 수 있음). 버리고 나가려면 browser_navigate에 leave: true를 넣으세요')
  } else if (d.type === 'confirm') {
    const ok = s.expect !== null && s.expect === t
    s.expect = null
    if (ok) await page.acceptDialog()
    else await page.dismissDialog()
    s.notes.push('확인창: ' + q + (ok ? ' → 확인을 누름' : ' → 취소함. 확인을 누르려면 같은 버튼을 accept_dialog에 이 글을 그대로 넣어 다시 누르세요'))
  } else {
    await page.dismissDialog()
    s.notes.push('입력창: ' + q + ' → 취소함 (입력창은 지원하지 않음)')
  }
  if (s.notes.length > 20) s.notes.splice(0, s.notes.length - 20)
}
/** 1초 넘게 걸리는 명령은 탭이 닫혔는지 살피며 기다린다 (닫힌 Page에 보낸 명령은 15초쯤 답이 없을 때가 있다) */
async function untilShut(s, job) {
  const label = s.cur
  let over = false
  job.catch(() => {}).then(() => { over = true })
  const shut = (async () => {
    await new Promise((r) => setTimeout(r, 1000))
    while (!over) {
      const tabs = await s.task.tabs().catch(() => null)
      if (tabs && !over && !tabs.some((t) => t.label === label)) throw new Error('Page closed')
      await new Promise((r) => setTimeout(r, 500))
    }
    return job
  })()
  shut.catch(() => {})
  return Promise.race([job, shut])
}
/** 명령을 보내고, 대화상자가 막으면 규칙대로 답한 뒤 잇는다. 입력 이벤트는 이미 전달됐으므로 다시 보내지 않는다 */
async function run(s, page, fn, input) {
  for (let i = 0; ; i++) {
    try {
      return await untilShut(s, fn(page))
    } catch (e) {
      const d = i < 5 ? dialogOf(e) : null
      if (!d) throw e
      await answer(s, page, d)
      if (input && e.code === 'EGO_PAGE_DIALOG_OPENED') return {}
    }
  }
}

// ── 내려받기 ──
// 앱 설정은 건드리지 않고, 이 공간의 Page에서 시작된 내려받기만 IDE의 임시 폴더에 받는다. 이름 정하기·옮기기는 IDE가 한다
function arm(s, label) {
  if (s.armed.has(label)) return
  s.armed.add(label)
  ;(async () => {
    const page = s.task.page(label)
    for (;;) {
      const d = await page.waitForEvent('download', { timeout: 300000 })
      s.loading++
      const f = { name: d.suggestedFilename(), url: d.url(), tmp: __DLDIR__ + '/' + Date.now().toString(36) + Math.random().toString(36).slice(2) }
      d.saveAs(f.tmp).then(
        () => s.files.push(f),
        (e) => s.files.push({ name: f.name, url: f.url, error: String((e && e.message) || e).slice(0, 200) })
      ).finally(() => s.loading--)
    }
  })().catch(() => {}).finally(() => s.armed.delete(label))
}

// ── iframe(OOPIF) 대상 ──
// page.cdp는 sessionId를 받지 않는다. 그래서 iframe 대상에 비평탄(flatten:false) 세션을 붙이고
// Target.sendMessageToTarget으로 명령을 보낸 뒤, 응답(Target.receivedMessageFromTarget)을 page.events()에서 받는다.
// Page 라벨마다: 대상 id → 세션 id, 기다리는 응답, 이벤트 펌프 하나
const fstate = new Map()
function fs(label) {
  let f = fstate.get(label)
  if (!f) { f = { sess: new Map(), pending: new Map(), seq: 0, pumping: false }; fstate.set(label, f) }
  return f
}
async function pump(page, f) {
  if (f.pumping) return
  f.pumping = true
  try {
    while (f.pending.size) {
      let evs = []
      try { evs = (await page.events()) || [] } catch (e) {}
      for (const e of evs) {
        const p = e.params || {}
        if (e.method === 'Target.receivedMessageFromTarget') {
          let msg
          try { msg = JSON.parse(p.message) } catch (x) { continue }
          const w = msg && msg.id != null && f.pending.get(p.sessionId + ':' + msg.id)
          if (!w) continue
          f.pending.delete(p.sessionId + ':' + msg.id)
          clearTimeout(w.timer)
          if (msg.error) w.reject(new Error(msg.error.message || 'CDP 오류'))
          else w.resolve(msg.result)
        } else if (e.method === 'Target.detachedFromTarget') {
          for (const [t, sid] of f.sess) if (sid === p.sessionId || t === p.targetId) f.sess.delete(t)
          for (const [k, w] of f.pending) if (k.startsWith(p.sessionId + ':')) { f.pending.delete(k); clearTimeout(w.timer); w.reject(new Error('iframe 대상이 사라졌습니다')) }
        }
      }
      if (!evs.length) await new Promise((r) => setTimeout(r, 4))
    }
  } finally { f.pumping = false }
}
async function frameCdp(page, f, targetId, method, params, retry) {
  let sid = f.sess.get(targetId)
  if (!sid) {
    sid = (await page.cdp('Target.attachToTarget', { targetId, flatten: false })).sessionId
    f.sess.set(targetId, sid)
  }
  const id = ++f.seq
  const res = new Promise((resolve, reject) => {
    const timer = setTimeout(() => { f.pending.delete(sid + ':' + id); reject(new Error('iframe 응답 시간 초과: ' + method)) }, 20000)
    f.pending.set(sid + ':' + id, { resolve, reject, timer })
  })
  try {
    await page.cdp('Target.sendMessageToTarget', { sessionId: sid, message: JSON.stringify({ id, method, params: params || {} }) })
  } catch (e) {
    const w = f.pending.get(sid + ':' + id)
    if (w) { clearTimeout(w.timer); f.pending.delete(sid + ':' + id) }
    f.sess.delete(targetId)
    if (!retry) return frameCdp(page, f, targetId, method, params, true)
    throw e
  }
  void pump(page, f)
  return await res
}

async function handle(m) {
  if (m.op === 'finishAll') {
    for (const [name, s] of spaces) { try { await s.task.finish({ keep: [] }) } catch (e) {} spaces.delete(name) }
    return { ok: true }
  }
  if (m.op === 'finish') {
    const s = spaces.get(m.space)
    spaces.delete(m.space)
    if (s) await s.task.finish({ keep: [] })
    return { ok: true }
  }
  if (m.op === 'waitControl') {
    const until = Date.now() + m.ms
    for (;;) {
      const entry = (await listTaskSpaces()).find((x) => x.name === m.space)
      if (!entry || entry.ownership !== 'agentDelegatedToUser') { spaces.delete(m.space); return { ok: true } }
      if (Date.now() >= until) return { ok: false }
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
  const s = await open(m.space)
  if (m.op === 'open') { await alive(s); arm(s, s.cur); return { label: s.cur } }
  const page = s.task.page(s.cur)
  switch (m.op) {
    case 'cdp': return await run(s, page, (p) => p.cdp(m.method, m.params || {}), /^Input\./.test(m.method))
    case 'goto':
      s.leave = !!m.leave
      try { await run(s, page, (p) => p.goto(m.url, { timeout: m.timeout }), true) } catch (e) {
        if (heldBy(e)) throw e
        return { error: String(e && e.message || e) }
      } finally { s.leave = false }
      return { ok: true }
    case 'info': return await run(s, page, async (p) => ({ url: await p.url(), title: await p.title() }))
    case 'expect': s.expect = m.message === null ? null : norm(m.message); return { ok: true }
    case 'notes': {
      for (const until = Date.now() + 4000; s.loading > 0 && Date.now() < until; ) await new Promise((r) => setTimeout(r, 50))
      return { notes: s.notes.splice(0), files: s.files.splice(0), loading: s.loading }
    }
    case 'tabs': return { tabs: (await ownTabs(s)).map((t) => ({ id: t.label, title: String(t.title || ''), url: String(t.url || ''), current: t.label === s.cur })) }
    case 'select': {
      if (!(await ownTabs(s)).some((t) => t.label === m.tab)) return { ok: false }
      s.cur = m.tab
      arm(s, s.cur)
      return { ok: true, label: s.cur }
    }
    case 'close': {
      const mine = await ownTabs(s)
      if (!mine.some((t) => t.label === m.tab)) return { ok: false }
      await s.task.page(m.tab).close()
      if (s.cur === m.tab) await comeBack(s, mine.filter((t) => t.label !== m.tab))
      return { ok: true, label: s.cur }
    }
    case 'frames': {
      // 이 Page에 딸린 iframe 대상 (중첩 포함): parentId를 따라 Page 대상에서 내려간다
      const me = (await page.cdp('Target.getTargetInfo')).targetInfo.targetId
      const all = ((await s.task.cdp('Target.getTargets')).targetInfos || []).filter((t) => t.type === 'iframe')
      const mine = new Set([me])
      for (let grew = true; grew; ) { grew = false; for (const t of all) if (!mine.has(t.targetId) && mine.has(t.parentId)) { mine.add(t.targetId); grew = true } }
      mine.delete(me)
      return { ids: [...mine] }
    }
    case 'fcdp': return await frameCdp(page, fs(s.cur), m.target, m.method, m.params, false)
    case 'loading': {
      const r = await run(s, page, (p) => p.cdp('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true }))
      return { loading: r.result.value !== 'complete' }
    }
    case 'back': {
      const h = await run(s, page, (p) => p.cdp('Page.getNavigationHistory'))
      const blank = h.currentIndex === 1 && /^(about:blank|chrome:)/i.test(h.entries[0].url)
      if (h.currentIndex > 0 && !(blank && s.parent.has(s.cur))) await run(s, page, (p) => p.cdp('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id }), true)
      else if (s.parent.has(s.cur)) {
        // 기록이 없는 팝업: 닫고 연 탭으로 돌아간다
        const mine = await ownTabs(s)
        if (mine.some((t) => t.label === s.parent.get(s.cur))) { await page.close(); await comeBack(s, mine.filter((t) => t.label !== s.cur)) }
      }
      return { ok: true, label: s.cur }
    }
    case 'popup': {
      // 동작이 연 새 탭이 있으면 그 탭으로 옮긴다. 에이전트 탭은 3개까지만 남긴다
      const tabs = await s.task.tabs()
      const fresh = tabs.filter((t) => t.label && !s.known.has(t.label) && t.openedBy !== 'unknown')
      for (const t of tabs) if (t.label) s.known.add(t.label)
      if (!fresh.length) {
        if (tabs.some((t) => t.label === s.cur)) return { moved: null, label: s.cur }
        await comeBack(s, tabs.filter((t) => t.label && t.openedBy !== 'unknown'))
        return { moved: null, label: s.cur }
      }
      const next = fresh[fresh.length - 1]
      s.parent.set(next.label, s.cur)
      s.cur = next.label
      arm(s, s.cur)
      const mine = tabs.filter((t) => t.label && t.openedBy !== 'unknown' && t.label !== s.cur && t.label !== s.parent.get(s.cur))
      for (const t of mine.slice(0, Math.max(0, mine.length - 1))) { try { await s.task.page(t.label).close() } catch (e) {} }
      try { await untilShut(s, s.task.page(s.cur).waitForLoadState()) } catch (e) {}
      return { moved: s.cur, label: s.cur, url: next.url }
    }
  }
  throw new Error('unknown op: ' + m.op)
}

for await (const line of readline.createInterface({ input: conn })) {
  let m
  try { m = JSON.parse(line) } catch (e) { continue }
  if (m.op === 'quit') break
  handle(m).then(
    (result) => send({ id: m.id, result }),
    async (e) => send({ id: m.id, error: heldBy(e) ? 'EGO_USER_CONTROL' : (await vanished(m.space).catch(() => false)) ? 'EGO_TAB_CLOSED' : String((e && e.message) || e) })
  )
}
conn.end()
`

interface Pending {
  resolve: (v: any) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export class EgoBrowser implements TabProvider {
  readonly name = 'ego' as const
  private server: Server | null = null
  private readonly token = randomBytes(24).toString('hex')
  private readonly socketPath = join(ensureDir(join(DATA_DIR, 'run')), `ego-${process.pid}.sock`)
  private proc: ChildProcess | null = null
  private sock: Socket | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private pending = new Map<number, Pending>()
  /** TaskSpace 이름 → 마지막 사용 시각 */
  private used = new Map<string, number>()
  /** TaskSpace 이름 → 지금 쓰는 Page 라벨 (탭 상태 키) */
  private labels = new Map<string, string>()
  private closers = new Map<string, () => void>()
  /** 대화 id → TaskSpace 이름 */
  private spaces = new Map<string, string>()
  private sweeper: NodeJS.Timeout | null = null
  private stderr = ''

  async tab(actor: { id: string; title: string }): Promise<AgentTab> {
    const space = spaceName(actor)
    this.spaces.set(actor.id, space)
    this.used.set(space, Date.now())
    const r = await this.call<{ label: string }>({ op: 'open', space })
    this.labels.set(space, r.label)
    const call = <T>(m: Record<string, unknown>, ms?: number) => {
      this.used.set(space, Date.now())
      return this.call<T>({ ...m, space }, ms)
    }
    const labels = this.labels
    const moved = (label?: string) => void (label && labels.set(space, label))
    let leave = false
    return {
      // 팝업으로 Page를 옮기면 키가 바뀌어 ref·diff 상태를 새로 시작한다
      get key() {
        return `ego:${space}:${labels.get(space) ?? ''}`
      },
      guardsNavigation: false,
      alive: () => this.sock !== null,
      cdp: (method, params = {}) => call({ op: 'cdp', method, params }),
      goto: async (url) => {
        await call({ op: 'goto', url, timeout: GOTO_MS - 5000, leave }, GOTO_MS)
      },
      isLoading: async () => (await call<{ loading: boolean }>({ op: 'loading' })).loading,
      back: async () => {
        moved((await call<{ label?: string }>({ op: 'back' })).label)
      },
      url: async () => (await call<{ url: string }>({ op: 'info' })).url,
      title: async () => (await call<{ title: string }>({ op: 'info' })).title,
      onClose: (cb) => this.closers.set(space, cb),
      frames: {
        list: async () => (await call<{ ids: string[] }>({ op: 'frames' })).ids,
        cdp: (target, method, params = {}) => call({ op: 'fcdp', target, method, params })
      },
      afterAction: async () => {
        const m = await call<{ moved: string | null; label?: string; url?: string }>({ op: 'popup' })
        moved(m.label)
        return m.moved ? `새 탭이 열려 그 탭으로 옮김: ${String(m.url || '').slice(0, 2000)}. 원래 탭은 browser_back이나 browser_tabs로` : null
      },
      notes: async () => {
        const r = await call<{ notes: string[]; files: EgoFile[]; loading: number }>({ op: 'notes' })
        return [...r.notes, ...(await Promise.all(r.files.map(keepFile))), ...(r.loading ? ['내려받는 중: 끝나면 다음 결과에 알림'] : [])]
      },
      expectDialog: async (message) => {
        await call({ op: 'expect', message })
      },
      allowLeave: async (ok) => {
        leave = ok
      },
      tabs: async () => (await call<{ tabs: AgentTabInfo[] }>({ op: 'tabs' })).tabs,
      selectTab: async (tab) => {
        const r = await call<{ ok: boolean; label?: string }>({ op: 'select', tab })
        moved(r.label)
        return r.ok
      },
      closeTab: async (tab) => {
        const r = await call<{ ok: boolean; label?: string }>({ op: 'close', tab })
        moved(r.label)
        return r.ok
      }
    }
  }

  /** 사용자가 ego lite 창에서 돌려줄 때까지 기다린다 */
  async waitReleased(actor: { id: string; title: string }, ms: number): Promise<boolean> {
    return (await this.call<{ ok: boolean }>({ op: 'waitControl', space: spaceName(actor), ms }, ms + 10_000)).ok
  }

  /** 모든 TaskSpace를 닫고 작업 스크립트를 끝낸다 (앱 종료 시) */
  async dispose(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
    if (this.sock) {
      await Promise.race([this.call({ op: 'finishAll' }).catch(() => {}), new Promise((r) => setTimeout(r, 2000))])
      this.sock.write(JSON.stringify({ op: 'quit' }) + '\n')
    }
    this.shutdown('마에로 종료')
    this.server?.close()
    this.server = null
    if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
  }

  // ── 작업 스크립트 연결 ──

  private call<T = any>(m: Record<string, unknown>, ms = CALL_MS): Promise<T> {
    return this.ensure().then(
      () =>
        new Promise<T>((resolve, reject) => {
          const id = ++this.seq
          const timer = setTimeout(() => {
            this.pending.delete(id)
            reject(new Error(`ego lite 응답 시간 초과 (${m.op}${m.method ? ' ' + m.method : ''})`))
          }, ms)
          this.pending.set(id, { resolve, reject, timer })
          this.sock!.write(JSON.stringify({ ...m, id }) + '\n')
        })
    )
  }

  private ensure(): Promise<void> {
    if (this.sock) return Promise.resolve()
    this.ready ??= this.start().finally(() => (this.ready = null))
    return this.ready
  }

  private start(): Promise<void> {
    const bin = egoBin()
    if (!bin) {
      return Promise.reject(
        new Error('ego lite(ego-browser CLI)를 찾지 못했습니다. ego lite를 설치하거나, 설정에서 브라우저 엔진을 "내장"으로 바꾸세요.')
      )
    }
    if (!this.server) {
      if (existsSync(this.socketPath)) unlinkSync(this.socketPath)
      this.server = createServer((s) => this.accept(s))
      this.server.listen(this.socketPath, () => chmodSync(this.socketPath, 0o600))
    }
    if (!this.sweeper) this.sweeper = setInterval(() => this.sweep(), 60_000)
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.helloWait = null
        this.proc?.kill()
        reject(new Error(`ego lite에 연결하지 못했습니다 (ego lite 앱이 켜져 있는지 확인). ${this.stderr.slice(-300)}`))
      }, HELLO_MS)
      this.helloWait = () => {
        clearTimeout(timer)
        resolve()
      }
      const script = WORKER.replace('__SOCK__', JSON.stringify(this.socketPath)).replace('__TOKEN__', JSON.stringify(this.token)).replace('__DLDIR__', () => JSON.stringify(egoTmp()))
      this.stderr = ''
      const proc = spawn(bin, ['nodejs', '-e', script], { env: baseEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
      this.proc = proc
      tagProc(proc, 'browser')
      const keep = (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-2000))
      proc.stdout?.on('data', keep)
      proc.stderr?.on('data', keep)
      proc.on('error', (e) => {
        clearTimeout(timer)
        this.helloWait = null
        reject(new Error(`ego-browser 실행 실패: ${e.message}`))
      })
      proc.on('exit', () => {
        if (this.proc === proc) this.proc = null
        this.shutdown(`ego lite 작업 스크립트가 끝났습니다. ${this.stderr.slice(-300)}`)
      })
    })
  }

  private helloWait: (() => void) | null = null

  /** 소켓에 붙은 쪽이 같은 토큰을 보낸 작업 스크립트일 때만 받는다 */
  private accept(s: Socket): void {
    let authed = false
    s.on('error', () => {})
    createInterface({ input: s }).on('line', (line) => {
      let m: any
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      if (!authed) {
        if (m.hello !== this.token || this.sock || !this.helloWait) {
          s.destroy()
          return
        }
        authed = true
        this.sock = s
        s.on('close', () => this.sock === s && this.shutdown('ego lite 연결이 끊겼습니다'))
        const w = this.helloWait
        this.helloWait = null
        w()
        return
      }
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      clearTimeout(p.timer)
      if (m.error) p.reject(egoError(m.error))
      else p.resolve(m.result)
    })
  }

  private shutdown(reason: string): void {
    const s = this.sock
    this.sock = null
    if (s && !s.destroyed) s.destroy()
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer)
      p.reject(new Error(reason.trim()))
      this.pending.delete(id)
    }
    for (const cb of this.closers.values()) cb()
    this.closers.clear()
    this.labels.clear()
    if (this.proc && !this.proc.killed) this.proc.kill()
  }

  /** 대화를 닫으면 그 대화의 TaskSpace를 finish로 닫는다 */
  release(chatId: string): void {
    const space = this.spaces.get(chatId)
    this.spaces.delete(chatId)
    if (space) this.close(space)
  }

  private close(space: string): void {
    this.used.delete(space)
    this.labels.delete(space)
    this.closers.get(space)?.()
    this.closers.delete(space)
    if (this.sock) this.call({ op: 'finish', space }).catch(() => {})
  }

  /** 10분 동안 쓰지 않은 TaskSpace를 닫는다 */
  private sweep(): void {
    for (const [space, t] of [...this.used]) if (Date.now() - t >= IDLE_MS) this.close(space)
  }
}

/** ego lite 창에 보이는 TaskSpace 이름. 대화마다 다르게 */
function spaceName(actor: { id: string; title: string }): string {
  const title = actor.title.replace(/\s+/g, ' ').trim().slice(0, 40) || '에이전트'
  return `${title} · ${APP_NAME_EN} ${actor.id.slice(0, 4)}`
}

/** ego lite 오류. 사용자가 넘겨받은 상태면 browser-agent가 기다릴 수 있게 따로 구분한다 */
function egoError(msg: string): Error {
  if (msg === 'EGO_TAB_CLOSED') return new TabClosedError()
  if (msg === 'EGO_USER_CONTROL') return new UserControlError('사용자가 ego lite에서 이 작업을 넘겨받아 조작하는 중입니다')
  return new Error(msg.slice(0, 500))
}

interface EgoFile {
  name: string
  url: string
  tmp?: string
  error?: string
}

/** 작업 스크립트가 내려받은 파일을 잠시 두는 폴더 (이름은 IDE가 정한다) */
const egoTmp = (): string => {
  const d = ensureDir(join(DATA_DIR, 'run', 'ego-downloads'))
  chmodSync(d, 0o700)
  return d
}

/** 받은 파일을 내장 브라우저와 같은 규칙으로 내려받기 폴더에 옮기고 알림 글을 돌려준다 */
async function keepFile(f: EgoFile): Promise<string> {
  const name = basename(String(f.name || 'file')).slice(0, 120)
  try {
    if (!f.tmp) throw new Error(f.error || '알 수 없는 오류')
    const { size } = statSync(f.tmp)
    if (size > MAX_DOWNLOAD_BYTES) throw new Error(`파일이 너무 큽니다 (최대 ${formatSize(MAX_DOWNLOAD_BYTES)})`)
    await quarantine(f.tmp)
    chmodSync(f.tmp, 0o600)
    const path = downloadPath(name, downloadDir())
    renameSync(f.tmp, path)
    return `내려받음: ${basename(path)} (${formatSize(size)}, ${safeHost(f.url)}) → ${path}`
  } catch (e) {
    if (f.tmp) rmSync(f.tmp, { force: true })
    return `내려받기 실패: ${name} (${(e as Error).message})`
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return '알 수 없는 주소'
  }
}
