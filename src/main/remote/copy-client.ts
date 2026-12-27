// 폰 채팅의 메시지 카드 동작(/copy.js): 복사 버튼과 "입력창에 다시 넣기". 복사 글 기준은 shared/copyText.ts의 ES5 거울이다.
// tests/unit/copy-text.test.ts가 이 코드와 shared 구현이 같은 결과를 내는지 비교한다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
// 클립보드: HTTPS(Tailscale Serve)·localhost는 보안 컨텍스트라 navigator.clipboard가 된다. 그 밖(LAN http)이나 거부되면 textarea + execCommand로 대신한다.
import { APPROVAL_HEAD, APPROVAL_TAIL } from '@shared/approval-mode'
import { phoneText } from './phone-i18n'

export const COPY_CSS = String.raw`
.mwrap{display:flex;flex-direction:column;gap:2px;max-width:100%}
.mwrap .mfoot{display:flex;align-items:center;gap:2px;flex-wrap:wrap}
.mwrap.user{align-self:flex-end;align-items:flex-end;max-width:80%}
.mwrap.user .msg.user{max-width:100%}
.mwrap.assistant{align-self:stretch}
.mact{display:flex;align-items:center;gap:2px;margin:-2px -8px 0}
.mact button{min-width:var(--tap);min-height:var(--tap);display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:0 8px;border:0;background:transparent;border-radius:var(--r-s);color:var(--ink-3);font:600 var(--fs-foot)/1 var(--sans)}
.mact button:active{background:var(--acc-soft)}
.mact button .ic{width:18px;height:18px}
.mact button.done{color:var(--ok)}
.sr-copy{position:fixed;top:-1000px;left:0;opacity:0;font-size:var(--fs-callout)}
`

export const COPY_JS = phoneText(String.raw`(function () {
  'use strict'
  var APPROVAL_HEAD = new RegExp(${JSON.stringify(APPROVAL_HEAD)})
  var APPROVAL_TAIL = new RegExp(${JSON.stringify(APPROVAL_TAIL)})
  var RULES_BLOCK = /^\[절대 규칙 — 반드시 지킬 것\]\n[\s\S]*?\n\[\/절대 규칙\]\n\n/
  var CARRIED_MARK = '\n\n[사용자 메시지]\n'
  var IMAGE_GEN_TAIL = /\n\n\[이미지 생성 요청\]\n[\s\S]*?\n\[\/이미지 생성 요청\]$/
  function userText(text) {
    var raw = String(text || '')
    var t = raw.replace(APPROVAL_HEAD, '')
    if (t === raw) t = raw.replace(APPROVAL_TAIL, '$1')
    var c = t.indexOf(CARRIED_MARK)
    if (c >= 0) t = t.slice(c + CARRIED_MARK.length)
    t = t.replace(RULES_BLOCK, '').replace(IMAGE_GEN_TAIL, '')
    return t.replace(/\s+$/, '')
  }
  function text(item) {
    var t = (item && item.text) || ''
    if (item && item.kind === 'user') return userText(t)
    if (item && item.kind === 'assistant') return t.replace(/\s+$/, '')
    return ''
  }
  function fallback(t) {
    var ta = document.createElement('textarea')
    ta.value = t
    ta.setAttribute('readonly', '')
    ta.className = 'sr-copy'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    ta.setSelectionRange(0, t.length)
    var ok = false
    try { ok = document.execCommand('copy') } catch (e) { ok = false }
    document.body.removeChild(ta)
    return ok
  }
  // 성공하면 true로 끝나는 Promise
  function copy(t) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(t).then(function () { return true }, function () { return fallback(t) })
    }
    return Promise.resolve(fallback(t))
  }
  function svg(n) {
    return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-' + n + '"></use></svg>'
  }
  // 목록은 이벤트마다 다시 그려지므로 "복사됨" 표시는 항목 키로 잠깐 기억한다
  var copied = {}
  function setLabel(b, done) {
    b.classList.toggle('done', done)
    b.innerHTML = svg(done ? 'check' : 'copy') + '<span>' + (done ? T('copied') : T('copy')) + '</span>'
    b.setAttribute('aria-label', done ? T('copied') : T('copyMessage'))
  }
  // 카드 아래 동작 줄. opts.key: 항목 키, opts.onReuse(text): 사용자 메시지를 입력창에 다시 넣기, opts.onFail(): 복사 실패 알림
  function actions(item, opts) {
    opts = opts || {}
    var row = document.createElement('div')
    row.className = 'mact'
    var key = opts.key
    var b = document.createElement('button')
    b.type = 'button'
    setLabel(b, !!copied[key])
    b.onclick = function () {
      copy(text(item)).then(function (ok) {
        if (!ok) { if (opts.onFail) opts.onFail(); return }
        copied[key] = 1
        if (b.isConnected) setLabel(b, true)
        setTimeout(function () { delete copied[key]; if (b.isConnected) setLabel(b, false) }, 1500)
      })
    }
    row.appendChild(b)
    if (item.kind === 'user' && opts.onReuse) {
      var r = document.createElement('button')
      r.type = 'button'
      r.setAttribute('aria-label', T('putBackInTheMessage'))
      r.innerHTML = T('spanReuseSpan', { svg: svg('reuse') })
      r.onclick = function () { opts.onReuse(text(item)) }
      row.appendChild(r)
    }
    return row
  }
  window.RideCopy = { text: text, userText: userText, copy: copy, actions: actions }
})()
`)
