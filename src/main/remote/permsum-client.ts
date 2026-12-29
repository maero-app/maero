// 승인 카드와 처리 내역의 도구 이름·내용을 사람 말로 바꾸는 폰 클라이언트(/permsum.js → window.RidePermSum).
// 도구 이름과 원문(JSON)은 raw로 돌려주고 화면에서는 "원문 보기"로 접는다. 명령·주소·경로처럼 판단에 필요한 내용은 접지 않는다. 결과는 textContent로만 그린다.
// DOM을 쓰지 않으므로 tests/unit/phone-markdown.test.ts가 vm으로 직접 검사한다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { MCP_PREFIX } from '@shared/identity'
import { phoneText } from './phone-i18n'


export const PERMSUM_JS = phoneText(String.raw`(function () {
  'use strict'
  var MAX = 140
  function cut(t) { t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim(); return t.length > MAX ? t.slice(0, MAX - 1) + '…' : t }
  function base(p) { var s = String(p || ''); var i = s.lastIndexOf('/'); return i >= 0 && i < s.length - 1 ? s.slice(i + 1) : s }
  function short(p) { var s = String(p || ''); var parts = s.split('/').filter(Boolean); return parts.length > 2 ? '…/' + parts.slice(-2).join('/') : s }
  // 도구별 요약 규칙. 모르는 도구는 첫 글자 값 하나
  var RULES = {
    AskUserQuestion: function (j) { var q = j.questions && j.questions[0]; return q && q.question ? T('question', { question: q.question, v: j.questions.length > 1 ? T('andMore3', { v: j.questions.length - 1 }) : '' }) : '' },
    Bash: function (j) { return j.command ? T('command', { command: j.command }) : '' },
    Read: function (j) { return j.file_path ? T('read', { filepath: short(j.file_path) }) : '' },
    Write: function (j) { return j.file_path ? T('newFile', { filepath: short(j.file_path) }) : '' },
    Edit: function (j) { return j.file_path ? T('edit2', { filepath: short(j.file_path) }) : '' },
    MultiEdit: function (j) { return j.file_path ? T('edit3', { filepath: short(j.file_path), v: j.edits ? T('nText3', { n: j.edits.length }) : '' }) : '' },
    NotebookEdit: function (j) { return j.notebook_path ? T('editNotebook', { base: base(j.notebook_path) }) : '' },
    WebFetch: function (j) { return j.url ? T('readWebPage', { url: j.url }) : '' },
    WebSearch: function (j) { return j.query ? T('webSearch', { query: j.query }) : '' },
    Glob: function (j) { return j.pattern ? T('findFiles', { pattern: j.pattern }) : '' },
    Grep: function (j) { return j.pattern ? T('searchContents', { pattern: j.pattern }) : '' },
    Agent: function (j) { return j.description ? T('subtask', { description: j.description }) : '' },
    Task: function (j) { return j.description ? T('subtask', { description: j.description }) : '' }
  }
  // 하려는 일을 앞에 보인다. 여기 없는 도구는 원래 이름을 그대로 보인다
  var NAMES = {
    AskUserQuestion: T('askAQuestion'), Bash: T('runACommand'), Read: T('readAFile'), Write: T('writeANewFile'), Edit: T('editAFile'), MultiEdit: T('editAFile'), NotebookEdit: T('editANotebook'),
    WebFetch: T('readAWebPage'), WebSearch: T('searchTheWeb'), Glob: T('findFiles2'), Grep: T('searchFileContents'), Agent: T('delegateASubtask'), Task: T('delegateASubtask'), KillShell: T('stopARunningCommand'), ExitPlanMode: T('approveAPlan'),
    browser_navigate: T('openAWebPage'), browser_click: T('clickOnAWebPage'), browser_type: T('typeOnAWebPage'), browser_select: T('selectOnAWebPage'), browser_press_key: T('pressAKeyOnA'), browser_upload: T('uploadAFileToA'), browser_batch: T('severalActionsOnAWeb'), browser_request_pin: T('enterAPinYourself'), browser_fill_secret: T('fillASecretOnA'),
    computer_click: T('clickInAMacApp'), computer_type_text: T('typeInAMacApp'), computer_set_value: T('changeAValueInA'), computer_press_key: T('pressAKeyInA'), computer_drag: T('dragInAMacApp'), computer_scroll: T('scrollInAMacApp'), computer_batch: T('severalActionsInAMac'), computer_open_settings: T('openSystemSettings'), computer_perform_secondary_action: T('useAMacAppMenu'), computer_select_text: T('selectTextInAMac'), computer_fill_secret: T('fillASecretInA'), computer_fill_auth: T('enterAPasswordInA'), computer_get_app_state: T('readAMacAppsScreen'), computer_query: T('readAMacAppsScreen'),
    spawn_worker: T('createAWorker'), send_to_worker: T('sendToAWorker'), list_workers: T('viewWorkers'), request_user_approval: T('approvalRequest'), request_login_approval: T('requestSignInApproval'), request_add_project: T('requestToAddAProject')
  }
  // 사람 말 이름은 이 앱의 도구에만 붙인다. 다른 MCP 서버가 같은 도구 이름을 쓰면 서버 이름까지 그대로 보인다
  function name(tool) { var t = String(tool || '').replace(/^__MCP_PREFIX__/, ''); return Object.prototype.hasOwnProperty.call(NAMES, t) ? NAMES[t] : t.replace(/^mcp__/, '') }
  /** 승인 카드: { name, text(자르지 않은 내용), raw(도구 이름과 원문. 새로 알려 줄 것이 없으면 '') } */
  function card(tool, summary) {
    var t = String(summary || ''), out = { name: name(tool), text: t, raw: '' }, j = null
    if (t[0] === '{' || t[0] === '[') { try { j = JSON.parse(t) } catch (_) {} }
    if (j) {
      // 규칙이 아는 한 가지 값만 앞에 보이고, 나머지까지 든 원문은 접는다. 모르는 도구는 원문을 그대로 보인다
      var f = RULES[tool], say = f ? f(j) : ''
      if (say) out.text = say
      else try { out.text = JSON.stringify(j, null, 2) } catch (_) {}
      if (say) out.raw = String(tool) + '\n' + JSON.stringify(j, null, 2)
    }
    if (!out.raw && out.name !== String(tool)) out.raw = String(tool) + (j ? '' : '\n' + t)
    return out
  }
  function firstString(j, depth) {
    if (depth > 3 || j == null) return ''
    if (typeof j === 'string') return j
    if (Array.isArray(j)) { for (var i = 0; i < j.length; i++) { var v = firstString(j[i], depth + 1); if (v) return v } return '' }
    if (typeof j === 'object') { for (var k in j) { if (Object.prototype.hasOwnProperty.call(j, k)) { var w = firstString(j[k], depth + 1); if (w) return w } } }
    return ''
  }
  /** "도구: {JSON}" → { tool, text, raw }. JSON이 아니면 원문 그대로(raw 없음) */
  function summarize(target) {
    var s = String(target || '')
    var m = /^([A-Za-z_][\w.:-]{0,60}):\s*([\s\S]*)$/.exec(s)
    if (!m) return { tool: '', text: cut(s), raw: '' }
    var tool = m[1], rest = m[2].trim()
    var short1 = name(tool)
    if (rest[0] !== '{' && rest[0] !== '[') return { tool: short1, text: cut(rest || tool), raw: '' }
    var j = null
    try { j = JSON.parse(rest) } catch (_) { return { tool: short1, text: cut(rest), raw: rest } }
    var f = RULES[tool]
    var t = f ? f(j) : ''
    if (!t) t = firstString(j, 0)
    var pretty = rest
    try { pretty = JSON.stringify(j, null, 2) } catch (_) {}
    return { tool: short1, text: cut(t || short1), raw: pretty }
  }
  window.RidePermSum = { summarize: summarize, card: card, name: name }
})()
`, { MCP_PREFIX })
