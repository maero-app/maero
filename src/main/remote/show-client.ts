// 폰의 "사용자 화면에만 보이는 카드" 시트(/show.js → window.RideShow). 맥이 띄운 카드(show:request)에만 답한다.
// 값은 "보기"나 "복사"를 눌러 show.reveal을 부른 이 폰에만 온다. 이 시트의 변수에만 있고 닫을 때·잠길 때 지운다. 화면을 떠나면 가린다.
// 앱 잠금을 켠 폰은 누를 때 Face ID로 한 번 확인한다. 값·제목·명령은 textContent로만 넣는다 (HTML로 읽지 않는다). 토스트와 오류에는 싣지 않는다.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { phoneText } from './phone-i18n'

export const SHOW_CSS = String.raw`
#showsheet{position:fixed;inset:0;bottom:auto;height:var(--vh,100dvh);z-index:30;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#showsheet[hidden]{display:none}
#showsheet .sheet{align-items:stretch;text-align:left;width:100%;max-height:calc(var(--vh,100dvh)*.92);overflow-y:auto}
.showbox .sh-hd{display:flex;align-items:center;gap:10px}
.showbox .sh-hd .icw{flex:none;width:40px;height:40px;border-radius:var(--r-m);display:grid;place-items:center;background:var(--acc-soft);color:var(--acc-text)}
.showbox .sh-hd .tm{margin-left:auto;font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.showbox .sh-hd .low{color:var(--bad)}
.showbox .sh-by{font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.showbox .sh-txt{font-size:var(--fs-callout);line-height:1.45;overflow-wrap:anywhere}
.showbox .sh-src{font:600 var(--fs-code) var(--mono);overflow-wrap:anywhere;max-height:5.6em;overflow-y:auto}
.showbox .sh-warn{font-size:var(--fs-sub);color:var(--bad);font-weight:700}
.showbox .sh-mask{padding:14px;border:1px solid var(--line);border-radius:var(--r-m);background:var(--raise);font-size:var(--fs-sub);color:var(--ink-2);line-height:1.45}
.showbox .sh-out{border:1px dashed var(--ink-3);border-radius:var(--r-m);background:var(--raise)}
.showbox .sh-out .cap,.showbox .sh-out .cut{padding:6px 10px;font-size:var(--fs-foot);color:var(--ink-2);font-weight:600}
.showbox .sh-out .cap{border-bottom:1px dashed var(--ink-3)}
.showbox .sh-out .cut{border-top:1px dashed var(--ink-3);color:var(--bad)}
.showbox .sh-out pre{margin:0;padding:10px;border:0;border-radius:0;background:transparent;max-height:calc(var(--vh,100dvh)*.34);overflow:auto;font:500 var(--fs-code)/1.5 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere;-webkit-user-select:text;user-select:text}
.showbox .sh-pair{padding:12px;border:1px solid var(--line);border-radius:var(--r-m);background:var(--raise);display:flex;flex-direction:column;gap:2px}
.showbox .sh-pair .sh-code{font:700 var(--fs-title2) var(--mono);white-space:nowrap}
.showbox .sh-pair .base{font:600 var(--fs-code) var(--mono);overflow-wrap:anywhere;margin-bottom:8px}
.showbox .sh-fold{align-self:flex-start;min-height:var(--tap);display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;color:var(--ink-2);font-size:var(--fs-sub);font-weight:600;padding:0}
.showbox .sh-msg{min-height:1.4em;font-size:var(--fs-sub);color:var(--ink-2);line-height:1.4}
.showbox .sh-msg.bad{color:var(--bad);font-weight:700}
.showbox .sh-acts{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.showbox .sh-acts .btn{min-height:52px}
`

