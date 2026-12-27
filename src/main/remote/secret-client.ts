// 폰 비밀값 입력 시트(/secret.js → window.RideSecret). 맥이 연 요청(secret:request)에만 답한다:
// 새 요청은 만들 수 없고, 저장(secret.submit)·취소(secret.cancel)는 요청마다 받은 1회용 토큰으로 한 번만 보낸다.
// 값은 input 안에만 두고 전송 직후·시트를 닫을 때·화면을 떠날 때(visibilitychange hidden, pagehide) 지운다. 로그·토스트에는 글자 수만.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 사용자 글(변수명·설명)은 textContent로만 넣는다.
import { phoneText } from './phone-i18n'

export const SECRET_CSS = String.raw`
/* 높이는 --vh를 따른다: inset:0이면 화면 키보드가 입력칸과 저장 버튼을 가린다 */
#secsheet{position:fixed;inset:0;bottom:auto;height:var(--vh,100dvh);z-index:30;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#secsheet[hidden]{display:none}
#secsheet .sheet{align-items:stretch;text-align:left;width:100%}
.secbox .sec-hd{display:flex;align-items:center;gap:10px}
.secbox .sec-hd .icw{flex:none;width:40px;height:40px;border-radius:var(--r-m);display:grid;place-items:center;background:var(--acc-soft);color:var(--acc-text)}
.secbox .sec-name{display:inline-flex;align-self:flex-start;font:700 var(--fs-code) var(--mono);background:var(--raise);border:1px solid var(--line);border-radius:var(--r-s);padding:4px 10px;overflow-wrap:anywhere}
.secbox .sec-desc{font-size:var(--fs-callout);font-weight:600;line-height:1.45;overflow-wrap:anywhere}
.secbox .field{padding-right:4px}
.secbox .field .eye{flex:none;min-width:var(--tap);min-height:var(--tap);border:0;background:transparent;color:var(--ink-2);display:grid;place-items:center;border-radius:var(--r-s)}
.secbox .field .eye:active{background:var(--acc-soft)}
.secbox .sec-meta{display:flex;justify-content:space-between;gap:8px;font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.secbox .sec-meta .low{color:var(--bad)}
.secbox .sec-err{font-size:var(--fs-sub);color:var(--bad);font-weight:700}
.secbox .sec-err[hidden]{display:none}
.secbox .sec-acts{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.secbox .sec-acts .btn{min-height:52px}
`

