// 폰 숫자 비밀번호 시트(/pin.js → window.RidePin). 맥의 browser_request_pin이 연 요청(pin:request)에만 답한다.
// 토큰과 숫자판 그림은 pin.open을 부른 이 폰에만 온다. 누를 때마다 새 그림을 받고, 그 전의 누름은 보내지 않고 들어가지 않았다고 알린다.
// 누른 자리는 이 폰에만 잠깐(TAP_MS) 보이고 지워진다.
// 숫자와 그림은 이 시트의 변수에만 있고 닫을 때·화면을 떠날 때·잠길 때 지운다. 토스트와 오류에는 싣지 않는다.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 사이트와 용도는 textContent로만 넣는다.
import { phoneText } from './phone-i18n'

export const PIN_CSS = String.raw`
#pinsheet{position:fixed;inset:0;bottom:auto;height:var(--vh,100dvh);z-index:30;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#pinsheet[hidden]{display:none}
#pinsheet .sheet{align-items:stretch;text-align:left;width:100%}
.pinbox .pin-hd{display:flex;align-items:center;gap:10px}
.pinbox .pin-hd .icw{flex:none;width:40px;height:40px;border-radius:var(--r-m);display:grid;place-items:center;background:var(--acc-soft);color:var(--acc-text)}
.pinbox .pin-hd .tm{margin-left:auto;font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.pinbox .pin-hd .low{color:var(--bad)}
.pinbox .pin-site{font:700 var(--fs-code) var(--mono);overflow-wrap:anywhere}
.pinbox .pin-by{font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.pinbox .pin-why{font-size:var(--fs-callout);line-height:1.45;overflow-wrap:anywhere}
.pinbox .pin-pad{position:relative;align-self:center;max-width:100%;border:1px solid var(--line);border-radius:var(--r-s);overflow:hidden;background:var(--raise);touch-action:manipulation}
.pinbox .pin-pad img{display:block;max-width:100%;max-height:calc(var(--vh,100dvh)*.5);-webkit-user-select:none;user-select:none}
.pinbox .pin-pad.busy img{opacity:.35;transition:opacity .15s .2s}
.pinbox .pin-tap{position:absolute;width:48px;height:48px;margin:-24px 0 0 -24px;border:2px solid var(--acc);border-radius:50%;background:var(--acc-soft);opacity:.7;pointer-events:none}
.pinbox .pin-msg{min-height:1.4em;font-size:var(--fs-sub);color:var(--ink-2)}
.pinbox .pin-msg.bad{color:var(--bad);font-weight:700}
.pinbox .pin-dots{display:flex;justify-content:center;gap:12px;min-height:14px}
.pinbox .pin-dots i{width:12px;height:12px;border-radius:50%;border:1px solid var(--ink-2)}
.pinbox .pin-dots i.on{background:var(--ink);border-color:var(--ink)}
.pinbox .pin-keys{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.pinbox .pin-keys button{min-height:52px;border:1px solid var(--line);border-radius:var(--r-m);background:var(--raise);color:var(--ink);font-size:var(--fs-title2);font-weight:600;touch-action:manipulation}
.pinbox .pin-keys button:active{background:var(--acc-soft)}
.pinbox .pin-keys button.del{font-size:var(--fs-sub)}
.pinbox .pin-acts{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pinbox .pin-acts .btn{min-height:52px}
`

