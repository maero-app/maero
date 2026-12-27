import { tr } from './i18n'
export * from '@shared/toolGroups'

/** 도구 표시 방식: group=한 줄 요약으로 접기(기본), lines=도구마다 한 줄 카드, open=카드를 모두 펼침 */
export type ToolDisplay = 'group' | 'lines' | 'open'
export const TOOL_DISPLAY_LABEL: Record<ToolDisplay, string> = { get group() { return tr('collapseOneLineSummary') }, get lines() { return tr('oneLineEach') }, get open() { return tr('expandAll') } }
export const isToolDisplay = (v: unknown): v is ToolDisplay => v === 'group' || v === 'lines' || v === 'open'
