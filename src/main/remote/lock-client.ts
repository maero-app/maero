// 폰 앱 잠금(/lock.js → window.RideLock): 잠겨 있으면 앱 전체를 Face ID(WebAuthn)로 연다. 막는 일은 맥 서버(lock.ts)가 하고, 여기는 확인 요청과 잠금 화면이다.
// 풀림 키는 스크립트가 못 읽는 쿠키에만 남는다 (풀 때 한 번 이 연결에 건네고 버린다). 앱을 쓰는 동안은 풀려 있고, 나간 뒤 간격(바로·5분·1시간)이 지나면 잠긴다. 잠긴 채 할 수 있는 것은 승인 카드 보기·거부뿐이다.
// 위험한 승인과 비밀값 저장은 풀려 있어도 매번 확인한다 (prove → 요청 하나에 묶인 1회용 증명).
// iOS 17.4 전에는 Face ID 요청에 사용자 탭이 필요하고 그 허락이 fetch를 거쳐 10초까지만 이어진다 (webkit.org/blog/11312, WebKit 버그 264444).
// 그래서 도전값은 WebSocket이 아니라 fetch로 받고 8초 안에 답이 없으면 그만둔다. 17.4부터는 탭 제한이 없어 미리 받아 두지 않는다.
// 실패 이유는 다음 시도까지 화면에 남기고, 단계와 오류 이름만 맥 로컬 로그(lock-report.ts)로 보낸다.
// String.raw 안이므로 백틱과 달러+중괄호를 쓰지 않는다. 글은 textContent로만 넣는다.
import { phoneText } from './phone-i18n'

export const LOCK_CSS = String.raw`
/* 승인·확인·비밀값 시트(24, 25, 30)보다는 아래, 채팅·설정·사진(17~22)보다는 위 */
#lockview{position:fixed;inset:0;z-index:22;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:var(--s2);padding:var(--top) var(--s6) calc(var(--sab) + var(--s6));background:var(--bg);color:var(--ink-2)}
#lockview[hidden]{display:none}
#lockview>.icw .ic{width:40px;height:40px;color:var(--ink-2)}
#lockview h2{font-size:var(--fs-title3);font-weight:700;color:var(--ink)}
#lockview p{font-size:var(--fs-sub);line-height:1.5;max-width:26em}
#lockview .bad,.lk-card .bad,.lk-offer .bad{color:var(--bad);font-weight:600}
#lockview .btn{margin-top:var(--s2);min-height:48px;min-width:220px;text-decoration:none}
#lockview .btn:disabled,.lk-card button:disabled{opacity:.5}
/* 앱을 나가는 순간 덮는다: 앱 전환 화면에 대화가 남지 않게 */
#lockview.cover{z-index:40}
#lockview.cover>*{visibility:hidden}
.lk-card{display:flex;flex-direction:column;gap:var(--s2);padding:4px 14px 12px;border:1px solid var(--line);border-radius:var(--r-l);background:var(--surface)}
.lk-card .sw1{display:flex;align-items:center;gap:12px;width:100%;min-height:var(--tap);padding:0;border:0;background:transparent;color:var(--ink);font:600 var(--fs-callout)/1.3 var(--sans);text-align:left}
.lk-card .sw1 .t{flex:1;min-width:0}
.lk-card .knob{flex:none;position:relative;width:46px;height:28px;border-radius:var(--pill);background:var(--line-strong)}
.lk-card .knob::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--surface);transition:transform .15s}
.lk-card .sw1[aria-checked=true] .knob{background:var(--acc)}
.lk-card .sw1[aria-checked=true] .knob::after{transform:translateX(18px)}
.lk-gap{display:flex;gap:4px;padding:3px;border:1px solid var(--line);border-radius:var(--r-m);background:var(--panel)}
.lk-gap[hidden]{display:none}
.lk-gap button{flex:1;min-height:var(--tap);border:0;border-radius:var(--r-s);background:transparent;color:var(--ink-2);font:600 var(--fs-sub)/1.2 var(--sans)}
.lk-gap button[aria-checked=true]{background:var(--surface);color:var(--ink);box-shadow:var(--shadow-1),inset 0 0 0 1px var(--line-2)}
.lk-offer{display:flex;flex-direction:column;gap:var(--s2);padding:14px;border:1px solid var(--line);border-radius:var(--r-l);background:var(--surface);color:var(--ink)}
.lk-offer[hidden]{display:none}
.lk-offer h3{display:flex;margin:0;align-items:center;gap:var(--s2);font-size:var(--fs-callout);font-weight:700}
.lk-offer p{font-size:var(--fs-sub);line-height:1.45;color:var(--ink-2)}
.lk-offer .lk-acts{display:flex;flex-wrap:wrap;gap:var(--s2)}
.lk-offer .lk-acts .btn{flex:1;min-height:var(--tap)}
.lk-offer .btn:disabled{opacity:.5}
.lk-card p{font-size:var(--fs-foot);line-height:1.45;color:var(--ink-2)}
#chatsPane .lk-offer{flex:none;margin:var(--s2) var(--s3) var(--s3)}
@media (prefers-reduced-motion:reduce){.lk-card .knob::after{transition:none}}
`

