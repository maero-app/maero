// 폰 채팅의 사용자 자리 메시지 출처 판별(/msgsource.js). shared/message-source.ts의 ES5 거울이다.
// tests/unit/hide-autodelivery.test.ts가 이 코드와 shared 구현이 같은 결과를 내는지 비교한다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
// 자동 전달은 말풍선 대신 숨기거나 작은 시스템 줄로 접고, 음성 대화 전달은 사용자 원문 문장만 보인다 (화면 표시만, 모델 입력과는 무관).
import { APPROVAL_HEAD } from '@shared/approval-mode'
import { AI_TYPED_HEAD } from '@shared/message-source'
import { phoneText } from './phone-i18n'

export const MSGSOURCE_CSS = String.raw`
.dlv{align-self:center;display:flex;flex-direction:column;align-items:center;max-width:100%}
.dlv>button{display:inline-flex;align-items:center;gap:4px;min-height:var(--tap);padding:0 var(--s2);border:0;background:transparent;border-radius:var(--r-s);color:var(--ink-3);font:500 var(--fs-foot)/1 var(--sans)}
.dlv>button:active{background:var(--acc-soft)}
.dlv>button .ic{width:14px;height:14px;transition:transform .15s}
.dlv.open>button .ic{transform:rotate(90deg)}
.dlv pre{margin:2px 0 0;max-height:50vh;overflow:auto;white-space:pre-wrap;word-break:break-word;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-s);padding:var(--s2) var(--s3);color:var(--ink-2);font:400 var(--fs-foot)/1.5 var(--mono)}
.mwrap.user .vtag{display:flex;align-items:center;gap:4px;align-self:flex-end;color:var(--ink-3);font-size:var(--fs-foot)}
`

export const MSGSOURCE_JS = phoneText(String.raw`(function () {
  'use strict'
  var AUTO_HEAD = '[마에로 자동 전달]'
  var VOICE_HEAD = '[음성 대화 전달]'
  var MAC_HEAD = '[다른 맥의 AI가 보낸 지시]'
  var MAC_MARK = '\n\n[맡긴 일]\n'
  var AI_HEAD = ${JSON.stringify(AI_TYPED_HEAD)}
  var AI_MARK = '\n\n[보낸 글]\n'
  var CARRIED_MARK = '\n\n[사용자 메시지]\n'
  var APPROVAL_HEAD = new RegExp(${JSON.stringify(APPROVAL_HEAD)})
  var RULES_BLOCK = /^\[절대 규칙 — 반드시 지킬 것\]\n[\s\S]*?\n\[\/절대 규칙\]\n\n/
  var VOICE_ASR = /^사용자 원문\([^)\n]*\):\s*"(.*)"\s*$/m
  function source(m) {
    if (!m) return undefined
    if (m.source === 'auto-delivery' || m.source === 'voice-handoff' || m.source === 'mac-work' || m.source === 'ai-typed') return m.source
    var t = String(m.text || '').replace(APPROVAL_HEAD, '').replace(RULES_BLOCK, '').replace(/^\s+/, '')
    if (t.indexOf(AUTO_HEAD) === 0) return t.indexOf(CARRIED_MARK) >= 0 ? undefined : 'auto-delivery'
    if (t.indexOf(VOICE_HEAD) === 0) return 'voice-handoff'
    if (t.indexOf(MAC_HEAD) === 0) return 'mac-work'
    if (t.indexOf(AI_HEAD) === 0) return 'ai-typed'
    return undefined
  }
  function voiceAsr(text) {
    var r = VOICE_ASR.exec(String(text || ''))
    return r ? r[1] : null
  }
  function display(m) {
    var s = source(m)
    var t = String((m && m.text) || '')
    if (s === 'auto-delivery') return null
    if (s === 'voice-handoff') { var a = voiceAsr(t); return a === null ? t : a }
    if (s === 'mac-work') { var i = t.indexOf(MAC_HEAD) === 0 ? t.indexOf(MAC_MARK) : -1; return i < 0 ? t : t.slice(i + MAC_MARK.length) }
    if (s === 'ai-typed') { var j = t.indexOf(AI_HEAD) === 0 ? t.indexOf(AI_MARK) : -1; return j < 0 ? t : t.slice(j + AI_MARK.length) }
    return t
  }
  function count(re, text) { var r = String(text || '').match(re); return r ? r.length : 0 }
  function pad(n) { return (n < 10 ? '0' : '') + n }
  function label(text, at) {
    var w = count(/^\[작업자 완료\]/gm, text)
    var sa = count(/^\[서브에이전트 완료\]/gm, text)
    var hm = /끝난 작업 (\d+)건/.exec(String(text || ''))
    var total = w + sa || (hm ? Number(hm[1]) : 0)
    var parts = []
    if (w) parts.push(T('vText2', { v: w }))
    if (sa) parts.push(T('saText', { sa: sa }))
    var head = parts.length ? T('done2', { parts: parts.join(' · ') }) : total ? T('done3', { total: total }) : T('workCompleted')
    if (!at) return head
    var d = new Date(at)
    return head + ' · ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  }
  window.RideMsgSource = { source: source, display: display, voiceAsr: voiceAsr, label: label }
})()
`)
