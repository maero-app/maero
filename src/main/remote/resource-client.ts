// 폰 맥 자원 보기(/resource.js → window.RideResource): 설정 › 맥 자원 시트. 읽기만 한다.
// 시트가 화면에 있고 폰이 켜져 있는 동안만 3초마다 묻는다. 묻지 않으면 맥도 재지 않는다 (resource/service.ts의 PHONE_LEASE_MS).
// 글 형식은 shared/resource.ts와 같다 (tests/unit/phone-resource-ui.test.ts가 비교한다). String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { phoneText } from './phone-i18n'

export const RESOURCE_CSS = String.raw`
.rs-card{display:flex;flex-direction:column;gap:var(--s4)}
.rs-grid{display:grid;grid-template-columns:1fr 1fr;gap:var(--s2)}
.rs-tile{min-width:0;padding:var(--s3);border:1px solid var(--line);border-radius:var(--r-l)}
.rs-tile h3{margin:0;font-size:var(--fs-foot);font-weight:500;color:var(--ink-2)}
.rs-tile .v{margin:2px 0 0;font-size:var(--fs-head);font-weight:600;font-variant-numeric:tabular-nums}
.rs-tile .n{display:flex;align-items:center;gap:4px;margin:2px 0 0;font-size:var(--fs-foot);color:var(--ink-2)}
.rs-tile .n .ic{width:14px;height:14px}
.rs-tile .n.warn{color:var(--warn)}
.rs-tile .n.danger{color:var(--bad)}
.rs-tile svg.rs-line{display:block;width:100%;height:32px;margin-top:var(--s2);overflow:visible}
.rs-line path{fill:none;stroke:var(--acc);stroke-width:2;stroke-linejoin:round;stroke-linecap:round;vector-effect:non-scaling-stroke}
.rs-line line{stroke:var(--line);vector-effect:non-scaling-stroke}
.rs-sec h3{display:flex;flex-wrap:wrap;align-items:baseline;gap:0 var(--s2);margin:0 0 var(--s2);font-size:var(--fs-foot);font-weight:600;color:var(--ink-2)}
.rs-sec h3 span{font-weight:400;font-variant-numeric:tabular-nums}
.rs-list{border:1px solid var(--line);border-radius:var(--r-l);overflow:hidden}
.rs-row{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:44px;padding:var(--s2) var(--s3);border:0;background:transparent;color:var(--ink);font:400 var(--fs-sub)/1.35 var(--sans);text-align:left}
.rs-row + .rs-row{border-top:1px solid var(--line)}
button.rs-row:active{background:var(--hover)}
button.rs-row:focus-visible{outline-offset:-3px}
.rs-row .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rs-row .t small{display:block;overflow:hidden;text-overflow:ellipsis;font-size:var(--fs-foot);color:var(--ink-2)}
.rs-row .u{flex:none;min-width:52px;text-align:right;font-variant-numeric:tabular-nums}
.rs-card p.about{margin:0;font-size:var(--fs-foot);line-height:1.45;color:var(--ink-2)}
`

