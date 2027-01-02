// 폰 원격 화면의 SVG를 한곳에서 관리한다. 이모지·외부 이미지·CDN을 쓰지 않는다.
// 규칙: 24x24 격자, 선 1.5(둥근 끝·non-scaling), 색은 currentColor.
// 일러스트는 96x96(기존) 또는 160x120(A 빈 화면) 격자이고 선은 화면에서 1.5px로 고정된다.
// 스타일은 app.css의 .ic / .gx 가 준다 (CSP가 style 속성을 막으므로 SVG에는 속성 대신 클래스만 쓴다).

import { ACP_AGENTS } from '@shared/acp-agents'
import { AGENT_MARK, agentLogo, type LogoAgent } from '@shared/agent-marks'

const mark = (m: string) => `<text class="logo" x="12" y="17.5" text-anchor="middle" font-size="${m.length > 1 ? 13 : 16}" font-weight="700">${m}</text>`
/** 로고가 있으면 로고, 없으면 글자 (shared/agent-marks.ts) */
export const agentIcon = (a: LogoAgent, logo = agentLogo(a)): string => (logo ? `<path class="logo" fill-rule="evenodd" d="${logo}"/>` : mark(AGENT_MARK[a]))

/** 아이콘 24x24 안쪽 도형. 키 이름이 곧 스프라이트 id(i-이름)다. */
export const ICONS: Record<string, string> = {
  // 시스템·내비게이션 (A: bell settings search new more back chevron-down)
  bell: '<path d="M6 17v-6a6 6 0 0 1 12 0v6M4.5 17h15M10 20.5h4M12 3v2"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/>',
  new: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8.5v7M8.5 12h7"/>',
  more: '<circle cx="5.5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="18.5" cy="12" r="1"/>',
  'chevron-left': '<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  'chevron-right': '<path d="M9.5 5.5L16 12l-6.5 6.5"/>',
  'chevron-down': '<path d="M6 9.5l6 6 6-6"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  // 하단 탭 (A: tab-sessions tab-chats tab-approvals tab-limits tab-screen)
  list: '<circle cx="5.25" cy="6" r="1.75"/><circle cx="5.25" cy="12" r="1.75"/><circle cx="5.25" cy="18" r="1.75"/><path d="M10 6h10M10 12h10M10 18h10"/>',
  chat: '<path d="M7 17l-3 3V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2Z"/>',
  inbox: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 13h5l2 2h4l2-2h5"/>',
  gauge: '<path d="M6.34 18.66A8 8 0 1 1 17.66 18.66"/><path d="M12 13l3.5-3.5"/><circle cx="12" cy="13" r=".75"/>',
  monitor: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/>',
  // 입력창 (A: attach mic send stop queue-add)
  paperclip: '<g transform="rotate(45 12 12)"><path d="M17 9v6a5 5 0 0 1-10 0V7a3 3 0 0 1 6 0v8a1.5 1.5 0 0 1-3 0V9"/></g>',
  'voice-wave': '<path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6"/>',
  send: '<path d="M12 19.5V5M6 11l6-6 6 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  queue: '<path d="M4 6h14M4 11h9M4 16h6M17 12.5v7M13.5 16h7"/>',
  // 승인 (A: approve deny allow-always shield)
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  'allow-always': '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M17.66 2.5v3.84h-3.84"/><path d="M9 12l2 2 4-4"/>',
  'shield-check': '<path d="M12 3l7 3v5.5c0 4.5-3 7.5-7 9.5c-4-2-7-5-7-9.5V6Z"/><path d="M9 12l2 2 4-4"/>',
  'shield-alert': '<path d="M12 3l7 3v5.5c0 4.5-3 7.5-7 9.5c-4-2-7-5-7-9.5V6Z"/><path d="M12 8v4.5M12 15.75v.01"/>',
  // 상태 (A: st-running st-done st-queued st-error st-stopped). 원은 모두 r8
  'st-running': '<circle cx="12" cy="12" r="8" opacity=".35"/><path d="M12 4a8 8 0 0 1 8 8"/>',
  'st-done': '<circle cx="12" cy="12" r="8"/><path d="M8.5 12.25l2.25 2.25 4.75-4.75"/>',
  'st-queued': '<circle cx="12" cy="12" r="8" stroke-dasharray="2 4.28"/>',
  'st-error': '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.5M12 15.75v.01"/>',
  'st-stopped': '<circle cx="12" cy="12" r="8"/><rect x="9" y="9" width="6" height="6" rx="1"/>',
  'check-circle': '<circle cx="12" cy="12" r="8"/><path d="M8.5 12.25l2.25 2.25 4.75-4.75"/>',
  'x-circle': '<circle cx="12" cy="12" r="8"/><path d="M9.5 9.5l5 5M14.5 9.5l-5 5"/>',
  'pause-circle': '<circle cx="12" cy="12" r="8"/><path d="M10 9.5v5M14 9.5v5"/>',
  'clock-circle': '<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2.5"/>',
  spinner: '<path d="M12 4a8 8 0 1 0 8 8"/>',
  alert: '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.5M12 15.75v.01"/>',
  info: '<circle cx="12" cy="12" r="8"/><path d="M12 11v5M12 8.25v.01"/>',
  'circle-dot': '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/>',
  // 모델·엔진 (A: engine-cli engine-web model effort)
  background: '<circle cx="12" cy="12" r="8" stroke-dasharray="2.8 3.483"/>',
  worker: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9.5l2.5 2.5L7 14.5M12 15h5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="3.75" ry="9"/><path d="M3 12h18"/>',
  model: '<rect x="6" y="6" width="12" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M10 3v3M14 3v3M10 18v3M14 18v3M3 10h3M3 14h3M18 10h3M18 14h3"/>',
  effort: '<path d="M6 19v-4M12 19v-8M18 19V5"/>',
  // 동작 (A: copy save share)
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.24 10.88l7.52-3.76M8.24 13.12l7.52 3.76"/>',
  // 아래는 A에 없어 rules.md대로 새로 그렸다: 원·사각(rx 2)·수평수직·45도 선만, 원은 r8 기준
  wifi: '<path d="M4.22 11.22a11 11 0 0 1 15.56 0M7.76 14.76a6 6 0 0 1 8.48 0M12 19v.01"/>',
  'wifi-off': '<path d="M4.22 11.22a11 11 0 0 1 15.56 0M7.76 14.76a6 6 0 0 1 8.48 0M12 19v.01M4.5 4.5l15 15"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 17.5h2"/>',
  rotate: '<path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M17.66 2.5v3.84h-3.84"/>',
  refresh: '<path d="M20 12a8 8 0 0 1-13.66 5.66M4 12a8 8 0 0 1 13.66-5.66"/><path d="M17.66 2.5v3.84h-3.84M6.34 21.5v-3.84h3.84"/>',
  key: '<circle cx="8" cy="16" r="4"/><path d="M11 13l8-8M15.5 8.5l2.5 2.5M13.5 10.5l1.5 1.5"/>',
  power: '<path d="M12 3.5v7M7.5 6.5a7.5 7.5 0 1 0 9 0"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5M12 14.5v2"/>',
  // 비밀값 입력 칸 보기 토글 (rules.md대로 그림)
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
  'eye-off': '<path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.6 3.4M6.6 6.6C3.9 8.3 2.5 12 2.5 12S6 18.5 12 18.5a9.4 9.4 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3.5 3.5l17 17"/>',
  orchestrator: '<circle cx="12" cy="5.5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="18.5" r="2"/><path d="M12 7.5v4.5M6 16.5v-2.5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2.5"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M6.5 6.5v.01M9.5 6.5v.01"/>',
  // 여러 개 만들기: 겹친 사각 두 장 (rules.md의 사각·직선만)
  layers: '<rect x="4" y="8" width="12" height="12" rx="2"/><path d="M8 4h10a2 2 0 0 1 2 2v10M10 11v6M7 14h6"/>',
  play: '<path d="M8.5 5v14l7-7Z"/>',
  pause: '<path d="M9 6v12M15 6v12"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
  fit: '<rect x="7" y="8" width="10" height="8" rx="2"/><path d="M3 8V5a2 2 0 0 1 2-2h3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M21 16v3a2 2 0 0 1-2 2h-3"/>',
  imageplus: '<path d="M13 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M17 3v6M14 6h6"/><path d="M4.5 16.5l4-4 4.5 4.5M14 16l1.5-1.5 4 4"/>',
  image: '<rect x="4" y="4" width="16" height="16" rx="2"/><circle cx="9" cy="9.5" r="1.5"/><path d="M4.5 16.5l4-4 4.5 4.5M14 16l1.5-1.5 4 4"/>',
  camera: '<rect x="3" y="8" width="18" height="12" rx="2"/><path d="M8 8l2-2h4l2 2"/><circle cx="12" cy="14" r="3.5"/>',
  reuse: '<path d="M9 10l-5 5 5 5"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>',
  // 즐겨찾기 (A에 없어 rules.md대로 그림: 좌우 대칭 오각 별)
  star: '<path d="M12 4l2.47 5 5.53.8-4 3.9.94 5.5L12 16.6l-4.94 2.6.94-5.5-4-3.9 5.53-.8Z"/>',
  bookmark: '<path d="M6.5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16L12 15.5Z"/>',
  'bookmark-plus': '<path d="M6.5 21V5a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v16L12 15.5Z"/><path d="M12 6.5v5M9.5 9h5"/>',
  pencil: '<path d="M15 5l4 4L9 19H5v-4Z"/><path d="M12.5 7.5l4 4"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7v11a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V7M10 11v5M14 11v5"/>',
  append: '<path d="M4 6h16M4 11h16M12 15v6M9 18h6"/>',
  replace: '<path d="M4 8h13M14 5l3 3-3 3M20 16H7M10 13l-3 3 3 3"/>',
  minus: '<path d="M5.5 12h13"/>',
  external: '<path d="M14 4h6v6M20 4l-8.5 8.5"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  // 프로젝트 (규칙대로 새로 그림: rx 2, 45도 꺾임)
  circle: '<circle cx="12" cy="12" r="8"/>',
  folder: '<path d="M4 18V7a2 2 0 0 1 2-2h3.5l2.5 2.5h6a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/>',
  'folder-plus': '<path d="M4 18V7a2 2 0 0 1 2-2h3.5l2.5 2.5h6a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M12 11v5.5M9.25 13.75h5.5"/>',
  'folder-x': '<path d="M4 18V7a2 2 0 0 1 2-2h3.5l2.5 2.5h6a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><path d="M10 11.75l4 4M14 11.75l-4 4"/>',
  file: '<path d="M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9Z"/><path d="M13.5 3.5V9H19M9 13h6M9 16.5h4"/>',
  // 계정 (맥은 lucide CircleUserRound)
  user: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="10" r="2.5"/><path d="M7.5 18.5a4.75 4.75 0 0 1 9 0"/>',
  // 에이전트: 회사 로고 (shared/agent-marks.ts), 로고가 없는 에이전트는 글자 (shared/acp-agents.ts). 선이 아니라 채움이라 .logo가 currentColor로 칠한다
  'agent-claude': agentIcon('claude'),
  'agent-codex': agentIcon('codex'),
  'agent-gemini': agentIcon('gemini'),
  ...Object.fromEntries(ACP_AGENTS.map((a) => [`agent-${a.id}`, mark(a.mark)]))
}

