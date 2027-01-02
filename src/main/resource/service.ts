import type { ChatInfo } from '@shared/types'
import type { ResourceDetail, ResourceLevel, ResourcePartKind, ResourcePoint, ResourceSnapshot, ResourceWatch } from '@shared/resource'
import { appPath, cleanName, cpuPercent, cpuTimes, parsePs, parseSysctl, parseVmStat, procCpu, type CpuTimes, type TopRow } from './parse'
import { share } from './share'

/** 상태 줄만 보일 때와 자세한 칸이 열렸을 때 재는 간격 */
export const BAR_MS = 10_000
export const OPEN_MS = 3_000
/** 폰은 보는 동안 3초마다 묻는다. 이만큼 묻지 않으면 보지 않는 것이다 */
export const PHONE_LEASE_MS = 10_000
/** 비교할 앞 값이 없거나 이보다 오래됐으면 잠깐 뒤에 한 번 더 잰다 */
const STALE_MS = 25_000
const FIRST_GAP_MS = 1_000
/** top의 첫 값을 이만큼은 기다린다. 넘으면 메모리는 확인 불가로 둔다 */
const TOP_WAIT_MS = 30_000
const KEEP_MS = 5 * 60_000
const CPU_BUSY = 90
const DISK_LOW = 10e9
const DISK_OUT = 3e9

export interface ResourceDeps {
  now(): number
  cpus(): Parameters<typeof cpuTimes>[0]
  totalMem: number
  /** 정해 둔 명령만 부른다. 실패하면 빈 글 */
  vmStat(): Promise<string>
  sysctl(): Promise<string>
  ps(): Promise<string>
  /** 계속 도는 top. 한 번 잴 때마다 rows, 끝나면 gone. 돌려준 함수로 끈다 */
  top(rows: (r: Map<number, TopRow>) => void, gone: () => void): () => void
  disk(): Promise<{ free: number; total: number } | null>
  exists(path: string): boolean
  /** 맥 창이 화면에 있는가 */
  shown(): boolean
  self: number
  chats(): ChatInfo[]
  chatPids(): { id: string; pid: number }[]
  tags(): ReadonlyMap<number, ResourcePartKind>
  /** 맥 창으로 */
  emit(s: ResourceSnapshot): void
}

/** 맥 자원 측정 하나를 맥 창과 폰이 함께 쓴다. 보는 곳이 없으면 아무것도 돌지 않는다. 결과는 메모리에만 있다 */
export class ResourceService {
  private mac: ResourceWatch = 'off'
  private phoneAt = -Infinity
  private timer: NodeJS.Timeout | null = null
  private busy: Promise<ResourceSnapshot> | null = null
  private last: ResourceSnapshot | null = null
  private points: ResourcePoint[] = []
  private cpu: { at: number; t: CpuTimes | null } | null = null
  private procs: { at: number; time: Map<number, number> } | null = null
  private stopTop: (() => void) | null = null
  private topRows: Map<number, TopRow> | null = null
  private topFirst: Promise<void> | null = null
  private topDead = false
  private topAt = 0
  private paths = new Map<string, boolean>()
  private stopped = false

  constructor(private d: ResourceDeps) {}

  /** 지금 누가 얼마나 보는가 */
  get mode(): ResourceWatch {
    if (this.stopped) return 'off'
    if (this.d.now() - this.phoneAt < PHONE_LEASE_MS) return 'open'
    return this.d.shown() ? this.mac : 'off'
  }

  /** 맥 창이 보는 정도가 바뀌었다 */
  watch(w: ResourceWatch): void {
    this.mac = w
    this.refresh()
  }

  /** 창이 숨거나 나타났다 */
  refresh(): void {
    this.arrange(0)
  }

  get(): ResourceSnapshot | null {
    return this.last
  }

  /** 폰이 물었다: 한동안 자세히 재고, 가진 값이 오래됐으면 새로 잰다 */
  async phone(): Promise<ResourceSnapshot> {
    const fresh = this.mode === 'open' && this.last && this.d.now() - this.last.at < OPEN_MS * 2
    this.phoneAt = this.d.now()
    if (fresh) return this.last!
    return this.tick()
  }

  stop(): void {
    this.stopped = true
    this.halt()
  }

  private halt(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.endTop()
  }

  private endTop(): void {
    this.stopTop?.()
    this.stopTop = null
    this.topRows = null
    this.topFirst = null
    this.topDead = false
  }