export const LOCK_JS = phoneText(String.raw`(function () {
  'use strict'
  var NAME = '__APP_NAME__'
  var GAPS = [[0, T('immediately')], [300000, T('after5Minutes'), T('n5MinAfterLeaving')], [3600000, T('after1Hour'), T('n1HourAfterLeaving')]]
  // onChange(locked): 잠기거나 풀렸을 때. alt(host): 등록한 주소의 전체 주소(없으면 '')와 여는 법. waiting(): 대기 중 승인 수, showPerms(): 승인 카드 다시 띄우기
  var deps = { rpc: null, toast: function () {}, onChange: function () {}, alt: function () { return '' }, go: function () {}, waiting: function () { return 0 }, showPerms: function () {} }
  // s: 맥이 알려 준 상태, note: 화면에 남길 마지막 실패 이유, awayAt: 앱을 나간 시각(0이면 앞에 있음)
  var s = { on: false, open: false, gap: 300000, can: false }
  var busy = false, note = '', was = false, awayAt = 0, root = null
  // known: 맥의 상태를 한 번이라도 받았는가. decided: 이 폰에서 잠금을 켤지 이미 정했는가 (나중에·켰음·껐음). uvpaa: 폰에 Face ID가 준비됐는가 (모르면 null)
  var ASKED = 'maero.lockAsked', known = false, decided = false, uvpaa = null
  try { decided = localStorage.getItem(ASKED) === '1' } catch (_) {}
  var views = []

  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  function ic(n) {
    var w = el('span', 'icw')
    w.setAttribute('aria-hidden', 'true')
    w.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><use href="#i-' + String(n).replace(/[^a-z-]/g, '') + '"></use></svg>'
    return w
  }
  function b64(buf) {
    var b = new Uint8Array(buf), t = ''
    for (var i = 0; i < b.length; i++) t += String.fromCharCode(b[i])
    return btoa(t).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  }
  function unb64(t) {
    var r = atob(t.replace(/-/g, '+').replace(/_/g, '/')), b = new Uint8Array(r.length)
    for (var i = 0; i < r.length; i++) b[i] = r.charCodeAt(i)
    return b
  }

  function decide() {
    if (decided) return
    decided = true
    try { localStorage.setItem(ASKED, '1') } catch (_) {}
  }
  function fail(name, message) { var e = new Error(message); e.name = name; return e }
  /** 주소 원문은 보내지 않고 종류만 */
  function addrKind() {
    var h = location.hostname
    if (/^[\d.]+$/.test(h) || h.indexOf(':') >= 0) return 'ip'
    return location.protocol === 'https:' ? 'https-name' : 'http'
  }
  /** 실패 하나를 맥 로컬 로그에 남긴다 */
  function report(step, name) {
    var alone = navigator.standalone === true || !!(window.matchMedia && matchMedia('(display-mode: standalone)').matches)
    post('report', { step: step, error: name, page: addrKind(), standalone: alone, pkc: !!window.PublicKeyCredential, uvpaa: uvpaa }).catch(function () {})
  }

  function locked() { return !!s.on && !s.open }
  function supported() { return !!(s.can && window.PublicKeyCredential && navigator.credentials) }
  /** 지금 주소에서 Face ID를 쓸 수 없는 이유. 없으면 '' */
  function why() {
    if (!known) return T('connectingToTheMac')
    if (s.broken) return T('theRegistrationSavedOnThe')
    if (s.on && s.host && s.host !== location.hostname) return T('faceIdWasntSetUp', { host: s.host })
    if (!supported()) return T('faceIdDoesntWorkAt')
    return ''
  }

  /** 화면을 다시 그리고, 잠김·풀림이 바뀌었으면 알린다 */
  function sync() {
    views = views.filter(function (v) { return v.fresh || document.contains(v.box) })
    views.forEach(function (v) { v.fresh = false; v.paint() })
    paintRoot()
    var now = locked()
    if (now !== was) { was = now; deps.onChange(now) }
  }
  function take(st) {
    s = st && typeof st === 'object' ? st : { on: false, open: false, gap: 300000, can: false }
    known = true
    if (s.on) decide()
    // 잠겼다 풀렸을 때만 지운다. 켜기에 실패한 이유는 다음 시도까지 남긴다
    if (was && !locked()) note = ''
    sync()
    return s
  }
  /** 상태를 받는다. 앱이 앞에 있으면 이 연결이 풀림을 쓴다고 알린다 (연결할 때, 돌아왔을 때, 맥에서 바뀌었을 때) */
  function refresh() {
    return deps.rpc(document.hidden || awayAt ? 'lock.state' : 'lock.use').then(function (st) { if (!busy) take(st) })
  }
  function lockNow() {
    if (!s.on || !s.open) return
    s.open = false
    deps.rpc('lock.lock').catch(function () {})
    sync()
  }
  /** 앱을 나갔다. 맥은 이때부터 간격을 센다. 연결이 이미 끊겼으면 맥이 끊긴 때부터 센다 */
  function away() {
    if (awayAt) return
    awayAt = Date.now()
    if (!s.on || !s.open) return
    if (s.gap === 0) return lockNow()
    paintRoot()
    deps.rpc('lock.leave').catch(function () {})
  }
  function back() {
    if (document.hidden) return
    var t = awayAt
    awayAt = 0
    if (t && s.on && s.open && Date.now() - t >= s.gap) lockNow()
    paintRoot()
    if (t && known) refresh().catch(function () {})
  }

  function post(path, body) {
    var ac = new AbortController(), t = setTimeout(function () { ac.abort() }, 8000)
    return fetch('/api/lock/' + path, { signal: ac.signal, method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(function (r) {
      return r.json().catch(function () { return {} }).then(function (j) {
        if (ac.signal.aborted) throw fail('TimeoutError', '')
        if (!r.ok) throw fail('Rejected', j.message || T('theMacCouldntVerifyIt'))
        return j
      })
    }).then(function (j) { clearTimeout(t); return j }, function (e) {
      clearTimeout(t)
      if (e && e.name === 'Rejected') throw e
      throw ac.signal.aborted ? fail('TimeoutError', T('theMacTookTooLong')) : fail('NetworkError', T('theConnectionDroppedBeforeVerifying'))
    })
  }
  function ask(op, c) {
    var pk = { challenge: unb64(c.challenge), timeout: 60000 }
    if (op === 'enable') {
      pk.rp = { id: c.rpId, name: NAME }
      pk.user = { id: unb64(c.user), name: T('phoneLock', { NAME: NAME }), displayName: T('phoneLock', { NAME: NAME }) }
      pk.pubKeyCredParams = [{ type: 'public-key', alg: -7 }]
      pk.authenticatorSelection = { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' }
      pk.attestation = 'none'
      return navigator.credentials.create({ publicKey: pk }).then(function (r) { return { id: b64(r.rawId), client: b64(r.response.clientDataJSON), attestation: b64(r.response.attestationObject) } })
    }
    pk.rpId = c.rpId
    pk.userVerification = 'required'
    pk.allowCredentials = [{ type: 'public-key', id: unb64(c.cred), transports: ['internal'] }]
    return navigator.credentials.get({ publicKey: pk }).then(function (r) { return { id: b64(r.rawId), client: b64(r.response.clientDataJSON), auth: b64(r.response.authenticatorData), sig: b64(r.response.signature) } })
  }
  /** 화면에 남길 실패 이유 */
  function reason(op, e) {
    var n = e && e.name
    if (n === 'Rejected' || n === 'TimeoutError' && e.message || n === 'NetworkError') return e.message
    if (n === 'SecurityError') return T('faceIdDoesntWorkAt2')
    if (uvpaa === false) return T('faceIdIsntReadyOn')
    if (n === 'NotAllowedError' || n === 'AbortError') return T('faceIdWasCanceledOr', { v: op === 'enable' ? T('ifNoPromptAppearedCheck') : T('tapAgain') })
    return T('couldntVerifyFaceIdTap', { v: n ? ' (' + n + ')' : '' })
  }
  /** op: enable|unlock|disable|approve(ref). 사용자 탭 안에서 부른다. 맥의 답을 돌려주고, 실패하면 이유를 담은 Error를 던진다 */
  function run(op, ref) {
    var no = why()
    if (no) return Promise.reject(new Error(no))
    if (busy) return Promise.reject(new Error(T('checkingFaceId')))
    var step = 'begin'
    busy = true
    note = ''
    sync()
    return post('begin', { op: op, ref: ref }).then(function (c) {
      step = op === 'enable' ? 'create' : 'get'
      return ask(op, c).then(function (r) { step = 'finish'; r.op = op; r.challenge = c.challenge; return post('finish', r) })
    }).then(function (r) {
      busy = false
      if (op === 'approve') { sync(); return r }
      // 켜기·풀기: 이 연결에도 풀림 키를 건넨 뒤에 목록을 읽게 한다. 확인하는 사이 앱을 나갔으면 간격대로 잠근다
      var gone = !!awayAt
      return (r.k ? deps.rpc('lock.use', [r.k]) : deps.rpc('lock.state')).then(take, function () { s.on = !!r.on; s.open = !!r.k; if (r.on) s.host = location.hostname; sync() }).then(function () {
        if (gone && s.on && s.open) { if (s.gap === 0) lockNow(); else deps.rpc('lock.leave').catch(function () {}) }
        return r
      })
    }).catch(function (e) {
      busy = false
      var text = reason(op, e)
      if (op !== 'approve') note = text
      report(step, String(e && e.name || ''))
      sync()
      // 맥에는 적용됐는데 답만 못 받았을 수 있다
      if (op !== 'approve') refresh().catch(function () {})
      throw new Error(text)
    })
  }
  function open() { return run('unlock').then(function () { return true }, function () { return false }) }

  function view(box, paint) {
    views.push({ box: box, paint: paint, fresh: true })
    paint()
    return box
  }
  /** 앱 전체 잠금 화면. 잠겼을 때와, 잠금을 켠 폰에서 앱을 나가 있는 동안(덮개) 보인다 */
  function paintRoot() {
    if (!root) return
    var lk = locked(), cover = !lk && !!s.on && !!awayAt
    root.hidden = !lk && !cover
    root.className = cover ? 'cover' : ''
    document.documentElement.classList.toggle('locked', lk)
    if (!lk) { root.textContent = ''; return }
    var no = why(), had = root.contains(document.activeElement)
    root.textContent = ''
    root.appendChild(ic('lock'))
    root.appendChild(el('h2', '', T('isLocked', { NAME: NAME })))
    if (no) root.appendChild(el('p', '', no))
    if (note && !no) { var p = el('p', 'bad', note); p.setAttribute('role', 'status'); root.appendChild(p) }
    var first = null
    if (!no) {
      first = el('button', 'btn primary', busy ? T('checking') : T('unlockWithFaceId'))
      first.type = 'button'
      first.disabled = busy
      first.onclick = open
      root.appendChild(first)
    } else if (s.host && s.host !== location.hostname && deps.alt(s.host)) {
      first = el('button', 'btn primary', T('openAtTheRegisteredAddress'))
      first.type = 'button'
      first.onclick = function () { deps.go(deps.alt(s.host)) }
      root.appendChild(first)
    }
    var n = deps.waiting()
    if (n) {
      var b = el('button', 'btn', T('viewApproval', { n: n }))
      b.type = 'button'
      b.onclick = deps.showPerms
      root.appendChild(b)
    }
    if (no || note) root.appendChild(el('p', '', T('ifYouCantUnlockIt')))
    if (had && first && !first.disabled) first.focus()
  }

    /** 설정의 앱 잠금: 켜고 끄기와 간격 */
  function card() {
    var box = el('div', 'lk-card'), b = el('button', 'sw1'), gap = el('div', 'lk-gap'), p = el('p'), bad = el('p', 'bad')
    b.type = 'button'
    b.setAttribute('role', 'switch')
    b.appendChild(ic('lock')); b.appendChild(el('span', 't', T('lockTheAppWithFace'))); b.appendChild(el('span', 'knob'))
    gap.setAttribute('role', 'radiogroup')
    gap.setAttribute('aria-label', T('lockAfterLeavingTheApp'))
    var gs = GAPS.map(function (g) {
      var x = el('button', '', g[1])
      x.type = 'button'
      x.setAttribute('role', 'radio')
      x.onclick = function () {
        if (s.gap === g[0]) return
        deps.rpc('lock.gap', [g[0]]).then(take, function (e) { deps.toast(T('couldntChangeIt', { message: e.message }), true) })
      }
      gap.appendChild(x)
      return x
    })
    bad.setAttribute('role', 'alert')
    box.appendChild(b); box.appendChild(p); box.appendChild(gap); box.appendChild(bad)
    b.onclick = function () {
      var on = !s.on
      run(on ? 'enable' : 'disable').then(function () { deps.toast(on ? T('theAppWillNowAsk') : T('appLockIsOff')) }, function () {})
    }
    return view(box, function () {
      var no = why()
      b.setAttribute('aria-checked', s.on ? 'true' : 'false')
      b.disabled = busy || !!no
      gap.hidden = !s.on
      gs.forEach(function (x, i) { x.setAttribute('aria-checked', GAPS[i][0] === s.gap ? 'true' : 'false') })
      p.textContent = no || (s.on ? T('chooseWhenToLockAfter') : T('locksTheWholeAppIncluding'))
      bad.textContent = no ? '' : note
      bad.hidden = !bad.textContent
    })
  }
  /** 아직 정하지 않은 폰에 한 번 묻는 안내. 목록 위에 끼워 두고 사용은 막지 않는다. 물을 일이 없으면 숨는다 */
  function offer() {
    var box = el('section', 'lk-offer'), h = el('h3'), bad = el('p', 'bad'), acts = el('div', 'lk-acts')
    var yes = el('button', 'btn primary'), later = el('button', 'btn', T('later'))
    box.setAttribute('aria-label', T('appLockTip'))
    h.appendChild(ic('lock')); h.appendChild(el('span', '', T('lockTheAppWithFace2')))
    bad.setAttribute('role', 'alert')
    yes.type = later.type = 'button'
    yes.onclick = function () { run('enable').then(function () { deps.toast(T('theAppWillNowAsk')) }, function () {}) }
    later.onclick = function () { decide(); note = ''; sync(); deps.toast(T('youCanTurnThisOn')) }
    acts.appendChild(yes); acts.appendChild(later)
    box.appendChild(h); box.appendChild(el('p', '', T('locks5MinutesAfterYou'))); box.appendChild(bad); box.appendChild(acts)
    return view(box, function () {
      box.hidden = !known || decided || !!s.on || !!why()
      bad.textContent = note
      bad.hidden = !note
      yes.textContent = busy ? T('checking') : note ? T('tryAgain') : T('turnOnFaceId')
      yes.disabled = later.disabled = busy
    })
  }
  /**
   * 요청 하나를 보낸다. 위험한 승인이면(need) 먼저 Face ID로 확인해 증명을 붙이고, 아니어도 맥이 증명을 달라고 하면(code 'proof') 확인한 뒤 한 번 더 보낸다.
   * send(proof)는 Promise를 돌려준다. 잠금을 켜지 않았으면 그대로 보낸다
   */
  function prove(ref, need, send) {
    function ask1() { return run('approve', ref).then(function (r) { return send(r.proof) }) }
    if (!s.on) return send()
    if (need) return ask1()
    return send().catch(function (e) { if (e && e.code === 'proof') return ask1(); throw e })
  }

  window.RideLock = {
    init: function (d) {
      Object.keys(d).forEach(function (k) { deps[k] = d[k] })
      root = document.getElementById('lockview')
      try { PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(function (v) { uvpaa = !!v }, function () {}) } catch (_) {}
      document.addEventListener('visibilitychange', function () { if (document.hidden) away(); else back() })
      window.addEventListener('pagehide', away)
      window.addEventListener('pageshow', back)
    },
    refresh: refresh,
    locked: locked,
    /** 이 폰에서 앱 잠금을 켰는가 */
    on: function () { return !!s.on },
    /** 설정 줄에 보일 한마디 */
    status: function () { return !s.on ? T('off') : s.gap === 0 ? T('onLeaving') : (GAPS.filter(function (x) { return x[0] === s.gap })[0] || GAPS[1])[2] },
    unlock: function () { return locked() ? open() : Promise.resolve(true) },
    /** 대기 중 승인 수가 바뀌었을 때 잠금 화면을 다시 그린다 */
    paint: paintRoot,
    card: card,
    offer: offer,
    prove: prove
  }
})()
`)
