// 폰 입력칸의 "/" 명령 목록(/slash.js → window.RideSlash). 무엇이 보이고 무엇이 화면 명령인지는 shared/slash-commands.ts가 정한다:
// 목록은 맥이 chat.slash로 가려서 주고, 별칭과 CLI가 스스로 처리하는 명령 이름은 아래에서 코드에 넣어 준다.
// 거르는 차례는 slashItems와 같다 (tests/unit/phone-slash-ui.test.ts가 비교한다). String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { ALIAS, LOCAL } from '@shared/slash-commands'
import { phoneText } from './phone-i18n'

export const SLASH_CSS = String.raw`
#slash{position:absolute;left:0;right:0;bottom:calc(100% + var(--s2));z-index:4;overflow:hidden;border:1px solid var(--line-strong);border-radius:var(--r-l);background:var(--surface);box-shadow:var(--shadow-2)}
#slash[hidden],#composer.big #slash{display:none}
#slash .sl-list{max-height:min(320px,calc(var(--vh,100dvh) * .4));overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
#slash .sl-i{display:flex;flex-direction:column;justify-content:center;gap:2px;min-height:var(--tap);padding:var(--s2) 14px;cursor:pointer}
#slash .sl-i + .sl-i{border-top:1px solid var(--line)}
#slash .sl-i[aria-selected=true],#slash .sl-i:active{background:var(--hover)}
#slash .sl-n{font:600 var(--fs-callout)/1.3 var(--mono);color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#slash .sl-d{font-size:var(--fs-foot);line-height:1.4;color:var(--ink-2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
#slash .sl-f{margin:0;padding:var(--s2) 14px;border-top:1px solid var(--line);font-size:var(--fs-foot);line-height:1.4;color:var(--ink-3)}
#composer:has(#slash:not([hidden])) #talkTip{display:none}
/* /usage·/status 시트 */
.usheet{display:flex;flex-direction:column;gap:var(--s3)}
.sl-st{margin:0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:var(--s3) var(--s4);font-size:var(--fs-callout);line-height:1.4}
.sl-st dt{color:var(--ink-2)}
.sl-st dd{margin:0;overflow-wrap:anywhere}
`

