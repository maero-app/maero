import { existsSync } from 'node:fs'
import type { AcpAgentDef } from '@shared/acp-agents'
import { MCP_SERVER } from '@shared/identity'
import { isAgyModel } from '@shared/models'
import { attachDir } from '../attachments'
import { BIN } from '../paths'
import { privatePaths, type PrivatePaths } from '../private-paths'
import { bridgeOpen, type BridgeOpen } from '../shell-guard'
import { AcpSession } from './acp'
import type { AcpRpc } from './acp-rpc'
import type { AcpTool, GuardCall } from './acp-tools'
import { geminiBackend, geminiDirs } from './gemini'

/**
 * Gemini 지휘자. `-p`에는 세션마다 MCP 서버를 붙이는 옵션이 없지만, 두 CLI 모두 ACP(`agy acp`, `gemini --acp`)의
 * session/new가 클라이언트의 mcpServers를 받는다. 사용자의 전역 설정(~/.gemini)은 고치지 않는다.
 *
 * - 승인: CLI가 물은 것은 승인 카드로 간다. 마에로 자신의 도구는 Claude·Codex처럼 묻지 않는다.
 * - 모드: 자동은 파일 고치기만 허용하는 모드, 수동은 모두 묻는 모드, 읽기 전용은 plan. 그 모드가 없으면 더 묻는 쪽으로 가고, 그것도 없으면 시작하지 않는다.
 *   전부 허용하는 모드(yolo)는 켜지 않는다: 권한 무시에서도 요청마다 이번 한 번만 허용한다.
 * - 로그인(authenticate)은 부르지 않는다: gemini CLI는 그때 사용자 설정 파일을 고친다.
 */
const DEF: AcpAgentDef = {
  id: 'gemini',
  name: 'Gemini',
  company: 'Google',
  mark: 'G',
  good: { ko: '', en: '' },
  bin: [],
  args: [],
  env: {},
  home: [],
  gate: { kind: 'mode', modeId: 'default' },
  login: 'agy login',
  tested: false
}
const SERVER = MCP_SERVER
/** 자동 모드에서 쓰는 "파일 고치기는 묻지 않음" 모드의 이름 (agy, gemini CLI) */
const EDIT_MODES = ['accept-edits', 'auto_edit', 'autoEdit']
const SAFE_MODES = ['default', 'plan', ...EDIT_MODES]

const obj = (v: unknown): Record<string, any> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {})
/** agy 도구 입력의 칸 이름을 공용 이름으로 (보호 파일 검사가 경로와 명령을 알아보게) */
const KEYS: Record<string, string> = { CommandLine: 'command', Cwd: 'cwd', AbsolutePath: 'path', TargetFile: 'file_path', DirectoryPath: 'directory', SearchPath: 'path', Url: 'url' }

export class GeminiAcpSession extends AcpSession {
  private modes: string[] = []
  private curMode = ''
  private curModel = ''
  private models: { ids: string[]; config?: string } = { ids: [] }
  private toldModel = ''

  protected override define(): AcpAgentDef {
    return geminiBackend() === 'agy' ? DEF : { ...DEF, login: 'gemini' }
  }
  protected override canAuth(): boolean {
    return false
  }
  protected override bin(): string {
    return geminiBackend() === 'agy' ? BIN.agy : BIN.gemini
  }
  protected override launchArgs(): string[] {
    const agy = geminiBackend() === 'agy'
    const own = attachDir(this.info.id)
    const dirs = geminiDirs(existsSync(own) ? [own] : [], this.opts.trustedDirs?.() ?? [], agy)
    if (agy) return ['acp', ...dirs.flatMap((d) => ['--add-dir', d])]
    const { model } = this.info
    return ['--acp', ...(model && !isAgyModel(model) ? ['-m', model] : []), ...dirs.map((d) => `--include-directories=${d}`)]
  }
  protected override privates(): PrivatePaths {
    return privatePaths({ agent: 'gemini', cwd: this.info.cwd, ownDir: this.opts.env.GEMINI_CLI_HOME })
  }
  /** 브리지도 이 샌드박스 안에서 돈다: 열어 주지 않으면 토큰을 읽지 못해 죽고, CLI는 도구 목록을 기다리다 멈춘다 */
  protected override bridge(): BridgeOpen | undefined {
    return bridgeOpen(this.opts.mcp?.env)
  }
  protected override sessionParams(): object {
    const { mcp } = this.opts
    return {
      mcpServers: mcp ? [{ name: mcp.name, command: mcp.command, args: mcp.args, env: Object.entries(mcp.env).map(([name, value]) => ({ name, value })) }] : [],
      // agy는 클라이언트의 MCP 도구를 필요할 때만 읽는다: 지휘 도구는 처음부터 보이게 한다
      ...(mcp ? { _meta: { antigravity: { eagerMcpServers: [mcp.name] } } } : {})
    }
  }

