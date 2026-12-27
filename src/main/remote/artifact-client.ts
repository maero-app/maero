// 폰 채팅의 작업 결과물 카드와 전체 화면 뷰어(/artifact.js → window.RideArtifacts).
// 에이전트 답 글에 기본 작업 폴더나 등록된 프로젝트 아래 .html/.png/.jpg/.webp/.svg/.pdf/.md 경로가 있으면 서버(artifact.cards RPC)가 존재·허용을 확인한
// 파일만 카드로 돌려준다 (경로 대신 이름·폴더·서명 토큰 URL). 카드를 누르면 artifact.open으로 새 토큰을 받아 연다.
// - HTML: iframe sandbox="allow-scripts"(같은 출처 권한 없음). 서버 응답 CSP도 sandbox라 앱 쿠키·API에 닿지 못한다.
//   "폰" = 화면 폭 그대로, "PC" = 1440폭으로 그린 뒤 화면 폭에 맞춰 축소(확대·축소 버튼). 확대해도 iframe은 보이는 높이만큼만
//   키운다(가로는 바깥 스크롤, 세로는 페이지 안 스크롤): 확대 배율의 제곱이 아니라 배율에 비례하는 그림 메모리만 쓴다 (iOS).
// - 같은 카드를 만료 5분 전까지 다시 열면 받은 주소를 그대로 써 브라우저 캐시를 탄다. 주소가 만료되면 다시 연결·앞으로 올 때 새로 받는다.
// - 이미지: 기존 사진 뷰어(viewer.js, 핀치·스와이프)로 넘긴다. PDF: 브라우저 내장 뷰어(iframe) + "새 창에서 열기".
// - 마크다운: 글을 받아 기존 렌더러(markdown.js)로 그린다.
// - 공유: 공유 시트(navigator.share files) → 안 되면 내려받기(?dl=1).
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 인라인 style 속성은 CSP가 막으므로 모양은 클래스, 크기·배율은 CSSOM(el.style)으로만 준다.
import { phoneText } from './phone-i18n'
import { WORK_DIR_PARTS } from '@shared/identity'