export const SECRET_JS = phoneText(String.raw`(function () {
  'use strict'
  var MAX_BYTES = 1024
  var deps = { rpc: null, toast: function () {}, el: null, ic: null }
  var st = { list: [], cur: null, box: null, input: null, timer: 0, busy: false }

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function ic(name) {
    var ns = 'http://www.w3.org/2000/svg'
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    var u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s
  }
  function bytes(v) { try { return new TextEncoder().encode(v).length } catch (_) { return v.length * 3 } }
  function valid(r) { return r && typeof r.id === 'string' && typeof r.token === 'string' && /^[A-Z0-9_]{1,64}$/.test(r.name) && typeof r.expiresAt === 'number' }

  // 입력값을 지운다 (보기 상태도 가림으로 되돌린다)
  function wipe() {
    if (st.input) { st.input.value = ''; st.input.type = 'password' }
  }
  function close() {
    wipe()
    clearInterval(st.timer); st.timer = 0
    st.cur = null; st.input = null; st.busy = false
    if (st.box) { st.box.hidden = true; st.box.textContent = '' }
  }
  function box() {
    if (!st.box) { st.box = document.getElementById('secsheet') || el('div'); st.box.id = 'secsheet'; st.box.hidden = true; if (!st.box.parentNode) document.body.appendChild(st.box) }
    return st.box
  }
  function left(r) { return Math.max(0, Math.ceil((r.expiresAt - Date.now()) / 1000)) }
  function fmt(s) { var m = Math.floor(s / 60), x = s % 60; return m + ':' + (x < 10 ? '0' : '') + x }

  function show() {
    var r = st.list.filter(function (x) { return x.expiresAt > Date.now() })[0]
    if (!r) { if (st.cur) close(); return }
    if (st.cur && st.cur.id === r.id) return
    if (st.cur) close()
    st.cur = r
    var b = box()
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet secbox')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'secT')
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'sec-hd'); var w = el('span', 'icw'); w.appendChild(ic('key')); hd.appendChild(w)
    var h = el('h2', '', T('secretRequested2')); h.id = 'secT'; hd.appendChild(h)
    sh.appendChild(hd)
    sh.appendChild(el('span', 'sec-name', r.name))
    if (r.desc && r.desc !== r.name) sh.appendChild(el('p', 'sec-desc', r.desc))
    var f = el('label', 'field')
    var inp = el('input')
    inp.type = 'password'
    inp.setAttribute('autocomplete', 'off')
    inp.setAttribute('autocapitalize', 'off')
    inp.setAttribute('autocorrect', 'off')
    inp.setAttribute('spellcheck', 'false')
    inp.setAttribute('data-lpignore', 'true')
    inp.setAttribute('data-1p-ignore', 'true')
    inp.setAttribute('aria-label', T('valueOf', { name: r.name }))
    inp.placeholder = T('enterValue')
    inp.name = 'maero-sec-' + Math.random().toString(36).slice(2)
    st.input = inp
    f.appendChild(inp)
    var eye = el('button', 'eye'); eye.type = 'button'; eye.setAttribute('aria-label', T('showValue')); eye.setAttribute('aria-pressed', 'false')
    eye.appendChild(ic('eye'))
    eye.onclick = function () {
      var on = inp.type === 'password'
      inp.type = on ? 'text' : 'password'
      eye.textContent = ''; eye.appendChild(ic(on ? 'eye-off' : 'eye'))
      eye.setAttribute('aria-label', on ? T('hideValue') : T('showValue')); eye.setAttribute('aria-pressed', on ? 'true' : 'false')
      inp.focus()
    }
    f.appendChild(eye)
    sh.appendChild(f)
    var meta = el('div', 'sec-meta')
    var cnt = el('span', '', T('n0Characters'))
    var tm = el('span', '', T('left2', { fmt: fmt(left(r)) }))
    meta.appendChild(cnt); meta.appendChild(tm)
    sh.appendChild(meta)
    var err = el('p', 'sec-err'); err.hidden = true
    sh.appendChild(err)
    var note = el('p', 'note', T('ifItsEnteredInThe'))
    sh.appendChild(note)
    var row = el('div', 'sec-acts')
    var no = el('button', 'btn lg cancel', T('cancel')); no.type = 'button'
    var yes = el('button', 'btn lg primary', T('save')); yes.type = 'button'; yes.disabled = true
    row.appendChild(no); row.appendChild(yes)
    sh.appendChild(row)
    b.appendChild(sh)
    inp.oninput = function () {
      var n = Array.from(inp.value).length, over = bytes(inp.value) > MAX_BYTES
      cnt.textContent = T('nVText2', { n: n, v: over ? T('tooLong') : '' })
      cnt.className = over ? 'low' : ''
      yes.disabled = !n || over || st.busy
    }
    inp.onkeydown = function (e) { if (e.key === 'Enter' && !yes.disabled) { e.preventDefault(); yes.onclick() } }
    function fail(msg) { st.busy = false; err.textContent = msg; err.hidden = false; no.disabled = false; inp.oninput() }
    yes.onclick = function () {
      if (st.busy || !st.cur) return
      var v = inp.value
      if (!v || bytes(v) > MAX_BYTES) return
      st.busy = true; yes.disabled = true; no.disabled = true; err.hidden = true
      var req = st.cur
      // 잠금을 켠 폰은 저장할 때마다 Face ID로 확인한다. 확인하는 동안에만 값을 들고 있고, 보내는 순간 칸을 비운다
      // (확인을 취소하면 칸은 그대로 남아 다시 누를 수 있다. 보낸 뒤 실패하면 다시 입력)
      var LK = window.RideLock, sent = false
      function send(proof) {
        // 확인하는 사이 카드가 닫혔거나(만료·맥에서 입력) 화면을 떠나 칸이 지워졌으면 보내지 않는다
        if (!st.cur || st.cur.id !== req.id || inp.value !== v) return Promise.reject(new Error(T('theInputWasClearedWhile')))
        sent = true
        wipe()
        var a = [req.id, req.token, v]
        v = ''
        return deps.rpc('secret.submit', proof ? a.concat([proof]) : a)
      }
      (LK ? LK.prove('secret:' + req.id, true, send) : send()).then(function (res) {
        drop(req.id)
        close()
        deps.toast(T('saved', { name: req.name, v: res && res.len }))
      }, function (e) {
        // 토큰은 서버에서 한 번 쓰면 끝난다: 이미 처리·만료면 카드를 닫는다
        var m = String(e && e.message || T('couldntSave2'))
        v = ''
        if (sent && e && e.code === 'gone') { drop(req.id); close(); deps.toast(m, true); return }
        if (st.cur && st.cur.id === req.id) fail(m)
      })
    }
    no.onclick = function () {
      if (st.busy || !st.cur) return
      var req = st.cur
      st.busy = true
      wipe()
      deps.rpc('secret.cancel', [req.id, req.token]).then(function () { drop(req.id); close(); deps.toast(T('requestCanceled')) }, function () { drop(req.id); close() })
    }
    st.timer = setInterval(function () {
      var s = left(r)
      tm.textContent = T('left2', { fmt: fmt(s) })
      tm.className = s < 60 ? 'low' : ''
      if (s <= 0) { drop(r.id); close(); deps.toast(T('theSecretRequestExpired'), true); show() }
    }, 1000)
    setTimeout(function () { try { inp.focus() } catch (_) {} }, 50)
  }

  function drop(id) { st.list = st.list.filter(function (x) { return x.id !== id }) }

  // 화면을 떠나면 입력값을 지운다 (카드는 남겨 두고 돌아오면 다시 입력)
  document.addEventListener('visibilitychange', function () { if (document.hidden) wipe() })
  window.addEventListener('pagehide', wipe)

  window.RideSecret = {
    init: function (d) { deps.rpc = d.rpc; deps.toast = d.toast || deps.toast },
    // 대기 목록 전체 (앱 열기·다시 연결)
    set: function (l) { st.list = (Array.isArray(l) ? l : []).filter(valid); if (st.cur && !st.list.some(function (x) { return x.id === st.cur.id })) close(); show() },
    add: function (r) { if (!valid(r)) return; drop(r.id); st.list.push(r); show(); if (navigator.vibrate) navigator.vibrate(120) },
    // 맥에서 먼저 입력·취소·만료: 카드를 닫는다
    resolved: function (id, why) {
      var was = st.cur && st.cur.id === id
      drop(id)
      if (was) { close(); if (why === 'mac') deps.toast(T('closedBecauseItWasEntered')); else if (why === 'expired') deps.toast(T('theSecretRequestExpired'), true); else if (why === 'mac-cancel' || why === 'disconnect') deps.toast(T('theRequestWasCanceledOn')) }
      show()
    },
    wipe: wipe
  }
})()
`)
