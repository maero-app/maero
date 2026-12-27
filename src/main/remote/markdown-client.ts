// 폰 채팅의 마크다운 렌더러(/markdown.js → window.RideMarkdown). 답변의 **굵게**·목록·코드 블록·표·인용·링크를 그린다.
// 안전: innerHTML을 쓰지 않는다. parse()가 블록·인라인 토큰 배열을 만들고 render()가 createElement + textContent로만 그린다.
// 링크는 http/https만 <a>로 만들고(새 창, noopener), 나머지는 글자 그대로 둔다.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다 (백틱 문자는 String.fromCharCode(96)으로 만든다).
// parse()는 DOM 없이 돌아가므로 tests/unit/phone-markdown.test.ts가 vm으로 직접 검사한다.
import { phoneText } from './phone-i18n'

export const MARKDOWN_CSS = String.raw`
.md{display:flex;flex-direction:column;gap:var(--s3)}
.md>*{margin:0}
.md p{white-space:pre-wrap}
.md h3,.md h4{font-size:var(--fs-head);line-height:var(--lh-head);font-weight:700;letter-spacing:-.01em;margin-top:var(--s1)}
.md h3.h1{font-size:var(--fs-title3);line-height:1.3}
.md ul,.md ol{margin:0;padding-left:var(--s6);display:flex;flex-direction:column;gap:var(--s1)}
.md li{padding-left:2px}
.md li::marker{color:var(--ink-2)}
.md blockquote{border-left:3px solid var(--line-strong);padding:0 0 0 var(--s3);color:var(--ink-2)}
.md hr{border:0;border-top:1px solid var(--line);margin:var(--s1) 0}
.md strong{font-weight:700}
.md em{font-style:italic}
.md del{text-decoration:line-through;color:var(--ink-2)}
.md a{color:var(--acc-text);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
.md code.ic2{font:var(--fs-code)/1.4 var(--mono);background:var(--raise);border:1px solid var(--line);border-radius:var(--r-xs);padding:1px 5px;overflow-wrap:anywhere}
.md .cb{position:relative;display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-s);background:var(--surface);overflow:hidden}
.md .cb .cbh{display:flex;align-items:center;gap:var(--s2);padding-left:var(--s3);border-bottom:1px solid var(--line);background:var(--raise)}
.md .cb .lang{flex:1;min-width:0;font:600 var(--fs-cap)/1 var(--sans);color:var(--ink-2)}
.md .cb .cb-copy{flex:none;display:inline-flex;align-items:center;gap:var(--s1);min-height:var(--tap);min-width:var(--tap);padding:0 var(--s3);border:0;background:transparent;color:var(--ink-2);font-size:var(--fs-foot);font-weight:700}
.md .cb .cb-copy .ic{width:16px;height:16px}
.md .cb .cb-copy.done{color:var(--ok)}
.md .cb pre{margin:0;padding:var(--s2) var(--s3) var(--s3);overflow-x:auto;-webkit-overflow-scrolling:touch;font:var(--fs-code)/1.5 var(--mono);white-space:pre;tab-size:2}
/* 가로로 넘치면 오른쪽 끝을 흐리게 해 더 있다는 것을 보인다 (iOS는 스크롤 막대를 숨긴다). 끝까지 밀면 걷는다 */
.md .cb.over:not(.end) pre{-webkit-mask-image:linear-gradient(90deg,currentColor calc(100% - 40px),transparent);mask-image:linear-gradient(90deg,currentColor calc(100% - 40px),transparent)}
.md .tbl{overflow-x:auto;-webkit-overflow-scrolling:touch;border:1px solid var(--line);border-radius:var(--r-s)}
.md table{border-collapse:collapse;font-size:var(--fs-sub);line-height:1.4;min-width:100%}
.md th,.md td{padding:var(--s2) var(--s3);text-align:left;vertical-align:top;border-bottom:1px solid var(--line);white-space:nowrap}
.md td{white-space:normal;min-width:6em;word-break:keep-all;overflow-wrap:break-word}
.md th{background:var(--raise);font-weight:700}
.md tr:last-child td{border-bottom:0}
`