/** 일러스트(기본 96x96, WIDE에 든 것은 160x120). 스프라이트 id는 g-이름 */
export const ILLUSTRATIONS: Record<string, string> = {
  // 빈 상태 (A: empty-chats, 160x120). 강조 요소 하나만 .acc(강조색)
  empty:
    '<path d="M20 104h120" stroke-dasharray="2 6" opacity=".35"/><path d="M126 22v8M122 26h8" opacity=".45"/><circle cx="30" cy="30" r="3" opacity=".45"/><path d="M30 26h52a6 6 0 0 1 6 6v32a6 6 0 0 1-6 6H42l-10 10V70h-2a6 6 0 0 1-6-6V32a6 6 0 0 1 6-6Z"/><path d="M36 40h40M36 48h28M36 56h16" opacity=".5"/><g class="g-acc"><path d="M102 50h30a6 6 0 0 1 6 6v20a6 6 0 0 1-6 6h-2v8l-8-8h-20a6 6 0 0 1-6-6V56a6 6 0 0 1 6-6Z"/><circle cx="107" cy="66" r="1.5"/><circle cx="117" cy="66" r="1.5"/><circle cx="127" cy="66" r="1.5"/></g>',
  // 승인 내역 없음 (A: empty-approvals, 160x120)
  'empty-approvals':
    '<path d="M20 104h120" stroke-dasharray="2 6" opacity=".35"/><path d="M128 24l6 6M134 24l-6 6" opacity=".45"/><circle cx="28" cy="34" r="3" opacity=".45"/><path d="M46 34h68a6 6 0 0 1 6 6v44a6 6 0 0 1-6 6H46a6 6 0 0 1-6-6V40a6 6 0 0 1 6-6Z"/><path d="M40 64h24l6 6h20l6-6h24"/><g class="g-acc"><circle cx="80" cy="48" r="9"/><path d="M75.75 48l3 3 5.5-5.5"/></g><path d="M58 78h44" opacity=".35"/>',
  // 연결 끊김: 끊어진 신호
  offline: '<path d="M14 40a48 48 0 0 1 68 0M26 53a31 31 0 0 1 44 0M38 66a14 14 0 0 1 20 0M48 78v.01"/><path d="M20 84 76 12"/>',
  // 오류: 금이 간 화면과 느낌표
  error: '<rect x="14" y="16" width="68" height="52" rx="11"/><path d="M48 30v18M48 57v.01M36 82h24M48 68v14"/>',
  // 로그인: 폰과 맥이 선으로 이어진 모양
  link: '<rect x="12" y="26" width="42" height="30" rx="6"/><path d="M26 64h14M33 56v8"/><rect x="62" y="34" width="22" height="40" rx="6"/><path d="M70 66h6M54 42h8M54 50h8"/>'
}

/** 160x120 격자로 그린 일러스트(세트 A 빈 화면) */
const WIDE = new Set(['empty', 'empty-approvals'])

/** 한 번만 문서에 넣는 SVG 스프라이트. <use href="#i-mic"> 처럼 쓴다 */
export function spriteSvg(): string {
  const box = (id: string) => (id.startsWith('g-') ? (WIDE.has(id.slice(2)) ? '0 0 160 120' : '0 0 96 96') : '0 0 24 24')
  const sym = (id: string, body: string) => `<symbol id="${id}" viewBox="${box(id)}">${body}</symbol>`
  const all = [...Object.entries(ICONS).map(([k, v]) => sym('i-' + k, v)), ...Object.entries(ILLUSTRATIONS).map(([k, v]) => sym('g-' + k, v))]
  return `<svg class="sprite" width="0" height="0" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg"><defs>${all.join('')}</defs></svg>`
}
