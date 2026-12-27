import { app, BrowserWindow } from 'electron'
import { builtinTab } from '../../src/main/agent-tab'
import { runScenario } from './iframe-scenario'

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 1000, height: 900, webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } })
  await win.loadURL('about:blank') // 문서가 없으면 CDP가 답하지 않는다 (내장 브라우저도 새 탭을 이렇게 연다)
  const tab = builtinTab(() => win.webContents)
  const ok = await runScenario({ name: 'builtin', tab: async () => tab }, process.env.E2E_URL!, (s) => console.log(s))
  console.log(`OOPIF 대상 수: ${(await tab.frames!.list()).length}`)
  app.exit(ok ? 0 : 1)
})