export const RESOURCE_JS = phoneText(String.raw`(function () {
  'use strict'
  var EVERY = 3000, SPAN = 300000
  var PRESSURE = { normal: T('ui.resNormal'), warn: T('ui.resWarn'), critical: T('ui.resCritical') }
  var PART = { app: T('ui.resApp'), browser: T('ui.resBrowser'), voice: T('ui.resVoice'), terminal: T('ui.resTerminal'), computer: T('ui.resComputer') }
  var NONE = T('ui.unavailable'), WAIT = T('ui.resMeasuring')
  var deps = { rpc: null }, box = null, timer = null, turn = 0
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function svg(tag, at) { var n = document.createElementNS('http://www.w3.org/2000/svg', tag); Object.keys(at).forEach(function (k) { n.setAttribute(k, at[k]) }); return n }
  function unit(n, k) { var g = n / k / k / k; return g >= 1 ? (g >= 100 ? Math.round(g) : g.toFixed(1)) + 'GB' : Math.round(n / k / k) + 'MB' }
  function mem(n) { return n == null ? NONE : unit(n, 1024) }
  function disk(n) { return unit(n, 1000) }
  function pct(n) { return n > 0 && n < 0.1 ? '<0.1%' : n < 9.95 ? +n.toFixed(1) + '%' : Math.round(n) + '%' }
  function cpu(n, measuring) { return n != null ? pct(n) : measuring ? WAIT : NONE }

  function line(s, key, label) {
    var g = svg('svg', { 'class': 'rs-line', viewBox: '0 0 160 32', preserveAspectRatio: 'none', role: 'img', 'aria-label': label })
    var d = '', pen = false, before = 0
    s.points.forEach(function (p) {
      var v = p[key]
      if (v == null || p.at - before > 25000) pen = false
      before = p.at
      if (v == null) return
      d += (pen ? 'L' : 'M') + (160 - Math.max(0, s.at - p.at) / SPAN * 160).toFixed(1) + ' ' + (31 - v / 100 * 30).toFixed(1)
      pen = true
    })
    g.appendChild(svg('line', { x1: 0, x2: 160, y1: 32, y2: 32 }))
    g.appendChild(svg('path', { d: d }))
    return g
  }
  function tile(name, value, note, level, chart) {
    var t = el('section', 'rs-tile')
    t.appendChild(el('h3', '', name)); t.appendChild(el('p', 'v', value))
    if (note) {
      var n = el('p', 'n ' + level)
      if (level !== 'ok') { var i = svg('svg', { 'class': 'ic', viewBox: '0 0 24 24', 'aria-hidden': 'true' }); i.appendChild(svg('use', { href: '#i-alert' })); n.appendChild(i) }
      n.appendChild(el('span', '', note)); t.appendChild(n)
    }
    if (chart) t.appendChild(chart)
    return t
  }
  function row(name, sub, u, measuring, id) {
    var r = el(id ? 'button' : 'div', 'rs-row'), t = el('span', 't', name)
    if (sub) t.appendChild(el('small', '', sub))
    r.appendChild(t); r.appendChild(el('span', 'u', cpu(u.cpu, measuring))); r.appendChild(el('span', 'u', mem(u.mem)))
    if (id) { r.type = 'button'; r.setAttribute('data-chat', id); r.onclick = function () { document.dispatchEvent(new CustomEvent('maero:open-chat', { detail: id })) } }
    return r
  }
  function section(title, sum, rows) {
    var s = el('section', 'rs-sec'), h = el('h3', '', title), l = el('div', 'rs-list')
    if (sum) h.appendChild(el('span', '', sum))
    rows.forEach(function (r) { l.appendChild(r) })
    s.appendChild(h); s.appendChild(l)
    return s
  }
  function paint(s) {
    // 3초마다 다시 그려도 누르려던 줄의 초점은 지킨다
    var on = document.activeElement, keep = on && box.contains(on) ? on.getAttribute('data-chat') : null
    box.textContent = ''
    var g = el('div', 'rs-grid'), d = s.detail
    g.appendChild(tile('CPU', cpu(s.cpu, s.measuring), s.level.cpu !== 'ok' ? T('ui.resBusy') : T('ui.resLast5'), s.level.cpu, line(s, 'cpu', T('ui.resCpuTrend'))))
    g.appendChild(tile(T('ui.resMemory'), mem(s.mem.used) + ' / ' + mem(s.mem.total), T('ui.resPressure', { v: PRESSURE[s.mem.pressure] || NONE }), s.level.mem, line(s, 'mem', T('ui.resMemTrend'))))
    g.appendChild(tile(T('ui.resSwap'), s.swap ? mem(s.swap.used) : NONE, '', 'ok'))
    g.appendChild(tile(T('ui.resDisk'), s.disk ? T('ui.resFree', { v: disk(s.disk.free) }) : NONE, s.disk ? T('ui.resOf', { v: disk(s.disk.total) }) : '', s.level.disk))
    box.appendChild(g)
    if (!d) { box.appendChild(el('p', 'about', s.measuring ? WAIT : T('ui.resNoProcs'))); return }
    box.appendChild(section(T('ui.resMaero'), cpu(d.maero.cpu, d.measuring) + ' · ' + mem(d.maero.mem), d.chats.map(function (c) {
      return row(c.title || T('untitled'), c.parentTitle ? T('ui.resWorkerOf', { v: c.parentTitle }) : '', c, d.measuring, c.id)
    }).concat(d.parts.map(function (p) { return row(PART[p.kind], '', p, d.measuring) }))))
    if (d.others.length) box.appendChild(section(T('ui.resOthers'), '', d.others.map(function (o) { return row(o.name, '', o, d.measuring) })))
    box.appendChild(el('p', 'about', T('ui.resAbout')))
    if (keep) Array.prototype.forEach.call(box.querySelectorAll('[data-chat]'), function (b) { if (b.getAttribute('data-chat') === keep) b.focus() })
  }
  function ask() {
    clearTimeout(timer)
    if (!box || !box.isConnected) { box = null; return }
    if (document.hidden) return
    var mine = ++turn
    deps.rpc('resource.get', []).then(function (s) { if (mine === turn && box && box.isConnected) { paint(s); timer = setTimeout(ask, s.measuring || s.detail && s.detail.measuring ? 1200 : EVERY) } }, function () {
      if (mine !== turn || !box || !box.isConnected) return
      // 옛 값을 지금 값처럼 두지 않는다
      box.textContent = ''
      box.appendChild(el('p', 'about', NONE))
      timer = setTimeout(ask, EVERY)
    })
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) ask() })
  window.RideResource = {
    init: function (d) { deps.rpc = d.rpc },
    card: function () {
      box = el('div', 'rs-card')
      box.appendChild(el('p', 'about', WAIT))
      // 시트에 붙은 뒤에 묻는다
      setTimeout(ask, 0)
      return box
    }
  }
})()
`)