export const SHOW_JS = phoneText(String.raw`(function () {
  'use strict'
  var deps = { rpc: null, toast: function () {} }
  // list: 떠 있는 카드. cur: 지금 보이는 카드. t: 토큰, view: 이 화면 이름, val: 이 폰이 받은 값, hide: 받았지만 가림
  var list = [], cur = null, box = null, timer = 0

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function ic(name) {
    var ns = 'http://www.w3.org/2000/svg'
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    var u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s
  }
  function valid(r) { return r && typeof r.id === 'string' && /^(pair|secret|output)$/.test(r.kind) && typeof r.expiresAt === 'number' }
  function locked() { return !!(window.RideLock && RideLock.locked && RideLock.locked()) }
  function left(c) { return Math.max(0, Math.ceil(((c.val ? c.val.expiresAt : c.info.expiresAt) - Date.now()) / 1000)) }
  function fmt(s) { var x = s % 60; return Math.floor(s / 60) + ':' + (x < 10 ? '0' : '') + x }

  function close() {
    clearInterval(timer); timer = 0
    if (cur) cur.val = null
    cur = null
    if (box) { box.hidden = true; box.textContent = '' }
  }
  function next() { if (!cur && list.length && !locked()) show(list[0]) }
  function drop(id) {
    list = list.filter(function (r) { return r.id !== id })
    if (cur && cur.info.id === id) close()
    next()
  }

  function show(info) {
    if (locked() || info.expiresAt <= Date.now()) return
    var c = cur = { info: info, t: '', view: '', val: null, hide: false, busy: false, fold: false, msg: '', bad: false }
    deps.rpc('show.open', [info.id]).then(function (o) {
      if (cur !== c) return
      c.info = o.info; c.t = o.token; c.view = o.view
      draw(c)
      if (navigator.vibrate) navigator.vibrate(120)
    }, function () { if (cur === c) drop(info.id) })
  }

  // 값을 받는다. 잠금을 켠 폰은 카드마다 Face ID로 한 번 확인한다
  function fetchValue(c, then) {
    if (c.val) { then(true); return }
    if (c.busy) return
    c.busy = true; draw(c)
    function send(proof) { return deps.rpc('show.reveal', proof ? [c.info.id, c.t, proof] : [c.info.id, c.t]) }
    var LK = window.RideLock
    ;(LK ? LK.prove('show:' + c.info.id, true, send) : send()).then(function (v) {
      if (cur !== c) return
      c.busy = false
      if (locked()) { close(); return }
      c.val = v; c.msg = ''; c.bad = false
      then(false)
    }, function (e) {
      if (cur !== c) return
      c.busy = false
      if (e && e.code === 'gone') { drop(c.info.id); deps.toast(T('ui.showGone'), true); return }
      c.msg = String(e && e.message || T('ui.showGone')); c.bad = true
      draw(c)
    })
  }

  function copy(c, pick) {
    fetchValue(c, function (had) {
      if (cur !== c) return
      var t = pick(c.val)
      if (!t) { draw(c); return }
      RideCopy.copy(t).then(function (ok) {
        if (cur !== c) return
        // 받느라 누른 때에서 멀어지면 브라우저가 복사를 막는다: 값은 받아 두었으니 한 번 더 누르면 된다
        c.msg = ok ? T('copied') : had ? T('couldntCopy') : T('ui.showTapCopy'); c.bad = !ok && had
        draw(c)
      })
      t = null
    })
  }

  function output(cap, o) {
    var d = el('div', 'sh-out')
    if (cap) d.appendChild(el('div', 'cap', cap))
    d.appendChild(el('pre', '', o && o.body || T('ui.showEmpty')))
    if (o && o.cut) d.appendChild(el('div', 'cut', T('ui.showCut')))
    return d
  }

  function draw(c) {
    var r = c.info, pair = r.kind === 'pair', shown = c.val && !c.hide
    if (!box) { box = el('div'); box.id = 'showsheet'; document.body.appendChild(box) }
    // 같은 카드를 다시 그릴 때는 시트를 그대로 둔다: 올라오는 움직임이 되풀이되지 않게
    var sh = c.sheet, at = sh ? sh.scrollTop : 0
    if (!sh) { box.textContent = ''; sh = c.sheet = el('div', 'sheet showbox'); box.appendChild(sh) }
    sh.textContent = ''; box.hidden = false
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'showT')
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'sh-hd'), w = el('span', 'icw'); w.appendChild(ic(pair ? 'phone' : r.kind === 'secret' ? 'key' : 'window')); hd.appendChild(w)
    var h = el('h2', '', pair ? T('ui.showPair') : r.kind === 'secret' ? T('ui.showSecret') : T('ui.showOutput')); h.id = 'showT'; hd.appendChild(h)
    var tm = el('span', 'tm', fmt(left(c))); hd.appendChild(tm)
    sh.appendChild(hd)
    function field(name, cls, text) { var d = el('div'); d.appendChild(el('div', 'sh-by', name)); d.appendChild(el('div', cls, text)); sh.appendChild(d) }
    if (r.title) field(T('ui.pinWrittenByAi'), 'sh-txt', r.title)
    if (r.source) field(r.kind === 'secret' ? T('ui.showName') : T('ui.showCommand'), 'sh-src', r.source)
    if (r.exit) sh.appendChild(el('div', 'sh-warn', T('ui.showExit', { n: r.exit })))
    if (pair) sh.appendChild(el('div', 'sh-txt', r.via === 'tailscale' ? T('ui.showViaTailscale') : T('ui.showViaLan')))

    if (!shown) sh.appendChild(el('div', 'sh-mask', pair ? T('ui.showMaskedCode') : T('ui.showMaskedValue')))
    else if (c.val.pair) {
      var p = el('div', 'sh-pair')
      p.appendChild(el('div', 'sh-by', T('ui.showBase'))); p.appendChild(el('div', 'base', c.val.pair.base))
      p.appendChild(el('div', 'sh-by', T('ui.showCode'))); p.appendChild(el('div', 'sh-code', c.val.pair.code))
      sh.appendChild(p)
    } else {
      sh.appendChild(output(r.kind === 'secret' ? T('ui.showValueLabel') : T('ui.showOutLabel'), c.val.text))
      if (c.val.err) {
        var f = el('button', 'sh-fold'); f.type = 'button'; f.setAttribute('aria-expanded', String(c.fold))
        f.appendChild(ic(c.fold ? 'chevron-down' : 'chevron-right')); f.appendChild(el('span', '', T('ui.showErrLabel')))
        f.onclick = function () { c.fold = !c.fold; draw(c) }
        sh.appendChild(f)
        if (c.fold) sh.appendChild(output('', c.val.err))
      }
    }
    if (pair) sh.appendChild(el('div', 'sh-by', T('ui.showPairHow')))
    var msg = el('p', 'sh-msg' + (c.bad ? ' bad' : ''), c.msg || T('ui.showOnlyYou')); msg.setAttribute('aria-live', 'polite'); sh.appendChild(msg)

    var row = el('div', 'sh-acts sticky')
    function btn(cls, text, fn) { var b = el('button', 'btn lg ' + cls, text); b.type = 'button'; b.disabled = c.busy; b.onclick = function () { if (cur === c && !c.busy) fn() }; row.appendChild(b); return b }
    if (pair) {
      btn('', T('ui.showCopyLink'), function () { copy(c, function (v) { return v.pair && v.pair.link }) })
      btn('', T('ui.showCopyCode'), function () { copy(c, function (v) { return v.pair && v.pair.code }) })
    } else {
      btn('', T('copy'), function () { copy(c, function (v) { return v.text && v.text.body }) })
    }
    btn(shown ? '' : 'primary', shown ? T('ui.showHide') : pair ? T('ui.showRevealCode') : T('ui.showReveal'), function () {
      if (shown) { c.hide = true; draw(c); return }
      fetchValue(c, function () { c.hide = false; draw(c) })
    })
    var no = btn('cancel', T('close'), function () {})
    no.disabled = false
    if (!pair) no.style.gridColumn = '1 / -1'
    no.onclick = function () {
      if (cur !== c) return
      deps.rpc('show.close', [r.id, c.t]).catch(function () {})
      drop(r.id)
    }
    sh.appendChild(row)
    sh.scrollTop = at
    clearInterval(timer)
    timer = setInterval(function () {
      if (cur !== c) return
      if (locked()) { close(); return }
      var s = left(c); tm.textContent = fmt(s); tm.className = 'tm' + (s < 60 ? ' low' : '')
      if (!s) { drop(r.id); deps.toast(T('ui.showTimeout'), true) }
    }, 1000)
  }

  // 화면을 떠나면 가린다: 앱 전환 화면에 값이 찍히지 않게. 돌아와 "보기"를 누르면 다시 보인다
  function away() { if (cur && cur.val && !cur.hide) { cur.hide = true; draw(cur) } }
  document.addEventListener('visibilitychange', function () { if (document.hidden) away() })
  window.addEventListener('pagehide', away)

  window.RideShow = {
    init: function (d) { deps.rpc = d.rpc; deps.toast = d.toast || deps.toast },
    // 떠 있는 카드 전체 (앱 열기·다시 연결). 없어진 카드는 닫는다
    set: function (l) {
      list = (Array.isArray(l) ? l : []).filter(valid)
      if (cur && !list.some(function (r) { return r.id === cur.info.id })) close()
      next()
    },
    /** 앱이 잠겼다: 값을 바로 지운다. 카드는 풀린 뒤 다시 받는다 */
    lock: function () { list = []; close() },
    event: function (ch, a) {
      if (ch === 'show:request') { if (valid(a[0]) && !list.some(function (r) { return r.id === a[0].id })) { list.push(a[0]); next() } return }
      // 다른 화면에서 봤으면 여기서는 치운다
      if (ch === 'show:seen') { if (!cur || cur.info.id !== a[0] || cur.view !== a[1]) drop(a[0]); return }
      var mine = cur && cur.info.id === a[0]
      drop(a[0])
      if (!mine) return
      if (a[1] === 'connected') deps.toast(T('ui.showConnected'))
      else if (a[1] === 'timeout') deps.toast(T('ui.showTimeout'), true)
      else if (a[1] === 'replaced') deps.toast(T('ui.showReplaced'), true)
      else if (a[1] === 'failed') deps.toast(T('ui.showFailed'), true)
    }
  }
})()
`)