export const ARTIFACT_CSS = String.raw`
.acards{display:flex;flex-direction:column;gap:var(--s2);margin-top:var(--s2)}
.acard{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:60px;padding:var(--s2) var(--s3) var(--s2) var(--s2);border:1px solid var(--line-2);border-radius:var(--r-l);background:var(--surface);color:var(--ink);text-align:left;font:inherit}
.acard:active{background:var(--hover)}
.acard .th{flex:none;width:44px;height:44px;border-radius:var(--r-m);background:var(--raise);display:grid;place-items:center;overflow:hidden;color:var(--ink-2)}
.acard .th img{width:100%;height:100%;object-fit:cover;display:block}
.acard .t{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.acard .n{font-size:var(--fs-callout);font-weight:600;line-height:var(--lh-tight);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.acard .f{font-size:var(--fs-foot);color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left}
.acard .k{flex:none;font:600 var(--fs-cap)/1 var(--sans);color:var(--ink-2);background:var(--raise);border-radius:var(--r-xs);padding:3px 6px;text-transform:uppercase}
.acard .go{flex:none;color:var(--ink-3)}
#av{position:fixed;inset:0;z-index:18;display:flex;flex-direction:column;background:var(--bg);color:var(--ink)}
#av[hidden]{display:none!important}
#av .av-top{flex:none;display:flex;align-items:center;gap:var(--s1);padding:calc(var(--sat) + 4px) calc(var(--sar) + 6px) 4px calc(var(--sal) + 6px);border-bottom:1px solid var(--line);background:var(--panel)}
#av .av-tt{flex:1;min-width:0;display:flex;flex-direction:column}
#av .av-name{font-size:var(--fs-head);font-weight:600;line-height:var(--lh-tight);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#av .av-dir{font-size:var(--fs-foot);color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;direction:rtl;text-align:left}
#av .av-tools{flex:none;display:flex;align-items:center;justify-content:space-between;gap:var(--s2);padding:6px calc(var(--sar) + 10px) 6px calc(var(--sal) + 10px);border-bottom:1px solid var(--line);background:var(--panel)}
#av .av-tools[hidden]{display:none}
#av .seg{display:inline-flex;padding:2px;border-radius:var(--r-m);background:var(--raise);gap:2px}
#av .seg button{min-height:36px;display:inline-flex;align-items:center;gap:6px;padding:0 var(--s3);border:0;border-radius:var(--r-s);background:transparent;color:var(--ink-2);font-size:var(--fs-sub);font-weight:600}
#av .seg button[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:var(--shadow-1)}
#av .seg .ic{width:16px;height:16px}
#av .zoom{display:inline-flex;align-items:center;gap:2px}
#av .zoom[hidden]{display:none}
#av .zoom .icon-btn{width:36px;height:36px}
#av .zoom .icon-btn .ic{width:18px;height:18px}
#av .zv{min-width:48px;text-align:center;font-size:var(--fs-sub);font-weight:600;color:var(--ink-2);font-variant-numeric:tabular-nums}
#av .av-stage{flex:1;min-height:0;position:relative;overflow:auto;-webkit-overflow-scrolling:touch;background:var(--raise)}
#av .av-stage.phone{overflow:hidden}
#av .av-wrap{position:relative;overflow:hidden}
#av .av-stage.phone .av-wrap{width:100%;height:100%}
#av .av-stage iframe{display:block;border:0;background:var(--surface)}
#av .av-stage.phone iframe{width:100%;height:100%}
#av .av-stage.pc iframe{position:absolute;left:0;top:0;transform-origin:0 0}
#av .av-stage.pdf iframe{width:100%;height:100%}
#av .av-md{padding:var(--s4) calc(var(--sar) + 16px) calc(var(--sab) + 32px) calc(var(--sal) + 16px);background:var(--bg);min-height:100%}
#av .av-load,#av .av-miss{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--s2);color:var(--ink-2);font-size:var(--fs-sub);padding:0 var(--s6);text-align:center}
#av .av-msg{flex:none;min-height:0;font-size:var(--fs-foot);color:var(--ink-2);text-align:center;padding:0 var(--s3)}
#av .av-msg:empty{display:none}
#av .av-msg:not(:empty){padding:6px var(--s3) calc(var(--sab) + 6px);border-top:1px solid var(--line);background:var(--panel)}
#av .av-msg.bad{color:var(--bad)}
#av .av-btn{min-height:var(--tap);display:inline-flex;align-items:center;gap:6px;padding:0 var(--s3);border:0;border-radius:var(--r-m);background:transparent;color:var(--ink);font-size:var(--fs-sub);font-weight:600;text-decoration:none}
#av .av-btn:active{background:var(--hover)}
#av .av-btn .ic{width:20px;height:20px}
#av .av-btn[hidden]{display:none}
`

