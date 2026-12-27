import { clearDraft, getDraft, setDraft } from './settingsDrafts'

/**
 * 절대 규칙의 쓰다 만 글. 글은 settingsDrafts에 두고, 여기에는 그 글이 시작된 버전을 둔다.
 * 그사이 폰에서 저장해 버전이 달라졌으면(stale) 저장하지 않고 어느 글을 남길지 고르게 한다.
 */
const bases = new Map<string, string>()

export interface RuleDoc {
  key: string
  text: string
  version: string
}
export interface RuleDraft {
  value: string
  dirty: boolean
  stale: boolean
  /** 저장할 때 보낼 버전 */
  base: string
}

export function ruleDraft(d: RuleDoc): RuleDraft {
  const t = getDraft(d.key)
  const dirty = t !== undefined && t !== d.text
  const base = (dirty && bases.get(d.key)) || d.version
  return { value: dirty ? t : d.text, dirty, stale: dirty && base !== d.version, base }
}
export function editRule(d: RuleDoc, value: string): void {
  // 쓰기 시작한 때의 버전을 붙잡아 둔다
  if (!ruleDraft(d).dirty) bases.set(d.key, d.version)
  setDraft(d.key, value, d.text)
}
export function dropRule(key: string): void {
  bases.delete(key)
  clearDraft(key)
}
/** 내가 쓴 글을 남긴다: 지금 저장된 글을 본 것으로 친다 */
export function keepMine(d: RuleDoc): void {
  bases.set(d.key, d.version)
}
