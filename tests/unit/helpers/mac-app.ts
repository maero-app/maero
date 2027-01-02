// 맥 앱 화면을 창 없는 Chrome에 띄운다. 이 맥의 것은 지어낸 값이고, macs는 노드의 진짜 MacHub에 이어 가짜 상대 맥까지 끝까지 간다.
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import http from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { buildAgentModels } from '../../../src/shared/models'
import { DEFAULT_REMOTE_CONFIG } from '../../../src/shared/remote-config'
import { loadState } from '../../../src/main/state'
import type { MacEvent } from '../../../src/shared/mac-remote'
import { launchChrome, resize, type Chrome } from './cdp-chrome'
import type { MacWork } from '../../../src/shared/mac-work'
import { client, type Client } from './fake-mac'
import { Sender } from './fake-work'

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** 렌더러를 electron.vite.config.ts와 같은 설정으로 묶는다 */
function build(out: string): Promise<void> {
  const root = resolve(process.cwd())
  const code = `
    import { build } from 'vite'; import react from '@vitejs/plugin-react'; import tailwindcss from '@tailwindcss/vite'
    await build({ configFile: false, root: ${JSON.stringify(join(root, 'src/renderer'))}, base: './', logLevel: 'error',
      resolve: { alias: { '@shared': ${JSON.stringify(join(root, 'src/shared'))} } },
      plugins: [react(), tailwindcss(), { name: 'app-name', transformIndexHtml: (h) => h.replaceAll('%APP_NAME%', '마에로') }],
      build: { outDir: ${JSON.stringify(out)}, emptyOutDir: true, minify: false, reportCompressedSize: false } })`
  return new Promise((done, fail) => execFile(process.execPath, ['--input-type=module', '-e', code], { cwd: root, timeout: 90_000 }, (e, _o, err) => (e ? fail(new Error(err || e.message)) : done())))
}

/** 페이지에 심는 window.api: 모르는 것은 빈 답, macs와 remote는 노드로 보낸다 */
const inject = (data: unknown) => `(() => {
  const D = ${JSON.stringify(data)}, calls = (window.__calls = []), wait = new Map(), subs = new Set()
  let seq = 0
  window.__local = []
  window.__answer = (id, ok, v) => { const w = wait.get(id); wait.delete(id); w && (ok ? w[0](v) : w[1](new Error(v))) }
  window.__emit = (e) => { for (const s of [...subs]) s(e) }
  window.__errors = []; addEventListener('error', (e) => window.__errors.push(String(e.error?.stack ?? e.message))); addEventListener('unhandledrejection', (e) => window.__errors.push(String(e.reason?.stack ?? e.reason)))
  window.__cspFail = []; document.addEventListener('securitypolicyviolation', (e) => window.__cspFail.push(e.blockedURI))
  const node = (ns, k) => (...a) => new Promise((r, j) => { wait.set(++seq, [r, j]); calls.push([seq, ns, k, a]) })
  const group = (ns) => new Proxy({}, { get: (_, k) => {
    if (typeof k !== 'string') return undefined
    if (k.startsWith('on')) return (cb) => { if (ns === 'macs') { subs.add(cb); return () => subs.delete(cb) } if (ns === 'remote') { window.__remote = cb } const at = ns + '.' + k, was = (window.__on ??= {})[at]; window.__on[at] = (...a) => (was?.(...a), cb(...a)); return () => {} }
    if (ns === 'macs' || (ns === 'remote' && k in { status: 1, macLinkCopy: 1, macLinkCancel: 1, devices: 1, revokeDevice: 1, grantDevice: 1, accessLog: 1 })) return node(ns, k)
    return (...a) => { const v = D[ns + '.' + k]; if (!/^(list|get|state|pending|status|page|watch|presence)$/.test(k)) window.__local.push([ns, k, a]); return Promise.resolve(v === undefined ? (/list|pending|queue|commands|subagents|links|tokens|shared/i.test(k) ? [] : null) : v) }
  } })
  const all = {}
  window.api = new Proxy(all, { get: (_, ns) => typeof ns === 'string' ? (all[ns] ??= Object.assign(() => Promise.resolve(null), {}) && (/^(open|get|set)[A-Z]/.test(ns) ? () => Promise.resolve(null) : group(ns))) : undefined })
})()`

export interface MacApp {
  js(expr: string): Promise<Any>
  until(expr: string, ms?: number): Promise<void>
  shot(name: string): Promise<void>
  size(w: number, h: number): Promise<void>
  key(key: string, mods?: number): Promise<void>
  /** 맥의 "동작 줄이기"를 켜고 끈다 */
  reduceMotion(on: boolean): Promise<void>
  type(text: string): Promise<void>
  /** 그 부품 위에서 진짜 휠을 굴린다 */
  wheel(sel: string, dy: number): Promise<void>
  /** 그 자리를 진짜 마우스로 누른다 */
  press(x: number, y: number): Promise<void>
  reload(lang?: 'ko' | 'en'): Promise<void>
  c: Client
  /** work를 켰을 때: 이 맥의 지휘자가 맡기는 쪽 */
  sender?: Sender
  remote: { status: Any; devices: Any[]; copied: number; log: Any[]; grants: Any[][]; /** 본인 확인의 답 */ present: boolean }
  /** 이 맥에 열려 있는 터미널 (다시 열 때 쓰인다) */
  ptys: Any[]
  setRemote(patch: Any): Promise<void>
  close(): Promise<void>
}