  // ── 모드와 모델 ──
  private get wantMode(): string {
    if (this.opts.sandbox === 'read-only') return 'plan'
    return this.mode === 'auto' ? (this.modes.find((m) => EDIT_MODES.includes(m)) ?? 'default') : 'default'
  }

  protected override async prepare(rpc: AcpRpc, sessionId: string, opened: any | null): Promise<void> {
    if (opened) {
      const ids = (l: unknown, k: string): string[] => (Array.isArray(l) ? l.map((x) => obj(x)[k]).filter((x): x is string => typeof x === 'string') : [])
      this.modes = ids(opened.modes?.availableModes, 'id')
      this.curMode = String(opened.modes?.currentModeId ?? '')
      // 모델은 규격의 두 방식(models, configOptions) 가운데 CLI가 알려 준 것으로 고른다.
      // agy 1.6.1은 둘 다 준다: 우리가 쓰는 id(gemini-4-neon-high)는 models에 있고, configOptions의 값은 계열(gemini-4-neon)과 생각 수준으로 나뉘어 있다
      const opt = (Array.isArray(opened.configOptions) ? opened.configOptions : []).map(obj).find((c: any) => c.category === 'model' || c.id === 'model')
      const flat = (Array.isArray(opt?.options) ? opt!.options : []).flatMap((x: any) => (Array.isArray(x?.options) ? x.options : [x]))
      const listed = ids(opened.models?.availableModels, 'modelId')
      this.models = listed.length || !opt ? { ids: listed } : { ids: ids(flat, 'value'), config: String(opt.id) }
      this.curModel = String((this.models.config ? opt?.currentValue : opened.models?.currentModelId) ?? '')
    }
    const want = this.wantMode
    if (this.curMode !== want) {
      // 읽기 전용을 못 켜면 시작하지 않는다. 나머지는 모두 묻는 default로 간다
      await this.askMode(rpc, sessionId, want, null)
      this.curMode = want
    }
    const { model } = this.info
    if (!model || model === this.curModel || model === this.toldModel) return
    if (this.models.ids.includes(model)) {
      await rpc.request(...((this.models.config ? ['session/set_config_option', { sessionId, configId: this.models.config, value: model }] : ['session/set_model', { sessionId, modelId: model }]) as [string, object]), 60_000)
      this.curModel = model
    } else {
      this.toldModel = model
      this.emit({ type: 'notice', text: `Gemini 오케스트레이터에서는 고른 모델(${model})을 쓸 수 없어 CLI의 기본 모델로 이어 갑니다.` })
    }
  }

  protected override modeOk(mode: string): boolean {
    this.curMode = mode
    return SAFE_MODES.includes(mode)
  }

  // ── 도구 ──
  protected override calls(t: AcpTool): GuardCall[] {
    const raw = obj(t.rawInput)
    return super.calls({ ...t, rawInput: Object.fromEntries(Object.entries(raw).map(([k, v]) => [KEYS[k] ?? k, v])) })
  }

  /**
   * 마에로 자신의 도구인가. CLI가 붙인 표시로만 판단하고, 모델이 쓸 수 있는 제목은 보지 않는다.
   * 확실하지 않으면 승인 카드로 간다.
   */
  protected override own(toolCall: any, t: AcpTool): boolean {
    if (!this.opts.mcp) return false
    const mcp = obj(obj(obj(toolCall?._meta)['gemini-cli']).mcp)
    if (typeof mcp.server_name === 'string') return mcp.server_name === SERVER
    const raw = obj(t.rawInput)
    if (t.name === 'call_mcp_tool') return raw.ServerName === SERVER && typeof raw.ToolName === 'string'
    return typeof t.name === 'string' && new RegExp(`^mcp_{1,2}${SERVER}_{1,2}\\w+$`).test(t.name)
  }
}
