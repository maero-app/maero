// 폰 승인 모드(/mode.js → window.RideMode): 채팅 머리의 모드 단추 시트와 설정 › 승인 카드.
// 바꾸는 RPC는 perm.setMode·perm.setAsk 둘이고, 값·출발지·앱 잠금은 맥이 검사한다 (service.ts·self-peer.ts·lock.ts).
// 권한 무시를 켤 때만 한 번 확인한다. 앱 잠금을 켠 폰은 그 확인에서 바로 Face ID로 이어진다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { phoneText } from './phone-i18n'

export const MODE_CSS = String.raw`
/* 채팅 머리의 모드 단추. 권한 무시가 켜져 있으면 방패와 빨간 글자로 알린다 */
#amBtn{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:3px;min-width:var(--tap);min-height:var(--tap);padding:0 var(--s1);border:0;border-radius:var(--r-m);background:transparent;color:var(--ink-2);font:500 var(--fs-foot)/1 var(--sans);white-space:nowrap}
#amBtn[hidden]{display:none}
#amBtn:active{background:var(--hover)}
#amBtn .ic{width:14px;height:14px}
#amBtn.on{color:var(--bad);font-weight:600}
#set-mode.apm-on .v,#set-mode.apm-on>.icw:first-child{color:var(--bad)}
#set-mode.apm-on .v{font-weight:600}
/* 승인 탭의 기본 모드 줄 */
.apm-note{align-items:center}
/* 시트 안: 알림 시트처럼 한 겹 상자에 줄, 줄 사이는 선 */
.apm-card{display:flex;flex-direction:column;gap:var(--s3)}
.apm-sec{display:flex;flex-direction:column;gap:var(--s2)}
.apm-sec h3{margin:0;font-size:var(--fs-foot);font-weight:600;color:var(--ink-3)}
.apm-sec p{margin:0;font-size:var(--fs-foot);line-height:1.45;color:var(--ink-2)}
.apm-list{border:1px solid var(--line);border-radius:var(--r-l);overflow:hidden}
.apm-opt{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:48px;padding:var(--s2) 14px;border:0;background:transparent;color:var(--ink);font:500 var(--fs-callout)/1.3 var(--sans);text-align:left}
.apm-opt + .apm-opt{border-top:1px solid var(--line)}
.apm-opt:active{background:var(--hover)}
.apm-opt:focus-visible{outline-offset:-3px}
.apm-opt:disabled{opacity:.5}
.apm-name{flex:1;min-width:0}
.apm-name small{display:block;margin-top:2px;font-size:var(--fs-foot);font-weight:400;line-height:1.4;color:var(--ink-2)}
.apm-opt .apm-tick{flex:none;color:var(--acc-text);visibility:hidden}
.apm-opt[aria-checked=true] .apm-tick{visibility:visible}
.apm-opt.risk[aria-checked=true] .apm-word,.apm-opt.risk[aria-checked=true] .apm-tick{color:var(--bad)}
.apm-opt input{-webkit-appearance:none;appearance:none;flex:none;position:relative;width:46px;height:28px;margin:0;border-radius:var(--pill);background:var(--line-strong);cursor:pointer}
.apm-opt input::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--surface);transition:transform .15s}
.apm-opt input:checked{background:var(--acc)}
.apm-opt input:checked::after{transform:translateX(18px)}
.apm-opt input:focus-visible{border-radius:var(--pill)}
@media (prefers-reduced-motion:reduce){.apm-opt input::after{transition:none}}
`