export async function openApp(bin: string, o: { shots?: string; confirm?: () => Promise<boolean>; /** 지휘자 대화 'boss'를 하나 열어 두고 맡기기를 잇는다 */ work?: boolean; /** 이 맥이 맡은 대화들 (받는 쪽 화면) */ chats?: Any[]; /** window.api의 답을 더하거나 바꾼다 ('ns.method': 값) */ data?: Record<string, Any> } = {}): Promise<MacApp> {
  const out = mkdtempSync(join(tmpdir(), 'mac-ui-'))
  await build(out)
  const srv = http.createServer((req, res) => {
    const f = join(out, decodeURIComponent(new URL(req.url!, 'http://x').pathname).replace(/^\/$/, '/index.html'))
    if (!f.startsWith(out) || !existsSync(f)) return void res.writeHead(404).end()
    res.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[extname(f)] ?? 'application/octet-stream' }).end(readFileSync(f))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`
  const chrome: Chrome = await launchChrome(bin)
  let lang: 'ko' | 'en' = 'ko'
  let stop = false
  const js = async (expression: string): Promise<Any> => {
    // 화면이 멈추면 시험도 끝없이 기다리지 않게 한다
    let t: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, j) => (t = setTimeout(() => j(new Error('화면이 5초 동안 답하지 않는다')), 5000)))
    const r: Any = await Promise.race([chrome.tab.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }), late]).finally(() => clearTimeout(t))
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r.result.value
  }
  const queue: MacEvent[] = []
  const emit = (e: MacEvent) => void queue.push(e)
  const sender = o.work ? new Sender({ emit, confirm: o.confirm, onView: (work: MacWork[]) => emit({ k: 'work', work }) }) : undefined
  const c = sender?.c ?? client({ emit, confirm: o.confirm })
  const onMacs: Record<string, (...a: Any[]) => unknown> = { work: () => sender?.out.view() ?? [], workStop: (id: string) => sender?.out.stop(id) }
  const remote: MacApp['remote'] = {
    status: { enabled: true, running: true, port: 4777, addresses: [], devices: 0, macs: 0, paired: 0, screen: { enabled: false, viewers: 0, sources: [], permission: 'granted', issue: null }, config: DEFAULT_REMOTE_CONFIG, tls: false, bootstrap: [], pairingExpiresAt: null, macLinkExpiresAt: null, locked: false },
    devices: [],
    copied: 0,
    log: [],
    grants: [],
    present: false
  }
  const ptys: Any[] = []
  const onRemote: Record<string, (...a: Any[]) => unknown> = {
    accessLog: () => remote.log,
    grantDevice: (id: string, what: string, on: boolean) => {
      remote.grants.push([id, what, on])
      const ok = !on || what === 'files' || remote.present
      if (ok) remote.devices = remote.devices.map((d) => (d.id === id ? { ...d, [what]: on || undefined } : d))
      return { ok, devices: remote.devices }
    },
    status: () => remote.status,
    devices: () => remote.devices,
    macLinkCopy: () => {
      remote.copied++
      remote.status = { ...remote.status, macLinkExpiresAt: Date.now() + 300_000 }
      void js(`window.__remote?.(${JSON.stringify(remote.status)})`)
      return { expiresAt: remote.status.macLinkExpiresAt }
    },
    macLinkCancel: () => {
      remote.status = { ...remote.status, macLinkExpiresAt: null }
      void js(`window.__remote?.(${JSON.stringify(remote.status)})`)
      return remote.status
    }
  }
  const pump = (async () => {
    while (!stop) {
      try {
        const evs = queue.splice(0)
        const calls: [number, string, string, Any[]][] = await js(`(() => { for (const e of ${JSON.stringify(evs)}) window.__emit?.(e); return window.__calls ? window.__calls.splice(0) : [] })()`)
        for (const [id, ns, k, a] of calls)
          void Promise.resolve()
            .then(() => (ns === 'macs' ? (onMacs[k] ?? (c.hub as Any)[k])(...a.map((x) => (x === null ? undefined : x))) : onRemote[k](...a)))
            .then((v) => js(`window.__answer(${id}, true, ${JSON.stringify(v ?? null)})`), (e: Error) => js(`window.__answer(${id}, false, ${JSON.stringify(`Error invoking remote method 'mac:${k}': Error: ${e.message}`)})`))
            .catch(() => {})
      } catch {
        /* 새로 여는 중이거나 닫히는 중 */
      }
      await sleep(15)
    }
  })()
  const data = () => {
    const chat = { id: 'local-1', thread: 'local-thread', agent: 'claude', profile: 'default', cwd: '/Users/me/work', title: '맥북에서 쓰는 초록', named: true, role: 'chat', status: 'idle', commandLine: 'claude', rulesInjected: '' }
    return {
      'settings.get': { ...loadState().settings, language: lang, defaultCwd: '/Users/me/work', remoteEnabled: true },
      'profiles.list': { active: { claude: 'default', codex: 'default', gemini: 'default' }, claude: [], codex: [], gemini: [] },
      'models.get': buildAgentModels('agy'),
      'models.list': buildAgentModels('agy'),
      'rules.get': { globalText: '', projectText: '', combined: '' },
      'chat.list': [chat, ...(o.work ? [{ ...chat, id: 'boss', thread: 'rec-boss', title: '논문 총괄', role: 'orchestrator' }] : []), ...(o.chats ?? [])],
      'chat.closedWorkers': [],
      'chat.workerNotify': {},
      'chat.page': { events: [{ type: 'user', text: '초록을 다듬어 줘', prepended: false }, { type: 'text', msgId: 'm', key: 'k', text: '첫 문장을 짧게 고쳤어요.' }], cursor: null, seq: 0 },
      'chatLogs.list': [{ id: 'local-thread', title: chat.title, named: true, count: 2, agent: 'claude', profile: 'default', updatedAt: Date.now(), openChatId: 'local-1', lastText: '첫 문장을 짧게 고쳤어요.' }, ...(o.chats ?? []).map((x) => ({ id: x.thread, title: x.title, named: true, count: 2, agent: x.agent, profile: 'default', updatedAt: Date.now(), openChatId: x.id, lastText: '표를 다시 계산했어요.', from: x.from }))],
      'pty.list': ptys,
      'pty.screen': { tail: '', seq: 0 },
      'projects.list': { projects: [], last: { projectId: null, kind: 'chat', agent: 'claude', profiles: {} } },
      'conversation.state': { phase: 'off', targetChatId: null },
      'conversation.hotkeyStatus': { registered: true, accelerator: '' },
      ...o.data
    }
  }
  let script = ''
  const app: MacApp = {
    js,
    c,
    sender,
    remote,
    ptys,
    async until(expr, ms = 6000) {
      for (const t = Date.now(); !(await js(expr).catch(() => false)); await sleep(30)) if (Date.now() - t > ms) throw (await app.shot('실패').catch(() => {}), new Error(`시간 초과: ${expr}\n${await js('JSON.stringify([window.__errors, document.body.innerText.slice(0, 1500)])').catch(String)}`))
    },
    async shot(name) {
      if (!o.shots) return
      // 알림은 화면을 가리므로 캡처에서만 숨긴다
      await js(`document.querySelectorAll('[data-sonner-toaster]').forEach((e) => (e.style.visibility = 'hidden'))`)
      await sleep(350)
      const r: Any = await chrome.tab.cdp('Page.captureScreenshot', { format: 'png' })
      await js(`document.querySelectorAll('[data-sonner-toaster]').forEach((e) => (e.style.visibility = ''))`)
      const { mkdirSync, writeFileSync } = await import('node:fs')
      mkdirSync(o.shots, { recursive: true })
      writeFileSync(join(o.shots, `${name}.png`), Buffer.from(r.data, 'base64'))
    },
    size: (width, height) => resize(chrome.tab, width, height, false),
    reduceMotion: async (on) => void (await chrome.tab.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }] })),
    async key(key, modifiers = 0) {
      const code: Record<string, number> = { Enter: 13, Escape: 27, Tab: 9, ArrowDown: 40, ArrowUp: 38, ' ': 32, Backspace: 8, End: 35, Home: 36 }
      const p = { key, code: key, windowsVirtualKeyCode: code[key], modifiers, ...(key === 'Enter' ? { text: '\r' } : key === ' ' ? { text: ' ' } : {}) }
      await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyDown', ...p })
      await chrome.tab.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...p })
    },
    type: async (text) => void (await chrome.tab.cdp('Input.insertText', { text })),
    async wheel(sel, deltaY) {
      const [x, y] = await js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
      await chrome.tab.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY })
    },
    async press(x, y) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await chrome.tab.cdp('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 })
    },
    async reload(l = lang) {
      lang = l
      if (script) await chrome.tab.cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script })
      script = ((await chrome.tab.cdp('Page.addScriptToEvaluateOnNewDocument', { source: inject(data()) })) as Any).identifier
      await chrome.tab.goto(base)
      await app.until(`!!document.querySelector('aside')`)
    },
    async setRemote(patch) {
      remote.status = { ...remote.status, ...patch }
      await js(`window.__remote?.(${JSON.stringify(remote.status)})`)
    },
    async close() {
      stop = true
      await pump
      c.hub.dispose()
      sender?.end()
      await chrome.close()
      srv.close()
      rmSync(out, { recursive: true, force: true })
    }
  }
  try {
    await chrome.tab.cdp('Page.enable')
    await app.size(1440, 900)
    await app.reload()
  } catch (e) {
    await app.close()
    throw e
  }
  return app
}