export const MARKDOWN_JS = phoneText(String.raw`(function () {
  'use strict'
  var BT = String.fromCharCode(96)
  var FENCE = BT + BT + BT
  var SVG = 'http://www.w3.org/2000/svg'

  // ── 인라인: **굵게**, *기울임*/_기울임_, ~~취소~~, 백틱 코드, [글](http주소), 맨 URL ──
  function inline(s) {
    var out = []
    var i = 0, buf = ''
    function flush() { if (buf) { out.push({ t: 'text', v: buf }); buf = '' } }
    while (i < s.length) {
      var c = s[i]
      if (c === BT) {
        var j = s.indexOf(BT, i + 1)
        if (j > i) { flush(); out.push({ t: 'code', v: s.slice(i + 1, j) }); i = j + 1; continue }
      }
      if ((c === '*' && s[i + 1] === '*') || (c === '_' && s[i + 1] === '_')) {
        var mk = c + c, k = s.indexOf(mk, i + 2)
        if (k > i + 2) { flush(); out.push({ t: 'strong', c: inline(s.slice(i + 2, k)) }); i = k + 2; continue }
      }
      if (c === '~' && s[i + 1] === '~') {
        var k2 = s.indexOf('~~', i + 2)
        if (k2 > i + 2) { flush(); out.push({ t: 'del', c: inline(s.slice(i + 2, k2)) }); i = k2 + 2; continue }
      }
      if ((c === '*' || c === '_') && s[i + 1] && s[i + 1] !== ' ' && s[i + 1] !== c) {
        // 단어 안의 _ (snake_case)는 기울임으로 보지 않는다
        var prev = i > 0 ? s[i - 1] : ' '
        if (c === '*' || !/[0-9A-Za-z]/.test(prev)) {
          var k3 = s.indexOf(c, i + 1)
          var after = s[k3 + 1] || ' '
          if (k3 > i + 1 && s[k3 - 1] !== ' ' && (c === '*' || !/[0-9A-Za-z]/.test(after))) { flush(); out.push({ t: 'em', c: inline(s.slice(i + 1, k3)) }); i = k3 + 1; continue }
        }
      }
      if (c === '[' || (c === '!' && s[i + 1] === '[')) {
        // 로컬 이미지 경로 링크·이미지(![](/…png), [x.png](file://…))는 이름만 글로 남긴다. 그림은 답 아래 썸네일로 따로 나온다
        var li = /^!?\[([^\]\n]*)\]\(((?!https?:)[^\s)]+\.(?:png|jpe?g|webp|gif))\)/i.exec(s.slice(i))
        if (li) { flush(); out.push({ t: 'text', v: li[1] || li[2].split('/').pop() }); i += li[0].length; continue }
      }
      if (c === '[') {
        var m = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(s.slice(i))
        if (m) { flush(); out.push({ t: 'link', href: m[2], c: inline(m[1]) }); i += m[0].length; continue }
      }
      if (c === 'h' && (i === 0 || /[\s(]/.test(s[i - 1]))) {
        var u = /^https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/.exec(s.slice(i))
        if (u) { flush(); out.push({ t: 'link', href: u[0], c: [{ t: 'text', v: u[0] }] }); i += u[0].length; continue }
      }
      buf += c
      i++
    }
    flush()
    return out
  }

  // ── 블록: 코드 펜스, 제목(#), 인용(>), 목록(-, *, +, 1.), 표(|), 가로줄, 문단 ──
  function isTableSep(l) { return /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l) }
  function cells(l) {
    var t = l.trim()
    if (t[0] === '|') t = t.slice(1)
    if (t[t.length - 1] === '|') t = t.slice(0, -1)
    return t.split('|').map(function (x) { return inline(x.trim()) })
  }
  function parse(text) {
    var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
    var blocks = [], i = 0
    while (i < lines.length) {
      var l = lines[i]
      if (l.trim().indexOf(FENCE) === 0 || /^\s*~~~/.test(l)) {
        var fence = l.trim().slice(0, 3)
        var lang = l.trim().slice(3).trim().split(/\s/)[0] || ''
        var body = []
        i++
        while (i < lines.length && lines[i].trim().indexOf(fence) !== 0) { body.push(lines[i]); i++ }
        i++
        blocks.push({ t: 'code', lang: lang, v: body.join('\n') })
        continue
      }
      if (!l.trim()) { i++; continue }
      var h = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l)
      if (h) { blocks.push({ t: 'h', n: h[1].length, c: inline(h[2]) }); i++; continue }
      if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(l)) { blocks.push({ t: 'hr' }); i++; continue }
      if (/^\s{0,3}>/.test(l)) {
        var q = []
        while (i < lines.length && /^\s{0,3}>/.test(lines[i])) { q.push(lines[i].replace(/^\s{0,3}>\s?/, '')); i++ }
        blocks.push({ t: 'quote', c: parse(q.join('\n')) })
        continue
      }
      if (l.indexOf('|') >= 0 && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        var head = cells(l), rows = []
        i += 2
        while (i < lines.length && lines[i].indexOf('|') >= 0 && lines[i].trim()) { rows.push(cells(lines[i])); i++ }
        blocks.push({ t: 'table', head: head, rows: rows })
        continue
      }
      var li = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(l)
      if (li) {
        var ordered = /\d/.test(li[2])
        var start = ordered ? parseInt(li[2], 10) : 1
        var items = []
        while (i < lines.length) {
          var m2 = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/.exec(lines[i])
          if (m2 && /\d/.test(m2[2]) === ordered) { items.push(m2[3]); i++; continue }
          // 들여쓴 이어지는 줄은 앞 항목에 붙인다
          if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1] += '\n' + lines[i].trim(); i++; continue }
          break
        }
        blocks.push({ t: ordered ? 'ol' : 'ul', start: start, items: items.map(inline) })
        continue
      }
      var para = [l]
      i++
      while (i < lines.length && lines[i].trim() && !/^\s{0,3}(#{1,6}\s|>|([-*+]|\d{1,3}[.)])\s)/.test(lines[i]) && lines[i].trim().indexOf(FENCE) !== 0) { para.push(lines[i]); i++ }
      blocks.push({ t: 'p', c: inline(para.join('\n')) })
    }
    return blocks
  }

  // ── 그리기: 모든 글자는 textContent/createTextNode로만 ──
  function el(tag, cls) { var e = document.createElement(tag); if (cls) e.className = cls; return e }
  function putInline(parent, toks) {
    toks.forEach(function (k) {
      if (k.t === 'text') parent.appendChild(document.createTextNode(k.v))
      else if (k.t === 'code') { var c = el('code', 'ic2'); c.textContent = k.v; parent.appendChild(c) }
      else if (k.t === 'link') {
        var a = el('a'); a.href = k.href; a.target = '_blank'; a.rel = 'noopener noreferrer'
        putInline(a, k.c); parent.appendChild(a)
      } else { var w = el(k.t === 'strong' ? 'strong' : k.t === 'em' ? 'em' : 'del'); putInline(w, k.c); parent.appendChild(w) }
    })
  }
  function putBlocks(box, blocks) {
    blocks.forEach(function (b) {
      if (b.t === 'p') { var p = el('p'); putInline(p, b.c); box.appendChild(p) }
      else if (b.t === 'h') { var h = el(b.n <= 2 ? 'h3' : 'h4', b.n === 1 ? 'h1' : ''); putInline(h, b.c); box.appendChild(h) }
      else if (b.t === 'hr') box.appendChild(el('hr'))
      else if (b.t === 'quote') { var q = el('blockquote'); putBlocks(q, b.c); box.appendChild(q) }
      else if (b.t === 'ul' || b.t === 'ol') {
        var l = el(b.t)
        if (b.t === 'ol' && b.start !== 1) l.setAttribute('start', String(b.start))
        b.items.forEach(function (it) { var x = el('li'); putInline(x, it); l.appendChild(x) })
        box.appendChild(l)
      } else if (b.t === 'code') {
        box.appendChild(codeBlock(b))
      } else if (b.t === 'table') {
        var wrap = el('div', 'tbl'); wrap.tabIndex = 0
        var tb = el('table'), th = el('thead'), tr = el('tr')
        b.head.forEach(function (c) { var x = el('th'); putInline(x, c); tr.appendChild(x) })
        th.appendChild(tr); tb.appendChild(th)
        var body = el('tbody')
        b.rows.forEach(function (r) { var row = el('tr'); r.forEach(function (c) { var x = el('td'); putInline(x, c); row.appendChild(x) }); body.appendChild(row) })
        tb.appendChild(body); wrap.appendChild(tb); box.appendChild(wrap)
      }
    })
  }
  // 코드 블록: 머리 줄(언어 이름 + 복사 버튼) + 가로 스크롤 본문. 넘치는지는 그려진 뒤에 재서 .over를 붙인다
  function codeBlock(b) {
    var cb = el('div', 'cb'), hd = el('div', 'cbh'), lg = el('span', 'lang')
    lg.textContent = b.lang || T('code')
    hd.appendChild(lg)
    var cp = el('button', 'cb-copy'); cp.type = 'button'
    function label(done) {
      cp.classList.toggle('done', done)
      cp.textContent = ''
      var sv = document.createElementNS(SVG, 'svg'), u = document.createElementNS(SVG, 'use')
      sv.setAttribute('class', 'ic'); sv.setAttribute('viewBox', '0 0 24 24'); sv.setAttribute('aria-hidden', 'true')
      u.setAttribute('href', done ? '#i-check' : '#i-copy'); sv.appendChild(u)
      var t = el('span'); t.textContent = done ? T('copied') : T('copy')
      cp.appendChild(sv); cp.appendChild(t)
      cp.setAttribute('aria-label', done ? T('copied') : T('copyCode'))
    }
    label(false)
    cp.onclick = function () {
      var C = window.RideCopy
      if (!C) return
      C.copy(b.v).then(function (ok) { if (!ok) return; label(true); setTimeout(function () { if (cp.isConnected) label(false) }, 1500) })
    }
    hd.appendChild(cp)
    cb.appendChild(hd)
    var pre = el('pre'); pre.tabIndex = 0
    var code = el('code'); code.textContent = b.v; pre.appendChild(code)
    cb.appendChild(pre)
    function measure() {
      var over = pre.scrollWidth > pre.clientWidth + 1
      cb.classList.toggle('over', over)
      cb.classList.toggle('end', over && pre.scrollLeft + pre.clientWidth >= pre.scrollWidth - 4)
    }
    pre.addEventListener('scroll', measure, { passive: true })
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(measure)
    return cb
  }
  /** box 안에 text를 마크다운으로 그린다. box에는 class "md"가 붙는다 */
  function render(box, text) {
    box.classList.add('md')
    putBlocks(box, parse(text))
    return box
  }
  window.RideMarkdown = { parse: parse, inline: inline, render: render }
})()
`)
