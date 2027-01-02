import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from '../lib/toast'
import { ReactFlow, Background, Controls, Edge, Handle, Node, NodeProps, Position, MarkerType, type ReactFlowInstance } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { Bot, Cable, Check, ChevronDown, ChevronRight, Clock, Eye, EyeOff, Monitor, RotateCcw, SquareTerminal, Trash2, Wrench } from 'lucide-react'
import type { MacWork } from '@shared/mac-work'
import type { ChatEvent, ChatInfo, ClosedWorkerView, GraphPulse, WorkerNotifyState } from '@shared/types'
import { cn } from '../lib/cn'
import { applyToolEvent, dropRunning, expireTools, runningCount, type ToolMap, type ToolState } from '../lib/toolNodes'
import { closedAsInfo, graphWorkers, workAsInfo } from '../lib/graphWorkers'
import { applySizes, withSizes, type NodeSizes } from '../lib/graphSizes'
import { commandNodes, layoutSubagents, runningByOwner, runningSubagents, type OwnerPos } from '../lib/subagentNodes'
import { useSubagents } from '../lib/useSubagents'
import { SubagentMoreNode, SubagentNode, SubagentPanel } from './SubagentNode'
import { shownStatus, type ShownStatus } from '@shared/background'
import { AgentMark, AGENT_NAME, StatusBadge, STATUS_VAR } from '../ui/status'
import { tr, useLang } from '../lib/i18n'

interface Props {
  root: ChatInfo
  workers: ChatInfo[]
  /** 다른 맥에 맡긴 일. 누르면 그 맥의 대화를 연다 */
  far?: MacWork[]
  onFar?(work: MacWork): void
  selected: string | null
  onSelect(id: string | null): void
  /** 닫힌 작업자를 다시 열었을 때 (그 탭을 선택하려고) */
  onReopened?(info: ChatInfo): void
  /** 펼친 상태의 높이(px). 없으면 기본 비율 */
  height?: number
  /** 아래 경계에 얹는 높이 조절 핸들 (접히면 그리지 않는다) */
  handle?: ReactNode
}

const COLLAPSE_KEY = 'sessionGraphCollapsed'
const HIDE_CLOSED_KEY = 'sessionGraphHideClosed'
/** 완료된 도구 노드를 남겨 두는 시간(ms) */
const TOOL_LINGER = 1500

type SessionData = { info: ChatInfo; status: ShownStatus; kind: 'main' | 'worker'; selected: boolean; closed?: boolean; mac?: string; notify?: WorkerNotifyState; busy?: { subagents: number; commands: number } }

