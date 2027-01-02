// 테스트용: 헤드리스 Chrome을 띄워 CDP(WebSocket, flatten 세션)로 AgentTab 하나를 만든다.
// 내장 브라우저 엔진(agent-tab.ts builtinTab)과 같은 방식: Target.setAutoAttach(flatten)로 OOPIF 자식 세션을 받는다.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import type { AgentTab } from '../../../src/main/agent-tab'

export function chromeBin(): string | null {
  const c = [process.env.CHROME_BIN, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium']
  return c.find((p): p is string => !!p && existsSync(p)) ?? null
}

/** tests/agent-site를 127.0.0.1의 빈 포트로 내준다 */
export async function serveSite(): Promise<{ port: number; close: () => void }> {
  const root = resolve(process.cwd(), 'tests/agent-site')
  const srv: Server = createServer((req, res) => {
    const p = join(root, decodeURIComponent((req.url || '/').split('?')[0]).replace(/\.\.+/g, ''))
    if (!p.startsWith(root) || !existsSync(p)) return res.writeHead(404).end('no')
    res.writeHead(200, { 'content-type': extname(p) === '.html' ? 'text/html; charset=utf-8' : 'application/octet-stream' }).end(readFileSync(p))
  })
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
  const port = (srv.address() as { port: number }).port
  return { port, close: () => srv.close() }
}

export interface Chrome {
  tab: AgentTab
  /** frames.list가 OOPIF를 하나라도 돌려줬는지 (다른 프로세스 경로를 실제로 탔는지 확인용) */
  oopifSeen: () => number
  close: () => Promise<void>
}

/** 열려 있는 페이지의 크기를 바꾼다. 새 크기로 배치하고, 그것을 보고 다시 맞춘 것까지 화면에 나온 뒤에 돌아간다 */
export async function resize(tab: Pick<AgentTab, 'cdp'>, width: number, height: number, mobile = true): Promise<void> {
  await tab.cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile })
  const expression = `new Promise((ok, no) => { const end = Date.now() + 10000; let n = 4; const f = () => { if (Date.now() > end) return no(new Error('크기가 바뀌지 않는다: ' + innerWidth)); if ((innerWidth !== ${width} && screen.width !== ${width}) || n-- > 0) requestAnimationFrame(f); else ok(1) }; f() })`
  const r = await tab.cdp<{ exceptionDetails?: { exception?: { description?: string } } }>('Runtime.evaluate', { expression, awaitPromise: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? '크기를 바꾸지 못했다')
}

export async function launchChrome(bin: string, args: string[] = []): Promise<Chrome> {
  const dir = mkdtempSync(join(tmpdir(), 'ide-chrome-'))
  const proc: ChildProcess = spawn(
    bin,
    ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--site-per-process', '--no-first-run', '--no-default-browser-check', '--window-size=1000,900', ...args, 'about:blank'],
    { stdio: 'ignore' }
  )
  const portFile = join(dir, 'DevToolsActivePort')
  const until = Date.now() + 15000
  while (!existsSync(portFile) || readFileSync(portFile, 'utf8').split('\n').length < 2) {
    if (Date.now() > until) throw new Error('Chrome DevToolsActivePort 없음')
    await new Promise((r) => setTimeout(r, 50))
  }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n')
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`)
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)))
  let seq = 0
  const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void }>()
  const sessions = new Map<string, string>() // iframe targetId → sessionId
  let maxOopif = 0
  const auto = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }
  const send = <T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<T> =>
    new Promise((res, rej) => {
      const id = ++seq
      pending.set(id, { res, rej })
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data))
    if (m.id) {
      const p = pending.get(m.id)
      pending.delete(m.id)
      if (m.error) p?.rej(new Error(m.error.message))
      else p?.res(m.result)
      return
    }
    if (m.method === 'Target.attachedToTarget' && m.params.targetInfo.type === 'iframe') {
      sessions.set(m.params.targetInfo.targetId, m.params.sessionId)
      void send('Target.setAutoAttach', auto, m.params.sessionId).catch(() => {})
    } else if (m.method === 'Target.detachedFromTarget') {
      for (const [t, s] of sessions) if (s === m.params.sessionId) sessions.delete(t)
    }
  }
  // Chrome이 없는 맥에서 CHROME_BIN으로 Electron을 주면 새 탭을 만들지 못한다: 이미 열린 창을 쓴다
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' }).catch(async () => {
    for (let i = 0; i < 100; i++) {
      const page = (await send('Target.getTargets')).targetInfos.find((t: { type: string }) => t.type === 'page')
      if (page) return page
      await new Promise((r) => setTimeout(r, 50))
    }
    throw new Error('열린 창이 없다')
  })
  const { sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true })
  await send('Target.setAutoAttach', auto, page)
  // 새 헤드리스 Chrome은 열린 지 1초쯤 뒤 페이지를 가려진 것(hidden)으로 바꿔 그리기·ResizeObserver를 멈추고, 함께 뜬 다른 Chrome에 포커스를 빼앗기면
  // 메뉴가 저절로 닫힌다. 사용자가 보고 있는 창처럼 늘 보이고 포커스가 있게 둔다
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }, page)
  const evalTop = async (expr: string) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true }, page)).result.value
  const tab: AgentTab = {
    key: 'chrome:' + targetId,
    guardsNavigation: false,
    alive: () => ws.readyState === WebSocket.OPEN,
    cdp: (method, params = {}) => send(method, params, page),
    goto: async (url) => {
      await send('Page.navigate', { url }, page)
      const t = Date.now() + 10000
      while (Date.now() < t && (await evalTop('document.readyState').catch(() => '')) !== 'complete') await new Promise((r) => setTimeout(r, 30))
      await new Promise((r) => setTimeout(r, 300)) // iframe 로드
    },
    isLoading: async () => (await evalTop('document.readyState').catch(() => 'loading')) !== 'complete',
    back: async () => {},
    url: async () => (await send('Target.getTargetInfo', { targetId })).targetInfo.url,
    title: async () => (await send('Target.getTargetInfo', { targetId })).targetInfo.title,
    frames: {
      list: async () => {
        maxOopif = Math.max(maxOopif, sessions.size)
        return [...sessions.keys()]
      },
      cdp: (t, method, params = {}) => {
        const s = sessions.get(t)
        if (!s) return Promise.reject(new Error('iframe 대상 없음'))
        return send(method, params, s)
      }
    }
  }
  return {
    tab,
    oopifSeen: () => maxOopif,
    close: async () => {
      try {
        ws.close()
      } catch {
        /* 이미 닫힘 */
      }
      // 끝난 것을 확인한 뒤 지운다. 안 끝나면 강제로 끈다 (남으면 시험 프로세스가 끝나지 않는다)
      if (proc.exitCode === null && proc.signalCode === null) {
        const gone = new Promise((r) => proc.once('exit', r))
        const force = setTimeout(() => proc.kill('SIGKILL'), 3000)
        proc.kill()
        await gone
        clearTimeout(force)
      }
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
      } catch {
        /* 임시 폴더가 남아도 뒤의 정리(서버 닫기)는 해야 한다 */
      }
    }
  }
}