export const SLASH_JS = phoneText(String.raw`(function () {
  'use strict'
  var ALIAS = __ALIAS__, LOCAL = __LOCAL__
  var TEXT = { slashCompact: T('ui.slashCompact'), slashClear: T('ui.slashClear'), slashUsage: T('ui.slashUsage'), slashStatus: T('ui.slashStatus'), slashContext: T('ui.slashContext'), slashModel: T('ui.slashModel') }
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k) }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }

  function nameOf(t) { var m = /^\/([A-Za-z_][\w:.-]*)(?=\s|$)/.exec(t); return m ? (has(ALIAS, m[1]) ? ALIAS[m[1]] : m[1]) : '' }
  // 보내는 대신 열 화면 (shared slashScreen과 같다)
  function screen(t) {
    var n = nameOf(t)
    if (n === 'model') return t.indexOf('\n') >= 0 ? '' : n
    return (n === 'usage' || n === 'status') && /^\/\S+\s*$/.test(t) ? n : ''
  }
  function isLocal(t) { return LOCAL.indexOf(nameOf(t)) >= 0 }
  function query(t) { var m = /^\/([^\s/]*)$/.exec(t); return m ? m[1] : null }
  function filter(items, q) {
    q = q.toLowerCase()
    return items.map(function (c, i) {
      var names = [c.name].concat(c.aliases || []).map(function (n) { return n.toLowerCase() }), r = 9
      if (q && names.indexOf(q) >= 0) r = 0
      else if (names[0].indexOf(q) === 0) r = 1
      else if (names.some(function (n) { return n.indexOf(q) === 0 || n.split(':').some(function (p) { return p.indexOf(q) === 0 }) })) r = 2
      else if (names.some(function (n) { return n.indexOf(q) >= 0 }) || (c.text && c.description.toLowerCase().indexOf(q) >= 0)) r = 3
      return { c: c, r: r, i: i }
    }).filter(function (x) { return x.r < 9 }).sort(function (a, b) { return a.r - b.r || a.i - b.i }).map(function (x) { return x.c })
  }

  // d: { form, input, rpc, chat(): 대화 정보, screen(이름), run(글): 바로 보낸다, fill(글): 입력칸에 넣는다 }
  function init(d) {
    var box = el('div'), list = el('div', 'sl-list'), foot = el('p', 'sl-f', T('ui.slashUnknown'))
    var got = null, asked = '', closed = false, items = [], at = 0, last = null, composing = false
    box.id = 'slash'; box.hidden = true
    list.id = 'slashList'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', T('ui.slashMenu'))
    box.appendChild(list); box.appendChild(foot); d.form.appendChild(box)
    // 눌러도 입력칸이 초점을 잃어 키보드가 내려가지 않게 한다
    box.addEventListener('mousedown', function (e) { e.preventDefault() })

    function close() { box.hidden = true; items = []; d.input.removeAttribute('aria-controls'); d.input.removeAttribute('aria-activedescendant') }
    function mark() {
      ;[].forEach.call(list.children, function (r, i) { r.setAttribute('aria-selected', String(i === at)); if (i === at) { d.input.setAttribute('aria-activedescendant', r.id); r.scrollIntoView({ block: 'nearest' }) } })
    }
    function pick(c, enter) {
      var s = enter ? screen('/' + c.name) : ''
      close()
      if (s) d.screen(s)
      else if (enter && c.now) d.run('/' + c.name)
      else d.fill('/' + c.name + ' ')
    }
    function draw() {
      var q = query(d.input.value), c = d.chat()
      if (q === null || !c) { closed = false; asked = ''; last = null; close(); return }
      // 목록을 열 때마다 다시 받는다 (첫 메시지 뒤나 AI를 바꾼 뒤에는 달라진다)
      var key = c.id + ' ' + c.agent
      if (asked !== key) {
        asked = key; got = null
        d.rpc('chat.slash', [c.id]).then(function (r) {
          if (asked !== key || !r) return
          got = { known: r.known || !r.cli, items: r.items.map(function (x) { return has(TEXT, x.text) ? Object.assign({}, x, { description: TEXT[x.text] }) : x }) }
          draw()
        }, function () { if (asked === key) asked = '' })
      }
      if (q !== last) { last = q; at = 0 }
      items = got && !closed ? filter(got.items, q) : []
      if (!items.length) { close(); return }
      list.textContent = ''
      items.forEach(function (x, i) {
        var r = el('div', 'sl-i'); r.id = 'slash-' + i; r.setAttribute('role', 'option'); r.setAttribute('data-slash', x.name)
        r.appendChild(el('span', 'sl-n', '/' + x.name))
        if (x.description) r.appendChild(el('span', 'sl-d', x.description))
        r.onclick = function () { pick(x, true) }
        list.appendChild(r)
      })
      foot.hidden = got.known
      box.hidden = false
      d.input.setAttribute('aria-controls', 'slashList')
      mark()
    }
    d.input.addEventListener('input', draw)
    d.input.addEventListener('compositionstart', function () { composing = true })
    d.input.addEventListener('compositionend', function () { composing = false })
    // 외부 키보드. 입력칸의 Enter 처리(enter-client.ts)보다 먼저 받는다
    d.form.addEventListener('keydown', function (e) {
      if (e.target !== d.input || box.hidden || !items.length || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return
      var k = e.key
      if (composing || e.isComposing || e.keyCode === 229) {
        // 조합 중 Enter는 글자만 끝낸다: 고르지도 보내지도 않는다
        if (k === 'Enter' || e.code === 'Enter') { e.preventDefault(); e.stopPropagation() }
        return
      }
      if (k === 'Enter') {
        // 화면 키보드의 Enter는 줄바꿈으로 둔다 (폰은 눌러서 고른다)
        if (document.documentElement.classList.contains('kb') || !e.code || e.code === 'Unidentified') return
        var c = items[at], q = query(d.input.value)
        if (!c.now && c.name === q) return // 이름을 끝까지 적었다: 그대로 보낸다
        pick(c, true)
      } else if (k === 'ArrowDown') { at = (at + 1) % items.length; mark() }
      else if (k === 'ArrowUp') { at = (at + items.length - 1) % items.length; mark() }
      else if (k === 'Tab') pick(items[at], false)
      else if (k === 'Escape') { closed = true; close() }
      else return
      e.preventDefault(); e.stopPropagation()
    }, true)
    // 입력칸 값이 코드로 바뀌었을 때(보낸 뒤, 다른 대화) 부른다
    return { sync: draw }
  }
  /** /status 시트 본문. rows: [이름, 글 또는 요소] */
  function statusCard(rows) {
    var dl = el('dl', 'sl-st')
    rows.forEach(function (r) { dl.appendChild(el('dt', '', r[0])); var v = el('dd'); if (typeof r[1] === 'string') v.textContent = r[1]; else v.appendChild(r[1]); dl.appendChild(v) })
    return dl
  }
  window.RideSlash = { init: init, screen: screen, isLocal: isLocal, query: query, filter: filter, statusCard: statusCard }
})()
`.replace('__ALIAS__', JSON.stringify(ALIAS)).replace('__LOCAL__', JSON.stringify([...LOCAL])))