/** 세션 노드: 에이전트 점·이름·상태와 제목. 테두리 색이 상태를 나타낸다 */
function SessionNode({ data }: NodeProps<Node<SessionData>>) {
  const { info, status, kind, selected, closed, mac, notify, busy } = data
  return (
    <div
      className={cn(
        'w-48 rounded-lg border bg-elevated px-3 py-2 text-left transition-shadow',
        kind === 'worker' && !closed && 'animate-pop',
        closed && 'border-dashed opacity-60',
        selected && 'ring-2 ring-accent/50'
      )}
      style={{ borderColor: STATUS_VAR[status] }}
    >
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-1.5">
        <AgentMark agent={info.agent} />
        <span className="text-sm font-semibold">{kind === 'main' ? tr('main') : AGENT_NAME[info.agent]}</span>
        <StatusBadge status={status} className="ml-auto text-xs" />
        {closed && <span className="rounded-sm bg-hover px-1 text-xs text-fg-faint">{tr('closed')}</span>}
        {notify === 'delivered' && <Check size={14} strokeWidth={1.5} className="shrink-0 text-success" aria-label={tr('deliveredToTheOrchestrator')} />}
        {notify === 'pending' && <Clock size={14} strokeWidth={1.5} className="shrink-0 text-warning" aria-label={tr('waitingToDeliverToThe')} />}
      </div>
      <div className="mt-1 flex items-center gap-2 text-xs text-fg-muted">
        {mac && (
          <span data-node-mac className="inline-flex max-w-20 shrink-0 items-center gap-1 text-fg" title={mac}>
            <Monitor size={12} strokeWidth={1.5} className="shrink-0" aria-hidden />
            <span className="truncate">{mac}</span>
          </span>
        )}
        <span className="min-w-0 flex-1 truncate">{kind === 'main' && !info.named ? `${AGENT_NAME[info.agent]}${info.role === 'orchestrator' ? tr('orchestrator2') : ''}` : info.title}</span>
        {!!busy?.subagents && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-accent" role="img" aria-label={tr('subagentsRunning', { n: busy.subagents })} title={tr('subagentsRunning', { n: busy.subagents })}>
            <Bot size={12} strokeWidth={1.5} />{busy.subagents}
          </span>
        )}
        {!!busy?.commands && (
          <span className="inline-flex shrink-0 items-center gap-0.5 text-accent" role="img" aria-label={tr('commandsRunning', { n: busy.commands })} title={tr('commandsRunning', { n: busy.commands })}>
            <SquareTerminal size={12} strokeWidth={1.5} />{busy.commands}
          </span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
      {kind === 'main' && <Handle id="side" type="source" position={Position.Right} className="opacity-0" />}
    </div>
  )
}

/** 메인과 작업자 사이의 MCP 브리지 노드 */
function BridgeNode({ data }: NodeProps<Node<{ label: string; busy: boolean }>>) {
  return (
    <div className="w-44 rounded-lg border border-dashed border-line-strong bg-panel px-3 py-2">
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-1.5 text-sm font-semibold">
        <Cable size={14} strokeWidth={1.5} className="text-fg-muted" />{tr('appBridge')}
      </div>
      <div className={cn('mt-1 truncate text-xs', data.busy ? 'text-fg-muted' : 'text-fg-faint')}>{data.label}</div>
      <Handle type="source" position={Position.Bottom} className="opacity-0" />
    </div>
  )
}

/** 브리지 아래에서 실행 중인 도구 노드 */
function ToolNode({ data }: NodeProps<Node<{ name: string; status: ToolState['status'] }>>) {
  const color = data.status === 'failed' ? 'var(--color-danger)' : undefined
  return (
    <div className="w-40 animate-pop rounded-lg border bg-elevated px-2.5 py-1.5" style={{ borderColor: color }}>
      <Handle type="target" position={Position.Top} className="opacity-0" />
      <div className="flex items-center gap-1.5 text-xs">
        <Wrench size={14} strokeWidth={1.5} className="shrink-0 text-fg-muted" />
        <span className="truncate font-semibold">{data.name}</span>
      </div>
    </div>
  )
}

const nodeTypes = { session: SessionNode, bridge: BridgeNode, tool: ToolNode, subagent: SubagentNode, subagentMore: SubagentMoreNode }
const NO_FAR: MacWork[] = []
const FIT = { padding: '20px' as const, maxZoom: 1, duration: 0 }

/** 메인, 브리지, 작업자로 이어지는 세션 그래프 (React Flow) */
export default function SessionGraph({ root, workers: liveWorkers, far = NO_FAR, onFar, selected, onSelect, onReopened, height, handle }: Props) {
  const lang = useLang()
  const [pulses, setPulses] = useState<Record<string, number>>({})
  const [tools, setTools] = useState<ToolMap>(new Map())
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(COLLAPSE_KEY) === '1')
  useEffect(() => localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0'), [collapsed])
  const [hideClosed, setHideClosed] = useState(() => localStorage.getItem(HIDE_CLOSED_KEY) === '1')
  useEffect(() => localStorage.setItem(HIDE_CLOSED_KEY, hideClosed ? '1' : '0'), [hideClosed])
  // 탭은 닫혔지만 기록으로 남은 작업자. 닫힘 알림이나 살아 있는 작업자 수가 바뀌면(되살림 포함) 다시 읽는다
  const [closedList, setClosedList] = useState<ClosedWorkerView[]>([])
  const [closedTick, setClosedTick] = useState(0)
  useEffect(() => window.api.chat.onWorkerClosed(() => setClosedTick((n) => n + 1)), [])
  useEffect(() => {
    let alive = true
    void window.api.chat.closedWorkers(root.id).then((l) => alive && setClosedList(l))
    return () => {
      alive = false
    }
  }, [root.id, closedTick, liveWorkers.length])
  // 작업자 완료가 지휘자에게 전달됐는지 (전달됨 = 체크, 대기 = 시계)
  const [notifyMap, setNotifyMap] = useState<Record<string, WorkerNotifyState>>({})
  const [notifyTick, setNotifyTick] = useState(0)
  useEffect(() => window.api.chat.onWorkerNotify((n) => n.rootId === root.id && setNotifyTick((v) => v + 1)), [root.id])
  useEffect(() => {
    let alive = true
    void window.api.chat.workerNotify(root.id).then((m) => alive && setNotifyMap(m))
    return () => {
      alive = false
    }
  }, [root.id, notifyTick, liveWorkers.length, closedTick])
  const graphItems = useMemo(() => graphWorkers(liveWorkers, closedList, hideClosed), [liveWorkers, closedList, hideClosed])
  const local = useMemo(() => graphItems.map((g) => (g.closed ? closedAsInfo(g.view) : g.info)), [graphItems])
  const workers = useMemo(() => [...local, ...far.map(workAsInfo)], [local, far])
  const closedIds = useMemo(() => new Set(graphItems.filter((g) => g.closed).map((g) => g.id)), [graphItems])
  const closedTotal = closedList.length
  const [menu, setMenu] = useState<{ x: number; y: number; view: ClosedWorkerView } | null>(null)
  async function reopen(view: ClosedWorkerView) {
    setMenu(null)
    const r = await window.api.chat.reopenWorker(root.id, view.id)
    if (!r.ok) return toast.error(tr('cantReopen'), { description: r.reason })
    setClosedTick((n) => n + 1)
    onReopened?.(r.info)
  }
  // Claude Agent 도구가 띄운 서브에이전트 (점선 노드). 소유자별로 3개를 넘으면 접는다
  const { list: agentList, commands } = useSubagents(root.id)
  const subList = useMemo(() => [...agentList, ...commandNodes(commands)], [agentList, commands, lang])
  const commandTotal = subList.length - agentList.length
  // 노드를 새로 만들어도 이미 잰 크기를 지킨다 (안 그러면 React Flow가 노드를 숨긴다)
  const [sizes, setSizes] = useState<NodeSizes>({})
  const [subExpanded, setSubExpanded] = useState<Set<string>>(new Set())
  const [subOpen, setSubOpen] = useState<string | null>(null)
  const openSub = subOpen ? subList.find((s) => s.id === subOpen) : undefined
  const wrapRef = useRef<HTMLDivElement>(null)
  const flowRef = useRef<ReactFlowInstance | null>(null)

  // 패널 크기가 바뀌거나 작업자가 늘면 그래프를 다시 화면에 맞춘다
  useEffect(() => {
    const fit = () => flowRef.current?.fitView(FIT)
    // 노드 크기 측정이 끝난 뒤에도 한 번 더 맞춘다
    const timers = [60, 250, 600].map((ms) => setTimeout(fit, ms))
    const ro = new ResizeObserver(() => requestAnimationFrame(fit))
    if (wrapRef.current) ro.observe(wrapRef.current)
    return () => {
      timers.forEach(clearTimeout)
      ro.disconnect()
    }
  }, [workers.length, tools.size, collapsed, subList.length])

  // 이 채팅의 브리지 도구 이벤트를 모은다. 완료된 도구는 잠시 뒤 지운다
  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>()
    const off = window.api.chat.onEvent((id: string, ev: ChatEvent) => {
      if (id !== root.id) return
      if (ev.type === 'turn-done') return setTools(dropRunning)
      if (ev.type !== 'tool') return
      setTools((cur) => applyToolEvent(cur, ev, Date.now()))
      if (ev.status !== 'running') {
        const t = setTimeout(() => {
          timers.delete(t)
          setTools((cur) => {
            if (!cur.has(ev.toolId)) return cur
            const next = new Map(cur)
            next.delete(ev.toolId)
            return next
          })
        }, TOOL_LINGER)
        timers.add(t)
      }
    })
    return () => {
      off()
      timers.forEach(clearTimeout)
    }
  }, [root.id])

  // 대화가 실행 중이 아니면(중지·오류·종료) 남은 running 노드를 비운다
  useEffect(() => {
    if (root.status !== 'running') setTools(dropRunning)
  }, [root.status])

  // 안전장치: 완료 이벤트가 끝내 오지 않은 노드는 TTL 뒤 강제로 지운다
  useEffect(() => {
    const iv = setInterval(() => {
      setTools((cur) => {
        const { map, expired } = expireTools(cur, Date.now())
        if (import.meta.env?.DEV) for (const [tid, t] of expired) console.warn(`[session-graph] 도구 노드 TTL 만료로 강제 제거: ${t.name} (toolId ${tid}) — 완료/실패 이벤트가 누락됐습니다`)
        return map
      })
    }, 30_000)
    return () => clearInterval(iv)
  }, [])

  useEffect(
    () =>
      window.api.chat.onPulse((p: GraphPulse) => {
        const wid = p.from === root.id ? p.to : p.from
        setPulses((cur) => ({ ...cur, [wid]: Date.now() }))
        setTimeout(() => setPulses((cur) => ({ ...cur })), 1600)
      }),
    [root.id]
  )

  const { nodes, edges } = useMemo(() => {
    const bridgeId = `bridge:${root.id}`
    const n = workers.length
    const gap = 216
    const startX = n > 0 ? -((n - 1) * gap) / 2 : 0
    const toolList = [...tools.entries()]
    const runningTools = toolList.filter(([, t]) => t.status === 'running')
    const bridgeLabel =
      runningTools.length > 0
        ? tr('running4', { v: runningTools.map(([, t]) => t.name).join(', ') })
        : root.role === 'orchestrator'
          ? 'MCP · spawn / wait / send'
          : tr('waiting3')
    const tgap = 168
    const toolStartX = -((toolList.length - 1) * tgap) / 2
    const ownerPos = new Map<string, OwnerPos>([[root.id, { x: -96, y: 0, main: true }]])
    workers.forEach((w, i) => ownerPos.set(w.id, { x: startX + i * gap - 96, y: 210, main: false }))
    const busy = runningByOwner(subList)
    const subLayout = layoutSubagents(subList, ownerPos, subExpanded, toolList.length > 0 ? 380 : 340)
    const nodes: Node[] = [
      { id: root.id, type: 'session', position: { x: -96, y: 0 }, data: { info: root, status: shownStatus(root, local), kind: 'main', selected: selected === null, busy: busy.get(root.id) } },
      { id: bridgeId, type: 'bridge', position: { x: -88, y: 100 }, data: { label: bridgeLabel, busy: runningTools.length > 0 }, selectable: false },
      ...workers.map((w, i) => ({
        id: w.id,
        type: 'session',
        position: { x: startX + i * gap - 96, y: 210 },
        data: { info: w, status: closedIds.has(w.id) ? w.status : shownStatus(w, []), kind: 'worker', selected: selected === w.id, closed: closedIds.has(w.id), mac: far.find((x) => x.id === w.id)?.macName, notify: far.find((x) => x.id === w.id)?.notify ?? notifyMap[w.id], busy: busy.get(w.id) }
      })),
      ...toolList.map(([tid, t], i) => ({
        id: `tool:${tid}`,
        type: 'tool',
        position: { x: toolStartX + i * tgap - 80, y: n > 0 ? 330 : 210 },
        data: { name: t.name, status: t.status },
        selectable: false
      })),
      ...subLayout.nodes.map((s) => ({
        id: s.id,
        type: s.sub ? 'subagent' : 'subagentMore',
        position: { x: s.x, y: s.y },
        data: s.sub ? { sub: s.sub, selected: subOpen === s.sub.id } : { hidden: s.more!.hidden, expanded: s.more!.expanded },
        selectable: false
      }))
    ]
    const now = Date.now()
    const active = workers.some((w) => w.status === 'running' && !closedIds.has(w.id)) || root.status === 'running' || runningTools.length > 0
    const edges: Edge[] = [
      { id: 'e-main', source: root.id, target: bridgeId, animated: active, style: { stroke: 'var(--color-line-strong)', strokeWidth: 1.5 } },
      ...toolList.map(([tid, t]) => ({
        id: `e-tool:${tid}`,
        source: bridgeId,
        target: `tool:${tid}`,
        animated: t.status === 'running',
        style: { stroke: 'var(--color-line-strong)', strokeWidth: 1.5 },
        markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--color-line-strong)', width: 16, height: 16 }
      })),
      ...subLayout.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        // 메인의 서브에이전트는 오른쪽에 놓이므로 옆면끼리 잇는다
        ...(e.source === root.id ? { sourceHandle: 'side', targetHandle: 'side' } : {}),
        animated: e.status === 'running',
        style: { stroke: STATUS_VAR[e.status], strokeWidth: 1.5, strokeDasharray: '4 4' }
      })),
      ...workers.map((w) => {
        const pulsing = now - (pulses[w.id] || 0) < 1500
        return {
          id: `e-${w.id}`,
          source: bridgeId,
          target: w.id,
          animated: !closedIds.has(w.id) && (w.status === 'running' || pulsing),
          style: { stroke: STATUS_VAR[w.status], strokeWidth: pulsing ? 2.5 : 1.5, ...(closedIds.has(w.id) ? { strokeDasharray: '4 4', opacity: 0.6 } : {}) },
          markerEnd: { type: MarkerType.ArrowClosed, color: STATUS_VAR[w.status], width: 16, height: 16 }
        }
      })
    ]
    return { nodes, edges }
  }, [root, local, workers, far, closedIds, notifyMap, pulses, selected, tools, subList, subExpanded, subOpen, lang])
  const sizedNodes = useMemo(() => withSizes(nodes, sizes), [nodes, sizes])

  return (
    <div
      className={cn('relative flex shrink-0 flex-col border-b border-line-subtle', !collapsed && height === undefined && 'h-[42%] min-h-56')}
      style={!collapsed && height !== undefined ? { height } : undefined}
    >
      <div className="flex h-7 shrink-0 items-center gap-1.5 pr-2">
        <button
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          className="flex h-7 min-w-0 items-center gap-1.5 px-2 text-xs text-fg-muted transition-colors hover:text-fg"
        >
          {collapsed ? <ChevronRight size={16} strokeWidth={1.5} /> : <ChevronDown size={16} strokeWidth={1.5} />}
          {tr('sessionGraph')}
          {collapsed && runningCount(tools) > 0 && <span className="text-fg-faint">{tr('runningCountText', { runningCount: runningCount(tools) })}</span>}
          {agentList.length > 0 && (
            <span className="text-fg-faint">
              {tr('nVText', { n: agentList.length, v: runningSubagents(agentList) > 0 ? tr('running5', { runningSubagents: runningSubagents(agentList) }) : '' })}
            </span>
          )}
          {commandTotal > 0 && <span className="text-fg-faint">{tr('commandCount', { n: commandTotal })}</span>}
        </button>
        {closedTotal > 0 && (
          <button
            onClick={() => setHideClosed((v) => !v)}
            aria-pressed={hideClosed}
            title={hideClosed ? tr('showClosedWorkerNodesAgain') : tr('hideClosedWorkerNodesRecords')}
            className="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-xs text-fg-faint transition-colors hover:bg-hover hover:text-fg"
          >
            {hideClosed ? <Eye size={12} strokeWidth={1.5} /> : <EyeOff size={12} strokeWidth={1.5} />}{tr('closed2', { closedTotal, v: hideClosed ? tr('show') : tr('hide') })}
          </button>
        )}
        {tools.size > 0 && (
          <button
            onClick={() => setTools(new Map())}
            title={tr('removeAllToolNodesFrom')}
            className="inline-flex h-5 items-center gap-1 rounded-sm px-1.5 text-xs text-fg-faint transition-colors hover:bg-hover hover:text-fg"
          >
            <Trash2 size={12} strokeWidth={1.5} />{tr('clear2', { size: tools.size })}
          </button>
        )}
      </div>
      {!collapsed && (
      <div ref={wrapRef} className="min-h-0 flex-1">
      <ReactFlow
        onInit={(inst) => {
          flowRef.current = inst as unknown as ReactFlowInstance
        }}
        nodes={sizedNodes}
        onNodesChange={(ch) => setSizes((cur) => applySizes(cur, ch))}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={FIT}
        nodesDraggable
        nodesConnectable={false}
        onNodeClick={(e, node) => {
          if (node.id.startsWith('sub:')) {
            setMenu(null)
            return setSubOpen((cur) => (cur === node.id.slice(4) ? null : node.id.slice(4)))
          }
          if (node.id.startsWith('submore:')) {
            const owner = node.id.slice('submore:'.length)
            return setSubExpanded((cur) => {
              const next = new Set(cur)
              if (!next.delete(owner)) next.add(owner)
              return next
            })
          }
          const away = far.find((w) => w.id === node.id)
          if (away) return onFar?.(away)
          const cv = closedList.find((c) => c.id === node.id)
          if (cv && closedIds.has(node.id)) return setMenu({ x: e.clientX, y: e.clientY, view: cv })
          setMenu(null)
          if (node.id === root.id) onSelect(null)
          else if (!node.id.startsWith('bridge:')) onSelect(node.id)
        }}
        onNodeDoubleClick={(_e, node) => {
          const cv = closedList.find((c) => c.id === node.id)
          if (cv && closedIds.has(node.id) && cv.resumable) void reopen(cv)
        }}
        onPaneClick={() => (setMenu(null), setSubOpen(null))}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={16} size={1} />
        <Controls showInteractive={false} position="top-right" />
      </ReactFlow>
      </div>
      )}
      {!collapsed && handle}
      {openSub && !collapsed && <SubagentPanel sub={openSub} onClose={() => setSubOpen(null)} />}
      {menu && (
        <div role="menu" style={{ left: menu.x, top: menu.y }} className="fixed z-50 w-64 rounded-lg bg-overlay p-1 shadow-overlay">
          <div className="px-2 py-1 text-xs text-fg-muted">
            <div className="truncate font-semibold text-fg">{menu.view.title}</div>
            <div className="mt-0.5 line-clamp-4 whitespace-pre-wrap break-words">{menu.view.lastMessage || tr('noReport')}</div>
          </div>
          <button
            role="menuitem"
            disabled={!menu.view.resumable}
            title={menu.view.resumable ? undefined : tr('closedBeforeItsFirstReply')}
            onClick={() => void reopen(menu.view)}
            className="flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-left text-base text-fg hover:bg-active disabled:text-fg-faint disabled:hover:bg-transparent"
          >
            <RotateCcw size={16} strokeWidth={1.5} />{tr('reopen2')}
          </button>
        </div>
      )}
    </div>
  )
}