export const ARTIFACT_JS = phoneText(String.raw`(function () {
  'use strict'
  var PCW = 1440
  var ZOOMS = [1, 1.5, 2, 3, 4]
  var REFRESH_MS = 10 * 60 * 1000
  var REUSE_MS = 5 * 60 * 1000
  var THUMB_W = 160
  var RETRY_MS = 60 * 1000
  var MAX_SHARE = 25 * 1024 * 1024
  var SANDBOX = 'allow-scripts'
  // 서버에 물어볼 만한 글인지 (경로 + 결과물 확장자). 실제 추출·검사는 서버(artifacts.ts)가 한다
  var LOOKS = /(?:~\/|\/)[^\s]*\.(?:html?|png|jpe?g|webp|svg|pdf|md)(?![\w\/])/i
  var LABEL = { html: 'HTML', image: T('image2'), pdf: 'PDF', md: T('document') }

  // ── 순수 계산 (tests/unit/phone-artifacts.test.ts가 vm으로 부른다) ──
  // PC 크기: 1440폭 페이지를 화면 폭 W에 맞춘 배율(fit) × 확대 단계(zoom). 페이지 높이는 그 배율에서 화면 높이 H를 채우는 만큼
  // (확대해도 바깥 틀은 화면 높이 그대로라 세로는 페이지 안에서 스크롤, 가로만 바깥에서 스크롤)
  function pcLayout(W, H, zoom) {
    var fit = W > 0 ? W / PCW : 1
    var s = fit * (zoom > 0 ? zoom : 1)
    var fh = Math.max(1, Math.round(H / s))
    return { fit: fit, s: s, fw: PCW, fh: fh, ww: Math.round(PCW * s), wh: Math.round(fh * s), pct: Math.round(s * 100) }
  }
  function nextZoom(z, dir) {
    var i = ZOOMS.indexOf(z)
    if (i < 0) i = 0
    i = Math.max(0, Math.min(ZOOMS.length - 1, i + (dir > 0 ? 1 : -1)))
    return ZOOMS[i]
  }
  // 같은 출처의 결과물 주소만 받는다 (/av/<토큰>/…)
  function okUrl(u) { return typeof u === 'string' && /^\/av\/[A-Za-z0-9_.-]+\/[^?#]+(\?dl=1)?$/.test(u) }
  function looks(text) { return typeof text === 'string' && LOOKS.test(text) }
  var math = { pcLayout: pcLayout, nextZoom: nextZoom, okUrl: okUrl, looks: looks, folderText: folderText, SANDBOX: SANDBOX, PCW: PCW }
  if (typeof document === 'undefined') { window.RideArtifacts = { math: math }; return }

  var O = { rpc: null, onChange: function () {} }
  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  function ic(n) {
    var s = el('span', 'icw')
    s.setAttribute('aria-hidden', 'true')
    s.innerHTML = '<svg class="ic' + (n === 'spinner' ? ' spin' : '') + '" viewBox="0 0 24 24"><use href="#i-' + String(n).replace(/[^a-z-]/g, '') + '"></use></svg>'
    return s
  }
  function iconOf(kind) { return kind === 'html' ? 'window' : kind === 'image' ? 'image' : 'file' }
  // 기본 작업 폴더는 짧은 경로로, 그 밖의 프로젝트는 프로젝트 이름부터 보인다
  function folderText(c) { var top = c.project || '~/__WORK_DIR__'; return c.folder ? top + '/' + c.folder : top }

  // ── 카드: 글마다 한 번 묻고 기억한다 (renderMsgs가 화면을 자주 다시 그린다) ──
  var cache = {}, order = []
  function remember(text, e) {
    if (!cache[text]) { order.push(text); while (order.length > 200) delete cache[order.shift()] }
    cache[text] = e
  }
  function load(text) {
    var e = cache[text]
    var now = Date.now()
    if (e && (e.pending || now - e.at < (e.err ? RETRY_MS : REFRESH_MS))) return
    if (!O.rpc) return
    var prev = e && e.cards
    remember(text, { at: now, pending: true, cards: prev || null })
    O.rpc('artifact.cards', [text]).then(function (cards) {
      remember(text, { at: Date.now(), cards: Array.isArray(cards) ? cards.filter(function (c) { return c && okUrl(c.url) }) : [] })
      if (cards && cards.length) O.onChange()
    }, function () { remember(text, { at: Date.now(), err: true, cards: prev || [] }) })
  }
  // 답 말풍선 아래에 카드를 붙인다. skip: 이미 사진으로 보이는 파일 이름들
  function attach(box, text, skip) {
    if (!looks(text)) return
    load(text)
    var e = cache[text]
    var list = e && e.cards ? e.cards.filter(function (c) { return !(c.kind === 'image' && skip && skip.indexOf(c.name) >= 0) }) : []
    if (!list.length) return
    var wrap = el('div', 'acards')
    wrap.setAttribute('role', 'list')
    wrap.setAttribute('aria-label', T('nText', { n: list.length }))
    list.forEach(function (c) { wrap.appendChild(card(c, list)) })
    box.appendChild(wrap)
  }
  function card(c, list) {
    var b = el('button', 'acard')
    b.type = 'button'
    b.setAttribute('role', 'listitem')
    b.setAttribute('aria-label', T('open', { v: LABEL[c.kind] || T('file'), name: c.name, folderText: folderText(c) }))
    var th = el('span', 'th')
    if (c.kind === 'image') {
      var im = document.createElement('img')
      im.alt = ''
      im.loading = 'lazy'
      im.decoding = 'async'
      im.src = c.url + '?w=' + THUMB_W
      im.onerror = function () { th.textContent = ''; th.appendChild(ic('image')) }
      th.appendChild(im)
    } else th.appendChild(ic(iconOf(c.kind)))
    b.appendChild(th)
    var t = el('span', 't')
    t.appendChild(el('span', 'n', c.name))
    // 폴더는 끝(가까운 폴더)이 보이게 오른쪽부터 자른다. 방향 문자 섞임을 막으려고 앞뒤에 LRM
    t.appendChild(el('span', 'f', '‎' + folderText(c) + '‎'))
    b.appendChild(t)
    b.appendChild(el('span', 'k', LABEL[c.kind] || ''))
    var go = ic('chevron-right'); go.className = 'icw go'
    b.appendChild(go)
    b.onclick = function () { open(c, list, b) }
    return b
  }

  // ── 뷰어 ──
  var root = el('div')
  root.id = 'av'
  root.hidden = true
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  var top = el('div', 'av-top')
  var bClose = el('button', 'icon-btn')
  bClose.type = 'button'
  bClose.setAttribute('aria-label', T('close'))
  bClose.appendChild(ic('x'))
  var tt = el('div', 'av-tt')
  var nameEl = el('span', 'av-name')
  var dirEl = el('span', 'av-dir')
  tt.appendChild(nameEl)
  tt.appendChild(dirEl)
  var aNew = el('a', 'av-btn')
  aNew.target = '_blank'
  aNew.rel = 'noopener noreferrer'
  aNew.setAttribute('aria-label', T('openInNewWindow'))
  aNew.appendChild(ic('external'))
  var bShare = el('button', 'av-btn')
  bShare.type = 'button'
  bShare.setAttribute('aria-label', T('shareOrDownload'))
  bShare.appendChild(ic('share'))
  bShare.appendChild(el('span', '', T('share')))
  top.appendChild(bClose)
  top.appendChild(tt)
  top.appendChild(aNew)
  top.appendChild(bShare)
  var tools = el('div', 'av-tools')
  var seg = el('div', 'seg')
  seg.setAttribute('role', 'group')
  seg.setAttribute('aria-label', T('viewSize'))
  function segBtn(icon, text, mode) {
    var b = el('button')
    b.type = 'button'
    b.appendChild(ic(icon))
    b.appendChild(el('span', '', text))
    b.onclick = function () { setMode(mode) }
    seg.appendChild(b)
    return b
  }
  var bPhone = segBtn('phone', T('phoneSize'), 'phone')
  var bPc = segBtn('monitor', T('desktopSize'), 'pc')
  var zoomBox = el('div', 'zoom')
  function zBtn(icon, label, dir) {
    var b = el('button', 'icon-btn')
    b.type = 'button'
    b.setAttribute('aria-label', label)
    b.appendChild(ic(icon))
    b.onclick = function () { V.zoom = nextZoom(V.zoom, dir); layout() }
    return b
  }
  var bOut = zBtn('minus', T('zoomOut'), -1)
  var zv = el('span', 'zv')
  zv.setAttribute('aria-live', 'polite')
  var bIn = zBtn('plus', T('zoomIn'), 1)
  zoomBox.appendChild(bOut)
  zoomBox.appendChild(zv)
  zoomBox.appendChild(bIn)
  tools.appendChild(seg)
  tools.appendChild(zoomBox)
  var stage = el('div', 'av-stage')
  var msg = el('div', 'av-msg')
  msg.setAttribute('role', 'status')
  msg.setAttribute('aria-live', 'polite')
  root.appendChild(top)
  root.appendChild(tools)
  root.appendChild(stage)
  root.appendChild(msg)
  function mount() { if (!root.parentNode) document.body.appendChild(root) }

  var V = { open: false, info: null, mode: 'phone', zoom: 1, frame: null, wrap: null, opener: null, pushed: false, eatPop: 0, file: null, seq: 0 }
  var msgTimer = 0
  function say(t, bad, ms) {
    msg.className = 'av-msg' + (bad ? ' bad' : '')
    msg.textContent = t || ''
    clearTimeout(msgTimer)
    if (t && ms !== 0) msgTimer = setTimeout(function () { msg.textContent = '' }, ms || 4000)
  }
  function center(icon, text) {
    var d = el('div', icon === 'spinner' ? 'av-load' : 'av-miss')
    d.appendChild(ic(icon))
    d.appendChild(el('span', '', text))
    return d
  }

  function setMode(m, keepZoom) {
    V.mode = m
    bPhone.setAttribute('aria-pressed', String(m === 'phone'))
    bPc.setAttribute('aria-pressed', String(m === 'pc'))
    zoomBox.hidden = m !== 'pc'
    if (m === 'pc' && !keepZoom) V.zoom = 1
    layout()
  }
  function layout() {
    var f = V.frame, w = V.wrap
    if (!f || !w || V.info.kind !== 'html') return
    stage.className = 'av-stage ' + V.mode
    if (V.mode === 'phone') {
      f.style.width = ''; f.style.height = ''; f.style.transform = ''
      w.style.width = ''; w.style.height = ''
      return
    }
    var L = pcLayout(stage.clientWidth || window.innerWidth, stage.clientHeight || window.innerHeight, V.zoom)
    f.style.width = L.fw + 'px'
    f.style.height = L.fh + 'px'
    f.style.transform = 'scale(' + L.s + ')'
    w.style.width = L.ww + 'px'
    w.style.height = L.wh + 'px'
    zv.textContent = L.pct + '%'
    bOut.disabled = V.zoom <= ZOOMS[0]
    bIn.disabled = V.zoom >= ZOOMS[ZOOMS.length - 1]
  }

  // keep: 주소만 새로 받은 다시 열기 (보기 크기·확대 유지)
  function show(info, keep) {
    V.info = info
    V.file = null
    nameEl.textContent = info.name
    dirEl.textContent = '‎' + folderText(info) + '‎'
    root.setAttribute('aria-label', T('view', { v: LABEL[info.kind] || T('file'), name: info.name }))
    aNew.href = info.url
    aNew.hidden = info.kind !== 'pdf' && info.kind !== 'html'
    tools.hidden = info.kind !== 'html'
    stage.textContent = ''
    V.frame = null; V.wrap = null
    stage.className = 'av-stage ' + (info.kind === 'html' ? V.mode : info.kind)
    if (info.kind === 'html') {
      var w = el('div', 'av-wrap')
      var f = document.createElement('iframe')
      // 신뢰하지 않는 페이지: 스크립트만 허용. 같은 출처 권한·폼·팝업·최상위 이동은 주지 않는다 (서버 CSP sandbox와 이중)
      f.setAttribute('sandbox', SANDBOX)
      f.setAttribute('referrerpolicy', 'no-referrer')
      f.setAttribute('title', info.name)
      f.src = info.url
      w.appendChild(f)
      stage.appendChild(w)
      V.frame = f; V.wrap = w
      setMode(V.mode, keep)
    } else if (info.kind === 'pdf') {
      // 브라우저 내장 PDF 뷰어 (같은 출처, 응답 CSP가 하위 자원을 모두 막는다). iOS에서 첫 쪽만 보이면 "새 창에서 열기"
      var p = document.createElement('iframe')
      p.setAttribute('title', info.name)
      p.src = info.url
      stage.appendChild(p)
      say(T('ifThePagesWontTurn'), false, 6000)
    } else if (info.kind === 'md') {
      var box = el('div', 'av-md')
      box.appendChild(center('spinner', T('loading')))
      stage.appendChild(box)
      var seq = ++V.seq
      fetch(info.url, { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
        if (r.status === 410) { revive(true); throw new Error(T('theLinkExpiredGettingA')) }
        if (!r.ok) throw new Error(T('couldntGetTheDocument', { status: r.status }))
        return r.text()
      }).then(function (t) {
        if (seq !== V.seq || !V.open) return
        box.textContent = ''
        if (window.RideMarkdown) window.RideMarkdown.render(box, t); else box.textContent = t
      }, function (e) {
        if (seq !== V.seq) return
        box.textContent = ''
        box.appendChild(center('alert', e.message || T('couldntGetTheDocument2')))
      })
    }
    prefetch()
  }

  // 받은 주소 기억: 만료까지 REUSE_MS 넘게 남았으면 같은 주소로 열어 브라우저 캐시를 쓴다 (주소가 바뀌면 그림을 모두 다시 받는다)
  var opened = {}
  function openInfo(id) {
    var o = opened[id]
    if (o && o.exp - Date.now() > REUSE_MS) return Promise.resolve(o)
    return O.rpc('artifact.open', [id]).then(function (info) {
      if (info && okUrl(info.url)) opened[id] = info
      return info
    })
  }
  function open(c, list, opener) {
    if (!O.rpc) return
    if (c.kind === 'image' && window.RideViewer) {
      // 사진은 사진 뷰어(핀치·스와이프). 같은 답의 사진들을 새 토큰으로 받아 좌우로 넘긴다
      var imgs = list.filter(function (x) { return x.kind === 'image' })
      Promise.all(imgs.map(function (x) { return openInfo(x.id).then(function (r) { return r }, function () { return null }) })).then(function (rs) {
        var ok = [], at = 0
        rs.forEach(function (r, k) { if (r && okUrl(r.url)) { if (imgs[k].id === c.id) at = ok.length; ok.push({ url: r.url, name: r.name }) } })
        if (!ok.length) return fail()
        window.RideViewer.open(ok, at, opener)
      })
      return
    }
    openInfo(c.id).then(function (info) {
      if (!info || !okUrl(info.url)) return fail()
      mount()
      V.opener = opener || null
      if (!V.open) {
        V.open = true
        root.hidden = false
        try { history.pushState({ artifact: 1 }, ''); V.pushed = true } catch (e) { V.pushed = false }
      }
      say('')
      show(info)
      bClose.focus({ preventScroll: true })
    }, fail)
  }
  // 열린 뷰어의 주소가 만료됐거나 곧 만료되면 새로 받아 다시 연다 (다시 연결·앱으로 돌아올 때). force: 지금 바로
  var reviving = false
  function revive(force) {
    var info = V.info
    if (!V.open || !info || !O.rpc || reviving) return
    if (!force && info.exp - Date.now() > 60 * 1000) return
    reviving = true
    delete opened[info.id]
    openInfo(info.id).then(function (n) {
      reviving = false
      if (!n || !okUrl(n.url) || V.info !== info) return
      show(n, true)
    }, function () { reviving = false })
  }
  function fail() { if (O.toast) O.toast(T('cantOpenThisFileIt'), true) }
  function hide() {
    V.open = false
    root.hidden = true
    stage.textContent = ''
    V.frame = null; V.wrap = null; V.info = null; V.file = null
    V.seq++
    say('')
    if (V.opener && V.opener.focus) { try { V.opener.focus({ preventScroll: true }) } catch (e) { /* 지워진 요소 */ } }
    V.opener = null
  }
  function close() {
    if (!V.open) return
    hide()
    if (V.pushed) { V.pushed = false; V.eatPop++; history.back() }
  }
  function onPop() {
    if (V.eatPop > 0) { V.eatPop--; return true }
    if (V.open) { V.pushed = false; hide(); return true }
    return false
  }

  // ── 공유: 공유 시트(파일) → 안 되면 내려받기 ──
  function canShareFiles() {
    try {
      return !!(navigator.share && navigator.canShare && window.File && window.isSecureContext && navigator.canShare({ files: [new File([new Uint8Array([0])], 'x.txt', { type: 'text/plain' })] }))
    } catch (e) { return false }
  }
  function prefetch() {
    var info = V.info
    if (!info || !canShareFiles() || info.size > MAX_SHARE) return
    fetch(info.dl, { credentials: 'same-origin' }).then(function (r) {
      if (!r.ok) throw new Error('')
      return r.blob()
    }).then(function (b) {
      if (V.info === info) V.file = new File([b], info.name, { type: b.type || 'application/octet-stream' })
    }, function () {})
  }
  function download() {
    var info = V.info
    if (!info) return
    var a = el('a')
    a.href = info.dl
    a.setAttribute('download', info.name)
    a.rel = 'noopener'
    root.appendChild(a)
    a.click()
    root.removeChild(a)
    say(T('downloading'), false, 4000)
  }
  function share() {
    if (!V.info) return
    if (!V.file || !canShareFiles()) return download()
    var data = { files: [V.file], title: V.info.name }
    try { if (!navigator.canShare(data)) return download() } catch (e) { return download() }
    navigator.share(data).then(function () { say('') }, function (e) {
      if (e && e.name === 'AbortError') return say('')
      if (e && e.name === 'NotAllowedError') return say(T('readyTapShareOnceMore'), false, 6000)
      download()
    })
  }

  bClose.onclick = close
  bShare.onclick = share
  root.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); close() } })
  window.addEventListener('resize', function () { if (V.open) layout() })

  window.RideArtifacts = {
    math: math,
    // opts: { rpc, toast, onChange(): 카드가 도착하면 메시지를 다시 그린다 }
    init: function (opts) { O.rpc = opts.rpc; O.toast = opts.toast; O.onChange = opts.onChange || function () {} },
    attach: attach,
    open: open,
    close: close,
    onPop: onPop,
    revive: function () { revive(false) },
    isOpen: function () { return V.open }
  }
})()
`, { WORK_DIR: WORK_DIR_PARTS.join('/') })
