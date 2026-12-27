// 폰 채팅의 사진 전체 화면 뷰어(/viewer.js). 메시지 안의 사진(보낸 첨부·에이전트가 만든 이미지)을 누르면 열린다.
// 제스처: 두 손가락 확대·축소, 확대 상태에서 한 손가락 이동, 두 번 탭 확대/원래 크기, 원래 크기에서 아래로 쓸어 닫기, 좌우로 넘기기.
// 페이지 전체 확대(viewport)는 건드리지 않는다. 뷰어 안에서만 touch-action:none과 iOS gesture* 이벤트 막기로 브라우저 확대를 끈다.
// 사진첩 저장: 웹앱은 사진 권한을 직접 못 받으므로 Web Share API(navigator.share({files}))로 공유 시트를 연다 → "이미지 저장".
// 이미지는 화면에 쓴 것과 같은 인증된 같은 출처 URL(/api/attach/…, /api/image/…)을 fetch해 원본 그대로 File로 만든다 (썸네일이 아니다).
// iOS는 공유를 사용자 탭 직후에만 허락하므로 사진을 띄울 때 미리 받아 두고, 저장 탭에서는 바로 share를 부른다.
// 공유가 안 되는 곳(LAN http 등)은 내려받기 링크로 대신하고 "길게 눌러 사진에 저장"을 안내한다.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 인라인 style 속성은 CSP가 막으므로 모양은 VIEWER_CSS 클래스, 움직임은 CSSOM(el.style.transform)으로만 준다.
import { phoneText } from './phone-i18n'

export const VIEWER_CSS = String.raw`
.zoomable{cursor:zoom-in;-webkit-touch-callout:default}
#pv{position:fixed;inset:0;z-index:18;display:flex;flex-direction:column;background:var(--photo-bg);color:var(--on-photo);-webkit-user-select:none;user-select:none;overscroll-behavior:contain;touch-action:none}
#pv.over{z-index:22}
#pv[hidden]{display:none!important}
#pv .pv-bg{position:absolute;inset:0;background:var(--photo-bg);opacity:1}
#pv .pv-stage{position:absolute;inset:0;overflow:hidden;touch-action:none}
#pv .pv-track{display:flex;height:100%;will-change:transform}
#pv .pv-slide{flex:none;width:100vw;height:100%;display:grid;place-items:center;overflow:hidden;position:relative}
#pv .pv-slide img{display:block;width:100%;height:100%;object-fit:contain;transform-origin:50% 50%;will-change:transform;-webkit-touch-callout:default;-webkit-user-drag:none}
#pv .pv-slide .pv-miss{display:flex;flex-direction:column;align-items:center;gap:8px;font-size:var(--fs-sub);color:var(--on-photo-mute);padding:0 24px;text-align:center}
#pv .pv-slide .pv-load{position:absolute;color:var(--on-photo-mute)}
#pv .anim{transition:transform .24s cubic-bezier(.2,.8,.2,1),opacity .24s}
#pv .pv-bar{position:absolute;left:0;right:0;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px calc(var(--sar) + 10px) 8px calc(var(--sal) + 10px);transition:opacity .2s}
#pv .pv-top{top:0;padding-top:calc(var(--sat) + 8px);background:linear-gradient(var(--photo-shade),transparent)}
#pv .pv-bottom{bottom:0;padding-bottom:calc(var(--sab) + 10px);background:linear-gradient(transparent,var(--photo-shade));flex-direction:column;align-items:stretch}
#pv.bare .pv-bar{opacity:0;pointer-events:none}
#pv .pv-btn{min-width:var(--tap);min-height:var(--tap);display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 12px;border:0;border-radius:var(--pill);background:var(--photo-btn);color:var(--on-photo);font:600 var(--fs-sub)/1 var(--sans)}
#pv .pv-btn:active{background:var(--photo-btn-on)}
#pv .pv-btn[disabled]{opacity:.4}
#pv .pv-btn.round{width:var(--tap);padding:0}
#pv .pv-acts{display:flex;gap:8px}
#pv .pv-acts .pv-btn{flex:1;min-width:0;min-height:48px}
#pv .pv-btn[hidden]{display:none}
#pv .pv-nav{display:flex;align-items:center;justify-content:space-between;gap:8px}
#pv .pv-nav[hidden]{display:none}
#pv .pv-count{font:600 var(--fs-sub)/1 var(--sans);color:var(--on-photo);font-variant-numeric:tabular-nums}
#pv .pv-name{flex:1;min-width:0;font-size:var(--fs-foot);color:var(--on-photo-mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center}
#pv .pv-msg{min-height:20px;font-size:var(--fs-foot);line-height:1.45;color:var(--on-photo);text-align:center;padding:4px 8px}
#pv .pv-msg:empty{display:none}
#pv .pv-msg.bad{color:var(--bad)}
#pv .pv-msg a{color:var(--on-photo);font-weight:700}
@media (prefers-reduced-motion:reduce){#pv .anim{transition:none}}
`