export const MODE_JS = phoneText(String.raw`(function () {
  'use strict'
  var NAME = { bypass: T('modeBypass'), auto: T('modeAuto'), manual: T('modeManual') }
  var ABOUT = { bypass: T('modeBypassAbout'), auto: T('modeAutoAbout'), manual: T('modeManualAbout') }
  var ASKS = [['pay', T('askPay')], ['password', T('askPassword')], ['send', T('askSend')], ['push', 'git push'], ['delete', T('askDelete')]]
  // changed(상태): 맥이 돌려준 새 상태. confirm: 앱 확인 시트. prove: 앱 잠금 증명 (lock-client.ts)
  var deps = { rpc: null, toast: function () {}, confirm: null, prove: null, changed: function () {} }
  var state = null, paint = null, busy = false
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function ic(name, cls) {
    var ns = 'http://www.w3.org/2000/svg'
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('class', 'ic' + (cls ? ' ' + cls : '')); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    var u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s
  }
  // id가 null이면 기본 모드
  function of(id) { return state ? (id !== null && state.chats[id]) || state.default : '' }
  function repaint() { if (paint) paint() }
  function set(s) { state = s && s.chats ? s : null; repaint() }

  function send(method, args) {
    busy = true
    repaint()
    return deps.rpc(method, args).then(function (s) { busy = false; deps.changed(s) }, function (e) { busy = false; repaint(); throw e })
  }
  function failed(e) { repaint(); deps.toast(T('couldntChangeIt', { message: e.message }), true) }
  function pick(mode, id, done) {
    if (busy || !state) return
    if (mode === of(id)) { done(); return }
    function go() {
      var on = mode === 'bypass'
      deps.prove('mode:bypass:' + (id === null ? 'default' : id), on, function (proof) { return send('perm.setMode', on && proof ? [mode, id, proof] : [mode, id]) })
        .then(function () { deps.toast(id === null ? T('defaultModeIs', { mode: NAME[mode] }) : T('approvalModeIs', { mode: NAME[mode] })) }).catch(failed)
    }
    done()
    if (mode !== 'bypass') { go(); return }
    deps.confirm({ title: T('bypassConfirmTitle'), body: [T('bypassConfirmRuns'), T('bypassConfirmRule'), id === null ? T('bypassConfirmDefault') : T('bypassConfirmChat')], ok: T('bypassTurnOn'), danger: true, onOk: go })
  }

  function modeList(id, label, done) {
    var g = el('div', 'apm-list'), rows = ['bypass', 'auto', 'manual'].map(function (m) {
      var b = el('button', m === 'bypass' ? 'apm-opt risk' : 'apm-opt'), n = el('span', 'apm-name')
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('data-mode', m)
      n.appendChild(el('span', 'apm-word', NAME[m])); n.appendChild(el('small', '', ABOUT[m]))
      b.appendChild(n); b.appendChild(ic('check', 'apm-tick'))
      b.onclick = function () { pick(m, id, done) }
      g.appendChild(b)
      return b
    })
    g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label)
    return { box: g, paint: function () { rows.forEach(function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-mode') === of(id))); b.disabled = !state }) } }
  }

  /** 채팅: 이 대화의 모드. 고르면 시트를 닫는다. 작업자는 지휘자와 함께 바뀐다 */
  function chatCard(id, worker, close) {
    var box = el('div', 'apm-card'), sec = el('div', 'apm-sec'), l = modeList(id, T('approvalModeOfChat'), close)
    sec.appendChild(l.box)
    if (worker) sec.appendChild(el('p', '', T('modeWithOrchestrator')))
    sec.appendChild(el('p', '', T('modeWhenApplied')))
    box.appendChild(sec)
    paint = l.paint
    paint()
    return box
  }
  /** 설정 › 승인: 기본 모드와, 에이전트에게 한 줄로 알리는 승인받고 할 일 */
  function settingsCard() {
    var box = el('div', 'apm-card'), s1 = el('div', 'apm-sec'), s2 = el('div', 'apm-sec')
    var l = modeList(null, T('defaultMode'), function () {})
    s1.appendChild(el('h3', '', T('defaultMode'))); s1.appendChild(l.box); s1.appendChild(el('p', '', T('defaultModeAbout')))
    s2.appendChild(el('h3', '', T('askRule')))
    var g = el('div', 'apm-list'), boxes = ASKS.map(function (a) {
      var row = el('label', 'apm-opt'), i = el('input')
      i.type = 'checkbox'; i.setAttribute('role', 'switch'); i.setAttribute('data-ask', a[0])
      i.onchange = function () { send('perm.setAsk', [a[0], i.checked]).catch(failed) }
      row.appendChild(el('span', 'apm-name', a[1])); row.appendChild(i)
      g.appendChild(row)
      return i
    })
    s2.appendChild(g); s2.appendChild(el('p', '', T('askRuleAbout')))
    box.appendChild(s1); box.appendChild(s2)
    paint = function () {
      l.paint()
      // 보내는 동안은 누른 모양을 그대로 둔다
      if (!busy) boxes.forEach(function (i) { i.checked = !!state && state.asks[i.getAttribute('data-ask')]; i.disabled = !state })
    }
    paint()
    return box
  }
  /** 채팅 머리의 단추. id가 없거나 아직 모르면 숨긴다 */
  function button(b, id) {
    var m = id ? of(id) : ''
    b.hidden = !m
    b.textContent = ''
    if (!m) return
    b.className = m === 'bypass' ? 'on' : ''
    if (m === 'bypass') b.appendChild(ic('shield-alert'))
    b.appendChild(el('span', '', NAME[m]))
    // 방패가 붙으면 머리 줄이 좁아 화살표는 뺀다
    if (m !== 'bypass') b.appendChild(ic('chevron-down'))
    b.setAttribute('aria-label', T('approvalModeTap', { mode: NAME[m] }))
  }

  window.RideMode = {
    init: function (d) { Object.keys(d).forEach(function (k) { deps[k] = d[k] }) },
    set: set, of: of, name: function (id) { return NAME[of(id)] || '' }, button: button, chatCard: chatCard, settingsCard: settingsCard
  }
})()
`)
