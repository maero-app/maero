// 보내는 맥: 진짜 WorkOut·WorkerNotifier·MacHub를 잇고, 지휘자 대화만 흉내 낸다. 받는 쪽은 fake-mac.ts의 진짜 WorkIn이다.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_WORKER_DONE } from '../../../src/main/auth-settings'
import { MacLost, MacRefused } from '../../../src/main/remote-mac/errors'
import { WorkerNotifier, type ConductorState } from '../../../src/main/worker-notify'
import { WorkLost, WorkOut, WorkRefused } from '../../../src/main/work-out'
import type { MacWork } from '../../../src/shared/mac-work'
import { client, type Client } from './fake-mac'

export class Sender {
  dir = mkdtempSync(join(tmpdir(), 'fake-out-'))
  /** 열린 지휘자 → 기록 */
  roots = new Map([['boss', 'rec-boss'], ['other', 'rec-other']])
  state: ConductorState = 'idle'
  /** 지휘자에게 자동 전달된 글 */
  told: { root: string; text: string }[] = []
  views: MacWork[] = []
  c: Client
  notifier!: WorkerNotifier
  out!: WorkOut

  constructor(o: Parameters<typeof client>[0] & { onView?: (w: MacWork[]) => void } = {}) {
    this.c = client({ ...o, onWork: (id) => void this.out?.refresh(id) })
    this.onView = o.onView
    this.boot()
  }
  private onView?: (w: MacWork[]) => void

  /** 앱을 켠다. 다시 부르면 껐다 켠 것이다: 파일만 남는다 */
  boot(): void {
    this.notifier = new WorkerNotifier({
      now: () => Date.now(),
      settings: () => ({ ...DEFAULT_WORKER_DONE, debounceSec: 0 }),
      conductor: (r) => (this.roots.has(r) ? this.state : null),
      queueLength: () => 0,
      userActiveAt: () => 0,
      send: (root, text) => void this.told.push({ root, text }),
      changed: () => this.out?.noteTold()
    })
    this.out = new WorkOut({
      file: join(this.dir, 'work-out.json'),
      now: () => Date.now(),
      macs: () => this.c.hub.workMacs(),
      call: (id, m, a) =>
        this.c.hub.work(id, m, a).catch((e) => {
          throw e instanceof MacLost ? new WorkLost(e.message) : e instanceof MacRefused ? new WorkRefused(e.message) : e
        }),
      recordOf: (id) => this.roots.get(id),
      chatOf: (rec) => [...this.roots].find(([, r]) => r === rec)?.[0],
      notifier: this.notifier,
      changed: (w) => {
        this.views = w
        this.onView?.(w)
      },
      retryMs: 30
    })
    this.out.start()
  }
  spawn(task = '표를 다시 계산해 줘', o: { mac?: string; project?: string; root?: string } = {}) {
    return this.out.spawn(o.root ?? 'boss', this.out.target(o.mac ?? '맥미니', o.project ?? '논문', task), { agent: 'claude', title: '표 계산', task })
  }
  end(): void {
    this.roots.clear()
    rmSync(this.dir, { recursive: true, force: true })
  }
}