export const PIN_JS = phoneText(String.raw`(function () {
  'use strict'
  var MAX = 12, TAP_MS = 220
  // 새 그림이 뜬 뒤 이만큼은 받지 않는다: 두 번 눌린 것이 아직 보지 못한 배열의 숫자를 누르지 않게
  var SEE_MS = 180
  var deps = { rpc: null, toast: function () {} }
  // cur: 지금 보이는 요청. t: 토큰, view: 이 화면 이름, mine: 내가 먼저 눌러 맡았다
  var cur = null, box = null, timer = 0

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function ic(name) {
    var ns = 'http://www.w3.org/2000/svg'
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    var u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s
  }
  function valid(r) { return r && typeof r.id === 'string' && (r.mode === 'pad' || r.mode === 'input') && typeof r.origin === 'string' && typeof r.expiresAt === 'number' }
  function locked() { return !!(window.RideLock && RideLock.locked && RideLock.locked()) }
  function left(c) { return Math.max(0, Math.ceil((c.info.expiresAt - Date.now()) / 1000)) }
  function fmt(s) { var x = s % 60; return Math.floor(s / 60) + ':' + (x < 10 ? '0' : '') + x }

  function wipe() { if (cur && cur.val) { cur.val = ''; if (cur.dots) cur.dots() } }
  function close() {
    wipe()
    clearInterval(timer); timer = 0
    if (cur && cur.img) cur.img.removeAttribute('src')
    cur = null
    if (box) { box.hidden = true; box.textContent = '' }
  }

  function show(info) {
    if (locked() || info.expiresAt <= Date.now()) return
    if (cur) { if (cur.info.id === info.id) return; close() }
    var c = cur = { info: info, t: '', view: '', mine: false, busy: true, val: '', frame: null }
    deps.rpc('pin.open', [info.id]).then(function (o) {
      if (cur !== c) return
      c.info = o.info; c.t = o.token; c.view = o.view; c.frame = o.frame; c.busy = false
      draw(c)
      if (navigator.vibrate) navigator.vibrate(120)
    }, function () { if (cur === c) close() })
  }

  function draw(c) {
    var r = c.info
    if (!box) { box = el('div'); box.id = 'pinsheet'; document.body.appendChild(box) }
    box.textContent = ''; box.hidden = false
    var sh = el('div', 'sheet pinbox')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'pinT')
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'pin-hd'), w = el('span', 'icw'); w.appendChild(ic('lock')); hd.appendChild(w)
    var h = el('h2', '', T('ui.pinTitle')); h.id = 'pinT'; hd.appendChild(h)
    var tm = el('span', 'tm', fmt(left(c))); hd.appendChild(tm)
    sh.appendChild(hd)
    sh.appendChild(el('div', 'pin-site', r.origin))
    if (r.frameOrigin) sh.appendChild(el('div', 'pin-by', T('ui.pinFrame', { v: r.frameOrigin })))
    var why = el('div')
    why.appendChild(el('div', 'pin-by', T('ui.pinWrittenByAi')))
    why.appendChild(el('div', 'pin-why', r.purpose + (r.digits ? ' · ' + T('ui.pinDigits', { n: r.digits }) : '')))
    sh.appendChild(why)
    var msg = el('p', 'pin-msg', r.mode === 'pad' ? T('ui.pinHintPad') : T('ui.pinHintInput')); msg.setAttribute('aria-live', 'polite')
    function say(t, bad) { msg.textContent = t; msg.className = 'pin-msg' + (bad ? ' bad' : '') }
    function failed(e) {
      if (cur !== c) return
      c.busy = false
      if (e && e.code === 'gone') { close(); deps.toast(T('ui.pinStopped'), true); return }
      say(String(e && e.message || T('ui.pinStopped')), true)
      state()
    }
    var no = el('button', 'btn lg cancel', T('cancel')), yes = el('button', 'btn lg primary', r.mode === 'pad' ? T('ui.pinDone') : T('ui.pinEnter'))
    no.type = yes.type = 'button'
    function state() {
      yes.disabled = c.busy || (r.mode === 'pad' ? !c.mine : r.digits ? c.val.length !== r.digits : !c.val)
      if (c.pad) c.pad.className = 'pin-pad' + (c.busy ? ' busy' : '')
    }
    if (r.mode === 'pad') pad(); else keys()
    sh.appendChild(msg)

    function pad() {
      var p = c.pad = el('div', 'pin-pad'), img = c.img = el('img')
      img.alt = T('ui.pinPadAlt'); img.draggable = false
      img.style.webkitTouchCallout = 'none' // 길게 눌러 사진첩에 저장하지 못하게
      function put(f) { c.frame = f; if (f) { c.seen = performance.now(); img.src = f.image; img.style.width = f.w + 'px' } }
      put(c.frame)
      p.appendChild(img); sh.appendChild(p)
      function mark(x, y) {
        var m = el('span', 'pin-tap'); m.setAttribute('aria-hidden', 'true')
        m.style.left = x * 100 + '%'; m.style.top = y * 100 + '%'
        p.appendChild(m)
        setTimeout(function () { m.remove() }, TAP_MS)
      }
      function at(e) {
        var b = img.getBoundingClientRect()
        return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]
      }
      function early() { return c.busy || performance.now() - c.seen < SEE_MS }
      // 손가락이 닿는 순간 바로 표시한다 (맥의 답을 기다리지 않는다). 받지 않을 누름은 표시하지 않는다
      img.onpointerdown = function (e) { if (c.frame && cur === c && !early()) { var v = at(e); mark(v[0], v[1]) } }
      img.onclick = function (e) {
        if (!c.frame || cur !== c) return
        if (early()) { c.early = true; say(T('ui.pinEarly'), true); return }
        var v = at(e), x = v[0], y = v[1]
        c.busy = true; c.early = false; say(T('ui.pinReading')); state()
        deps.rpc('pin.press', [r.id, c.t, c.frame.seq, x, y]).then(function (a) {
          if (cur !== c) return
          if (a.state === 'ended') { close(); return }
          c.busy = false
          if (a.frame) put(a.frame)
          if (a.state === 'pressed') c.mine = true
          if (a.state !== 'pressed') say(T('ui.pinChanged'), true)
          else if (!c.early) say(T('ui.pinHintPad'))
          state()
        }, failed)
        x = y = 0; v = null
      }
    }
    function keys() {
      var d = el('div', 'pin-dots')
      d.setAttribute('role', 'status')
      c.dots = function () {
        d.textContent = ''
        for (var i = 0; i < Math.max(r.digits || 0, c.val.length); i++) d.appendChild(el('i', i < c.val.length ? 'on' : ''))
        d.setAttribute('aria-label', T('ui.pinCount', { n: c.val.length }))
        state()
      }
      sh.appendChild(d)
      var g = el('div', 'pin-keys')
      ;['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'].forEach(function (k) {
        if (!k) { g.appendChild(el('span')); return }
        var b = el('button', k === 'del' ? 'del' : '', k === 'del' ? T('ui.pinDelete') : k); b.type = 'button'
        b.onclick = function () {
          if (c.busy) return
          if (k === 'del') c.val = c.val.slice(0, -1)
          else if (c.val.length < (r.digits || MAX)) c.val += k
          c.dots()
        }
        g.appendChild(b)
      })
      sh.appendChild(g)
      c.dots()
    }

    var row = el('div', 'pin-acts'); row.appendChild(no); row.appendChild(yes); sh.appendChild(row)
    yes.onclick = function () {
      if (yes.disabled || cur !== c) return
      c.busy = true; state()
      if (r.mode === 'pad') { deps.rpc('pin.done', [r.id, c.t]).then(function () { if (cur === c) close() }, failed); return }
      c.mine = true
      var a = [r.id, c.t, c.val]
      wipe()
      deps.rpc('pin.digits', a).then(function () { if (cur === c) close() }, failed)
      a = null
    }
    no.onclick = function () {
      if (cur !== c) return
      var a = [r.id, c.t]
      deps.rpc('pin.cancel', a).catch(function () {})
      close()
    }
    box.appendChild(sh)
    state()
    timer = setInterval(function () {
      if (cur !== c) return
      if (locked()) { close(); return }
      var s = left(c); tm.textContent = fmt(s); tm.className = 'tm' + (s < 60 ? ' low' : '')
      if (!s) { close(); deps.toast(T('ui.pinTimeout'), true) }
    }, 1000)
  }

  // 화면을 떠나면 누른 숫자를 지운다 (시트는 남겨 두고 돌아오면 다시 누른다)
  document.addEventListener('visibilitychange', function () { if (document.hidden) wipe() })
  window.addEventListener('pagehide', wipe)

  window.RidePin = {
    init: function (d) { deps.rpc = d.rpc; deps.toast = d.toast || deps.toast },
    // 대기 목록 전체 (앱 열기·다시 연결). 내가 맡은 요청은 목록에 없어도 남긴다
    set: function (l) {
      var r = (Array.isArray(l) ? l : []).filter(valid)[0]
      if (cur && !cur.mine && (!r || r.id !== cur.info.id)) close()
      if (r) show(r)
    },
    event: function (ch, a) {
      if (ch === 'pin:request') { if (valid(a[0])) show(a[0]); return }
      if (!cur || cur.info.id !== a[0]) return
      if (ch === 'pin:claimed') { if (a[1] === cur.view) cur.mine = true; else { close(); deps.toast(T('ui.pinElsewhere')) } return }
      close()
      if (a[1] === 'timeout') deps.toast(T('ui.pinTimeout'), true)
      else if (a[1] !== 'done' && a[1] !== 'done-moved' && a[1] !== 'cancelled') deps.toast(T('ui.pinStopped'), true)
    }
  }
})()
`)