export const VIEWER_JS = phoneText(String.raw`(function () {
  'use strict'
  var MIN = 1
  var DOUBLE_MS = 300
  var TAP_MOVE = 10

  // ── 순수 계산 (tests/unit/phone-viewer.test.ts가 vm으로 직접 부른다) ──
  // 화면 W×H에 사진 nw×nh를 object-fit:contain으로 맞춘 크기
  function fitSize(W, H, nw, nh) {
    if (!(nw > 0 && nh > 0)) return { w: W, h: H }
    var r = Math.min(W / nw, H / nh)
    return { w: nw * r, h: nh * r }
  }
  // 원본 1픽셀을 화면 2픽셀까지 볼 수 있게 하되 4배~10배 사이로
  function maxScale(W, H, nw, nh) {
    var f = fitSize(W, H, nw, nh)
    var k = nw > 0 ? (nw / f.w) * 2 : 4
    return Math.max(4, Math.min(10, k))
  }
  // 화면 좌표 (px,py)를 고정한 채 배율 s0 → s1. 이동량 x,y는 화면 가운데 기준
  function zoomAt(s0, x0, y0, s1, px, py, W, H) {
    var cx = px - W / 2, cy = py - H / 2
    var ux = (cx - x0) / s0, uy = (cy - y0) / s0
    return { s: s1, x: cx - ux * s1, y: cy - uy * s1 }
  }
  // 사진이 화면 밖으로 빠져 빈 곳이 보이지 않게 이동량을 묶는다. 화면보다 작은 축은 가운데
  function clampPan(s, x, y, W, H, fw, fh) {
    var mx = Math.max(0, (fw * s - W) / 2), my = Math.max(0, (fh * s - H) / 2)
    return { x: Math.max(-mx, Math.min(mx, x)), y: Math.max(-my, Math.min(my, y)) }
  }
  // 손을 뗐을 때: 다음/이전 장(1/-1), 제자리(0)
  function swipeDir(dx, ms, W, i, n) {
    var v = Math.abs(dx) / Math.max(ms, 1)
    var go = Math.abs(dx) > W * 0.22 || (v > 0.45 && Math.abs(dx) > 30)
    if (!go) return 0
    var d = dx < 0 ? 1 : -1
    return i + d < 0 || i + d >= n ? 0 : d
  }
  // 아래로 쓸어 닫기 판정
  function shouldDismiss(dy, ms, H) {
    var v = dy / Math.max(ms, 1)
    return dy > Math.min(140, H * 0.18) || (v > 0.6 && dy > 40)
  }
  // 저장 파일 이름: 형식에 맞는 확장자를 붙이고 경로·특수문자를 뺀다
  var EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif' }
  function fileName(name, type) {
    var n = String(name || '').split(/[\\/]/).pop().replace(/[^\w.\-가-힣 ]+/g, '_').replace(/^\.+/, '').slice(0, 80) || 'image'
    var ext = EXT[String(type || '').toLowerCase()]
    if (ext && !new RegExp('\\.(' + ext + (ext === 'jpg' ? '|jpeg' : '') + ')$', 'i').test(n)) n = n.replace(/\.(png|jpe?g|gif|webp|heic|heif)$/i, '') + '.' + ext
    return n
  }
  // 내려받기 대체 경로: 에이전트 이미지·첨부·결과물(/av/) 모두 ?dl=1이면 서버가 attachment로 준다. 같은 출처의 알려진 경로만
  function dlUrl(url) {
    var u = String(url || '')
    if (u.indexOf('/api/image/') !== 0 && u.indexOf('/api/attach/') !== 0 && u.indexOf('/av/') !== 0) return ''
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + 'dl=1'
  }
  var math = { fitSize: fitSize, maxScale: maxScale, zoomAt: zoomAt, clampPan: clampPan, swipeDir: swipeDir, shouldDismiss: shouldDismiss, fileName: fileName, dlUrl: dlUrl }
  if (typeof document === 'undefined') { window.RideViewer = { math: math }; return }

  // ── 화면 ──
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
  function btn(cls, icon, label, text) {
    var b = el('button', 'pv-btn ' + cls)
    b.type = 'button'
    b.setAttribute('aria-label', label)
    b.appendChild(ic(icon))
    if (text) b.appendChild(el('span', '', text))
    return b
  }

  var root = el('div')
  root.id = 'pv'
  root.hidden = true
  root.setAttribute('role', 'dialog')
  root.setAttribute('aria-modal', 'true')
  root.setAttribute('aria-label', T('viewPhoto'))
  var bg = el('div', 'pv-bg')
  var stage = el('div', 'pv-stage')
  var track = el('div', 'pv-track')
  stage.appendChild(track)
  var top = el('div', 'pv-bar pv-top')
  var bClose = btn('round', 'x', T('close'))
  var bSave = btn('', 'download', T('saveToIphonePhotos'), T('saveToIphone'))
  var bCopy = btn('', 'copy', T('copyPhoto'), T('copy'))
  top.appendChild(bClose)
  var nameEl = el('span', 'pv-name')
  top.appendChild(nameEl)
  top.appendChild(bCopy)
  var acts = el('div', 'pv-acts')
  acts.appendChild(bSave)
  var bottom = el('div', 'pv-bar pv-bottom')
  var msg = el('div', 'pv-msg')
  msg.setAttribute('role', 'status')
  msg.setAttribute('aria-live', 'polite')
  var nav = el('div', 'pv-nav')
  var bPrev = btn('round', 'chevron-left', T('previousPhoto'))
  var bNext = btn('round', 'chevron-right', T('nextPhoto'))
  var count = el('span', 'pv-count')
  nav.appendChild(bPrev)
  nav.appendChild(count)
  nav.appendChild(bNext)
  bottom.appendChild(msg)
  bottom.appendChild(nav)
  bottom.appendChild(acts)
  root.appendChild(bg)
  root.appendChild(stage)
  root.appendChild(top)
  root.appendChild(bottom)
  function mount() { if (!root.parentNode) document.body.appendChild(root) }

  var V = { open: false, list: [], i: 0, slides: [], s: 1, x: 0, y: 0, W: 0, H: 0, opener: null, pushed: false, eatPop: 0 }
  var files = {}, fileOrder = [], pending = {}
  var msgTimer = 0

  function say(t, bad, ms) {
    msg.textContent = ''
    msg.className = 'pv-msg' + (bad ? ' bad' : '')
    if (t) msg.textContent = t
    clearTimeout(msgTimer)
    if (t && ms !== 0) msgTimer = setTimeout(function () { msg.textContent = '' }, ms || 4000)
  }
  function measure() { V.W = stage.clientWidth || window.innerWidth; V.H = stage.clientHeight || window.innerHeight }
  function curImg() { var s = V.slides[V.i]; return s && s.img }
  function natural() {
    var im = curImg()
    return { w: (im && im.naturalWidth) || 0, h: (im && im.naturalHeight) || 0 }
  }
  function fitted() { var n = natural(); return fitSize(V.W, V.H, n.w, n.h) }
  function maxS() { var n = natural(); return maxScale(V.W, V.H, n.w, n.h) }
  function anim(e, on) { e.classList.toggle('anim', !!on) }
  function applyImg(animate) {
    var im = curImg()
    if (!im) return
    anim(im, animate)
    im.style.transform = 'translate(' + V.x + 'px,' + V.y + 'px) scale(' + V.s + ')'
  }
  function applyTrack(dx, animate) {
    anim(track, animate)
    track.style.transform = 'translate3d(' + (-V.i * V.W + (dx || 0)) + 'px,0,0)'
  }
  function setBg(o) { bg.style.opacity = String(o) }
  function resetZoom(animate) { V.s = 1; V.x = 0; V.y = 0; applyImg(animate) }
  function settle() {
    // 손을 뗀 뒤: 배율과 이동량을 허용 범위로 되돌린다
    var f = fitted()
    var s = Math.max(MIN, Math.min(maxS(), V.s))
    if (s !== V.s) { var z = zoomAt(V.s, V.x, V.y, s, V.W / 2, V.H / 2, V.W, V.H); V.s = z.s; V.x = z.x; V.y = z.y }
    var c = clampPan(V.s, V.x, V.y, V.W, V.H, f.w, f.h)
    V.x = c.x; V.y = c.y
    if (V.s < 1.01) { V.s = 1; V.x = 0; V.y = 0 }
    applyImg(true)
  }
  function loadSlide(k) {
    var sl = V.slides[k]
    if (!sl || sl.img.getAttribute('src')) return
    sl.img.src = V.list[k].url
  }
  function updateChrome() {
    var n = V.list.length
    var it = V.list[V.i] || {}
    nameEl.textContent = it.name || ''
    nav.hidden = n < 2
    count.textContent = (V.i + 1) + ' / ' + n
    bPrev.disabled = V.i <= 0
    bNext.disabled = V.i >= n - 1
  }
  function show(k, animate) {
    if (V.slides[V.i] && k !== V.i) { var old = V.slides[V.i].img; anim(old, false); old.style.transform = '' }
    V.i = Math.max(0, Math.min(V.list.length - 1, k))
    V.s = 1; V.x = 0; V.y = 0
    loadSlide(V.i); loadSlide(V.i + 1); loadSlide(V.i - 1)
    applyTrack(0, animate)
    applyImg(false)
    updateChrome()
    say('')
    prefetch(V.list[V.i])
  }
  function build() {
    track.textContent = ''
    V.slides = V.list.map(function (it, k) {
      var sl = el('div', 'pv-slide')
      var im = document.createElement('img')
      im.alt = it.name || T('photo', { v: k + 1 })
      im.decoding = 'async'
      im.draggable = false
      var ld = ic('spinner')
      ld.className = 'icw pv-load'
      im.onload = function () { if (ld.parentNode) ld.parentNode.removeChild(ld) }
      im.onerror = function () {
        sl.textContent = ''
        var m = el('div', 'pv-miss')
        m.appendChild(ic('image'))
        m.appendChild(el('span', '', T('couldntLoadThePhoto')))
        sl.appendChild(m)
      }
      sl.appendChild(im)
      sl.appendChild(ld)
      track.appendChild(sl)
      return { el: sl, img: im }
    })
  }

  // ── 열기·닫기·뒤로 가기 ──
  // list: [{ url, name }] (같은 출처의 인증된 URL만), at: 처음 보여 줄 번호, opener: 닫은 뒤 포커스를 돌려줄 요소, over: 이미지 모아 보기 시트 위에 띄운다
  function open(list, at, opener, over) {
    var ok = (list || []).filter(function (x) { return x && typeof x.url === 'string' && x.url.charAt(0) === '/' && x.url.charAt(1) !== '/' })
    if (!ok.length) return
    mount()
    V.list = ok.map(function (x) { return { url: x.url, name: String(x.name || '') } })
    V.opener = opener || null
    V.open = true
    root.hidden = false
    root.classList.remove('bare')
    root.classList.toggle('over', !!over)
    setBg(1)
    measure()
    build()
    show(Math.max(0, Math.min(ok.length - 1, at | 0)), false)
    try { history.pushState({ viewer: 1 }, ''); V.pushed = true } catch (e) { V.pushed = false }
    bClose.focus({ preventScroll: true })
  }
  function hide() {
    V.open = false
    root.hidden = true
    track.textContent = ''
    V.slides = []
    say('')
    if (V.opener && V.opener.focus) { try { V.opener.focus({ preventScroll: true }) } catch (e) { /* 지워진 요소 */ } }
    V.opener = null
  }
  // 닫기 버튼·쓸어내리기·Esc: 열 때 넣은 기록 한 칸을 되돌린다 (그 popstate는 onPop이 먹는다)
  function close() {
    if (!V.open) return
    hide()
    if (V.pushed) { V.pushed = false; V.eatPop++; history.back() }
  }
  // 앱의 popstate 처리 앞에서 부른다. 뷰어가 처리했으면 true (채팅에서 빠져나가지 않는다)
  function onPop() {
    if (V.eatPop > 0) { V.eatPop--; return true }
    if (V.open) { V.pushed = false; hide(); return true }
    return false
  }

  // ── 저장: 공유 시트(사진첩) → 안 되면 내려받기 ──
  function canShareFiles() {
    try {
      return !!(navigator.share && navigator.canShare && window.File && window.isSecureContext && navigator.canShare({ files: [new File([new Uint8Array([0])], 'x.png', { type: 'image/png' })] }))
    } catch (e) { return false }
  }
  function remember(url, f) {
    files[url] = f
    fileOrder.push(url)
    while (fileOrder.length > 4) delete files[fileOrder.shift()]
  }
  function fetchFile(it) {
    if (files[it.url]) return Promise.resolve(files[it.url])
    if (pending[it.url]) return pending[it.url]
    var p = fetch(it.url, { credentials: 'same-origin', cache: 'force-cache' }).then(function (r) {
      if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? T('youveBeenSignedOutConnect') : T('couldntGetThePhoto', { status: r.status }))
      return r.blob()
    }).then(function (b) {
      var type = b.type && b.type.indexOf('image/') === 0 ? b.type : 'image/png'
      var f = new File([b], fileName(it.name, type), { type: type })
      remember(it.url, f)
      return f
    })
    pending[it.url] = p
    p.then(function () { delete pending[it.url] }, function () { delete pending[it.url] })
    return p
  }
  function prefetch(it) { if (it && canShareFiles()) fetchFile(it).catch(function () {}) }
  function fallback(it, why) {
    var u = dlUrl(it.url)
    if (u) {
      var a = el('a')
      a.href = u
      a.setAttribute('download', fileName(it.name, ''))
      a.rel = 'noopener'
      root.appendChild(a)
      a.click()
      root.removeChild(a)
    }
    say(T('touchAndHoldThePhoto', { v: why ? why + ' ' : '' }), false, 7000)
  }
  function share(f, it) {
    var data = { files: [f] }
    try { if (!navigator.canShare(data)) return fallback(it, T('thisPhotoFormatCantBe')) } catch (e) { return fallback(it) }
    return navigator.share(data).then(function () { say('') }, function (e) {
      if (e && e.name === 'AbortError') return say('')
      if (e && e.name === 'NotAllowedError') return say(T('readyTapSaveToIphone'), false, 6000)
      fallback(it)
    })
  }
  function save() {
    var it = V.list[V.i]
    if (!it) return
    if (!canShareFiles()) return fallback(it)
    if (files[it.url]) return share(files[it.url], it)
    say(T('downloadingThePhoto'), false, 0)
    bSave.disabled = true
    fetchFile(it).then(function (f) {
      bSave.disabled = false
      say('')
      // fetch를 기다리는 사이 탭 허락이 끝났으면 NotAllowedError → "한 번 더" 안내 (파일은 이미 받아 뒀다)
      return share(f, it)
    }, function (e) {
      bSave.disabled = false
      say(e.message || T('couldntGetThePhoto2'), true)
    })
  }

  // ── 복사: 클립보드에 PNG로 (iOS는 탭 직후 write를 불러야 해서 값으로 Promise를 넘긴다). 안 되면 길게 눌러 복사 안내 ──
  function canCopyImage() {
    return !!(window.isSecureContext && navigator.clipboard && navigator.clipboard.write && window.ClipboardItem)
  }
  function pngBlob(it) {
    return fetchFile(it).then(function (f) {
      if (f.type === 'image/png') return f
      return new Promise(function (res, rej) {
        var u = URL.createObjectURL(f), im = new Image()
        im.onload = function () {
          var c = document.createElement('canvas')
          c.width = im.naturalWidth; c.height = im.naturalHeight
          c.getContext('2d').drawImage(im, 0, 0)
          URL.revokeObjectURL(u)
          c.toBlob(function (b) { if (b) res(b); else rej(new Error(T('conversionFailed'))) }, 'image/png')
        }
        im.onerror = function () { URL.revokeObjectURL(u); rej(new Error(T('couldntReadThePhoto'))) }
        im.src = u
      })
    })
  }
  var COPY_HINT = T('touchAndHoldThePhoto2')
  function copyImg() {
    var it = V.list[V.i]
    if (!it) return
    if (!canCopyImage()) return say(T('thisBrowserCantCopyPhotos', { COPYHINT: COPY_HINT }), false, 7000)
    try {
      navigator.clipboard.write([new window.ClipboardItem({ 'image/png': pngBlob(it) })]).then(function () { say(T('photoCopied'), false, 3000) }, function () { say(T('couldntCopy2', { COPYHINT: COPY_HINT }), true, 7000) })
    } catch (e) { say(T('couldntCopy2', { COPYHINT: COPY_HINT }), true, 7000) }
  }

  // ── 제스처 ──
  var G = null // { mode, t0, x0, y0, s0, px0, py0, d0, mx0, my0, lx, ly, lt }
  var lastTap = { t: 0, x: 0, y: 0 }
  var tapTimer = 0
  function pt(t) { return { x: t.clientX, y: t.clientY } }
  function dist(a, b) { return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) }
  function mid(a, b) { return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 } }
  function startPinch(ts) {
    var m = mid(ts[0], ts[1])
    G = { mode: 'pinch', t0: Date.now(), d0: Math.max(dist(ts[0], ts[1]), 1), s0: V.s, x0: V.x, y0: V.y, mx0: m.x, my0: m.y, moved: true }
    anim(curImg() || track, false)
  }
  function startOne(t) {
    var p = pt(t)
    G = { mode: '', t0: Date.now(), px0: p.x, py0: p.y, x0: V.x, y0: V.y, moved: false }
    var im = curImg(); if (im) anim(im, false)
    anim(track, false)
  }
  stage.addEventListener('touchstart', function (e) {
    if (!V.open) return
    if (e.touches.length >= 2) { e.preventDefault(); clearTimeout(tapTimer); startPinch(e.touches); return }
    startOne(e.touches[0])
  }, { passive: false })
  stage.addEventListener('touchmove', function (e) {
    if (!V.open || !G) return
    e.preventDefault()
    if (G.mode === 'pinch') {
      if (e.touches.length < 2) return
      var m = mid(e.touches[0], e.touches[1])
      var s = G.s0 * dist(e.touches[0], e.touches[1]) / G.d0
      var hi = maxS()
      if (s < MIN) s = MIN - (MIN - s) * 0.4
      if (s > hi) s = hi + (s - hi) * 0.25
      var z = zoomAt(G.s0, G.x0, G.y0, s, G.mx0, G.my0, V.W, V.H)
      V.s = z.s; V.x = z.x + (m.x - G.mx0); V.y = z.y + (m.y - G.my0)
      applyImg(false)
      return
    }
    var p = pt(e.touches[0])
    var dx = p.x - G.px0, dy = p.y - G.py0
    if (!G.moved && Math.abs(dx) < TAP_MOVE && Math.abs(dy) < TAP_MOVE) return
    G.moved = true
    if (!G.mode) G.mode = V.s > 1.01 ? 'pan' : Math.abs(dx) > Math.abs(dy) ? (V.list.length > 1 ? 'swipe' : 'none') : dy > 0 ? 'dismiss' : 'none'
    if (G.mode === 'pan') {
      var f = fitted()
      var c = clampPan(V.s, G.x0 + dx, G.y0 + dy, V.W, V.H, f.w, f.h)
      // 끝에 닿으면 손가락보다 덜 따라간다
      V.x = c.x + (G.x0 + dx - c.x) * 0.3
      V.y = c.y + (G.y0 + dy - c.y) * 0.3
      applyImg(false)
    } else if (G.mode === 'swipe') {
      var edge = (V.i === 0 && dx > 0) || (V.i === V.list.length - 1 && dx < 0)
      G.dx = edge ? dx * 0.3 : dx
      applyTrack(G.dx, false)
    } else if (G.mode === 'dismiss') {
      V.y = Math.max(0, dy); V.x = dx * 0.4
      V.s = Math.max(0.75, 1 - V.y / (V.H * 2))
      applyImg(false)
      setBg(Math.max(0.2, 1 - V.y / (V.H * 0.6)))
      root.classList.add('bare')
    }
  }, { passive: false })
  function endTouch(e) {
    if (!V.open || !G) return
    var g = G
    if (g.mode === 'pinch') {
      if (e.touches.length === 1) { settle(); startOne(e.touches[0]); G.moved = true; return }
      if (e.touches.length === 0) { G = null; settle() }
      return
    }
    if (e.touches.length) return
    G = null
    var ms = Date.now() - g.t0
    var p = e.changedTouches && e.changedTouches[0] ? pt(e.changedTouches[0]) : { x: g.px0, y: g.py0 }
    if (!g.moved) return tap(p)
    if (g.mode === 'pan') return settle()
    if (g.mode === 'swipe') {
      var d = swipeDir(p.x - g.px0, ms, V.W, V.i, V.list.length)
      return d ? show(V.i + d, true) : applyTrack(0, true)
    }
    if (g.mode === 'dismiss') {
      if (shouldDismiss(p.y - g.py0, ms, V.H)) return close()
      setBg(1); root.classList.remove('bare'); resetZoom(true)
    }
  }
  stage.addEventListener('touchend', endTouch)
  stage.addEventListener('touchcancel', function (e) { endTouch(e); if (V.open && !e.touches.length) { G = null; setBg(1); settle(); applyTrack(0, true) } })
  // iOS Safari: 핀치가 페이지 확대로 새지 않게 뷰어 안에서만 막는다
  ;['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) { root.addEventListener(n, function (e) { e.preventDefault() }, { passive: false }) })
  function toggleZoom(p) {
    if (V.s > 1.01) return resetZoom(true)
    var f = fitted()
    var z = zoomAt(1, 0, 0, Math.min(2.5, maxS()), p.x, p.y, V.W, V.H)
    var c = clampPan(z.s, z.x, z.y, V.W, V.H, f.w, f.h)
    V.s = z.s; V.x = c.x; V.y = c.y
    applyImg(true)
  }
  function tap(p) {
    var now = Date.now()
    if (now - lastTap.t < DOUBLE_MS && Math.abs(p.x - lastTap.x) < 30 && Math.abs(p.y - lastTap.y) < 30) {
      clearTimeout(tapTimer)
      lastTap.t = 0
      return toggleZoom(p)
    }
    lastTap = { t: now, x: p.x, y: p.y }
    clearTimeout(tapTimer)
    tapTimer = setTimeout(function () { if (V.open) root.classList.toggle('bare') }, DOUBLE_MS)
  }
  // 마우스·트랙패드 (데스크톱에서 열어 볼 때)
  stage.addEventListener('dblclick', function (e) { if (!('ontouchstart' in window)) toggleZoom({ x: e.clientX, y: e.clientY }) })
  stage.addEventListener('wheel', function (e) {
    if (!V.open) return
    e.preventDefault()
    var s = Math.max(MIN, Math.min(maxS(), V.s * Math.exp(-e.deltaY * 0.004)))
    var z = zoomAt(V.s, V.x, V.y, s, e.clientX, e.clientY, V.W, V.H)
    var f = fitted(), c = clampPan(z.s, z.x, z.y, V.W, V.H, f.w, f.h)
    V.s = z.s; V.x = c.x; V.y = c.y
    if (V.s < 1.01) { V.s = 1; V.x = 0; V.y = 0 }
    applyImg(false)
  }, { passive: false })

  bClose.onclick = close
  bSave.onclick = save
  bCopy.onclick = copyImg
  bPrev.onclick = function () { if (V.i > 0) show(V.i - 1, true) }
  bNext.onclick = function () { if (V.i < V.list.length - 1) show(V.i + 1, true) }
  root.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { e.preventDefault(); close() }
    else if (e.key === 'ArrowLeft') bPrev.onclick()
    else if (e.key === 'ArrowRight') bNext.onclick()
  })
  window.addEventListener('resize', function () { if (!V.open) return; measure(); resetZoom(false); applyTrack(0, false) })

  window.RideViewer = {
    math: math,
    open: open,
    close: close,
    onPop: onPop,
    isOpen: function () { return V.open },
    // 사진 하나를 눌렀을 때 열리게 한다 (같은 메시지의 사진 목록과 그 안의 번호)
    bind: function (img, list, at) {
      img.classList.add('zoomable')
      img.tabIndex = 0
      img.setAttribute('role', 'button')
      img.setAttribute('aria-label', T('viewLarger', { v: img.alt || T('photos') }))
      img.addEventListener('click', function (e) { e.preventDefault(); open(list, at, img) })
      img.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(list, at, img) } })
    }
  }
})()
`)