  /** 다음 측정을 잡는다 */
  private arrange(ms: number): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const m = this.mode
    if (m !== 'open') this.endTop()
    if (m === 'off') return
    this.timer = setTimeout(() => void this.tick(), ms)
    this.timer.unref?.()
  }

  private tick(): Promise<ResourceSnapshot> {
    this.busy ??= this.measure().finally(() => {
      this.busy = null
      // 앞 값이 없어 CPU를 못 구했으면 곧 한 번 더 잰다
      const again = this.last?.measuring || this.last?.detail?.measuring || (this.mode === 'open' && !this.last?.detail && !this.procs)
      this.arrange(again ? FIRST_GAP_MS : this.mode === 'open' ? OPEN_MS : BAR_MS)
    })
    return this.busy
  }

  private startTop(): void {
    if (this.stopTop || this.topDead) return
    this.topAt = this.d.now()
    this.topFirst = new Promise((ok) => {
      const stop = this.d.top(
        (r) => {
          if (this.stopTop !== stop) return
          this.topRows = r
          ok()
        },
        () => {
          ok()
          if (this.stopTop !== stop) return
          // 죽은 top은 칸을 다시 열 때 다시 띄운다. 그동안 메모리는 확인 불가다
          this.stopTop = null
          this.topRows = null
          this.topDead = true
        }
      )
      this.stopTop = stop
      setTimeout(ok, 1500).unref?.()
    })
  }

  private async measure(): Promise<ResourceSnapshot> {
    const open = this.mode === 'open'
    if (open) this.startTop()
    const [vm, sys, disk, detail] = await Promise.all([this.d.vmStat(), this.d.sysctl(), this.d.disk().catch(() => null), open ? this.detail() : null])
    const at = this.d.now()
    const t = cpuTimes(this.d.cpus())
    const old = this.cpu && at - this.cpu.at < STALE_MS ? this.cpu : null
    this.cpu = { at, t }
    const cpu = old ? cpuPercent(old.t, t) : null
    const info = parseSysctl(sys)
    const pages = parseVmStat(vm)
    const used = pages === null ? null : Math.min(this.d.totalMem, pages + info.reserved)
    // 첫 측정의 빈 점은 남기지 않는다
    if (old) this.points.push({ at, cpu, mem: used === null ? null : (used / this.d.totalMem) * 100 })
    this.points = this.points.filter((p) => at - p.at <= KEEP_MS)
    const s: ResourceSnapshot = {
      at,
      measuring: !old,
      cpu,
      mem: { used, total: this.d.totalMem, pressure: info.pressure },
      swap: info.swap,
      disk,
      level: { cpu: this.cpuLevel(at), mem: info.pressure === 'critical' ? 'danger' : info.pressure === 'warn' ? 'warn' : 'ok', disk: !disk ? 'ok' : disk.free < DISK_OUT ? 'danger' : disk.free < DISK_LOW ? 'warn' : 'ok' },
      points: this.points,
      detail
    }
    this.last = s
    if (this.d.shown() && this.mac !== 'off') this.d.emit(s)
    return s
  }

  /** 잠깐 튄 것은 알리지 않는다: 최근 30초가 모두 바빴을 때만 */
  private cpuLevel(at: number): ResourceLevel {
    const l = this.points.filter((p) => at - p.at <= 30_000 && p.cpu !== null)
    return l.length >= 2 && l[l.length - 1].at - l[0].at >= 9_000 && l.every((p) => p.cpu! >= CPU_BUSY) ? 'warn' : 'ok'
  }

  private async detail(): Promise<ResourceDetail | null> {
    if (!this.topRows) await this.topFirst
    const rows = parsePs(await this.d.ps())
    if (!rows) {
      this.procs = null
      return null
    }
    const at = this.d.now()
    const old = this.procs && at - this.procs.at < STALE_MS ? this.procs : null
    this.procs = { at, time: new Map(rows.map((r) => [r.pid, r.time])) }
    const cores = this.d.cpus().length
    const cpu = old ? procCpu(old.time, rows, (at - old.at) / 1000, cores) : null
    const top = this.topRows
    return share({
      procs: rows.map((r) => ({ pid: r.pid, ppid: r.ppid, cpu: cpu?.get(r.pid) ?? null, mem: top?.get(r.pid)?.mem ?? null, app: this.appName(r.comm), name: this.exeName(r.comm, top?.get(r.pid)?.name) })),
      self: this.d.self,
      chatPids: this.d.chatPids(),
      tags: this.d.tags(),
      chats: this.d.chats(),
      totalMem: this.d.totalMem,
      // top이 아직 첫 값을 주지 않았으면 메모리가 빈 것이 아니라 재는 중이다: 곧 다시 잰다
      measuring: !cpu || (!top && !this.topDead && at - this.topAt < TOP_WAIT_MS)
    })
  }

  /** 커널이 가진 이름은 16자에서 잘린다. 같은 이름으로 시작하는 실행 파일이 그 자리에 정말 있을 때만 온전한 이름을 쓴다 */
  private exeName(comm: string, short: string | undefined): string | null {
    if (!short || short.length < 15) return short ?? null
    const full = comm.slice(comm.lastIndexOf('/') + 1)
    return comm.startsWith('/') && full.startsWith(short) && this.onDisk(comm) ? cleanName(full) : short
  }

  private onDisk(path: string): boolean {
    let ok = this.paths.get(path)
    if (ok === undefined) {
      if (this.paths.size > 1000) this.paths.clear()
      this.paths.set(path, (ok = this.d.exists(path)))
    }
    return ok
  }

  /** 디스크에 정말 있는 .app의 이름만 (꾸며 낸 프로세스 이름은 버린다) */
  private appName(comm: string): string | null {
    const p = appPath(comm)
    return p && this.onDisk(p) ? cleanName(p.slice(p.lastIndexOf('/') + 1, -4)) : null
  }
}
