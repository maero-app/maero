// 폰 승인 알림 클라이언트: 서비스 워커(/sw.js), 알림 설정 카드와 승인 시트 상세(/push.js), 스타일.
// CSP(script-src 'self')를 지키려고 인라인 코드 없이 파일로 내보낸다. 사용자 텍스트는 textContent로만 넣는다.
import { ICON_VERSION } from './push-icons'
import { phoneText } from './phone-i18n'

/** 서비스 워커: 푸시에는 본문이 없다. 깨어나면 같은 출처의 /api/push/pending에서 건수·종류만 읽어 고정 문구로 띄운다 */
export const SW_JS = phoneText(String.raw`'use strict'
// 알림 아이콘: 주소 뒤 버전으로 예전 아이콘 캐시를 깬다
var NOTE_ICON = '/icon-192.png?v=${ICON_VERSION}'
self.addEventListener('install', function () { self.skipWaiting() })
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()) })

// 앱 종료 알림 문구. 종류 코드는 암호화 본문으로 온다 (앱이 꺼져 있어도)
function lifeText(k) { return k === 'quit' ? T('theMacAppQuitNormally') : '' }

// 작업자·채팅 세션 상태 알림 문구: 제목 + 상태 + 결과 첫 줄. 하나면 그 대화로, 여러 개면 목록으로 간다
var SESS_WORD = { start: T('started3'), done: T('done'), error: T('error'), ask: T('asksYou') }
function sessNote(s) {
  var ns = s && Array.isArray(s.notes) ? s.notes : []
  if (!ns.length) return null
  var one = function (n) { return '[' + (SESS_WORD[n.state] || '') + '] ' + String(n.title || '').slice(0, 40) + (n.summary ? ' · ' + String(n.summary).slice(0, 80) : '') }
  if (ns.length === 1) { var n0 = ns[0]; return { title: String(n0.title || T('chatWord')).slice(0, 40) + ' · ' + (SESS_WORD[n0.state] || ''), body: n0.summary ? String(n0.summary).slice(0, 80) : n0.state === 'start' ? T('inProgressTapToOpen') : T('tapToOpenTheChat'), chat: String(n0.chatId), thread: n0.thread ? String(n0.thread) : null } }
  var err = ns.filter(function (n) { return n.state === 'error' }).length
  var done = ns.filter(function (n) { return n.state === 'done' }).length
  var ask = ns.filter(function (n) { return n.state === 'ask' }).length
  var head = T('chatsChanged', { n: ns.length, v: ask ? T('asksText', { ask: ask }) : err ? T('errText', { err: err }) : done ? T('done4', { done: done }) : '' })
  return { title: head, body: ns.slice(-3).map(one).join('\n'), chat: null }
}

// 알림 문구를 맥에서 읽는 데 쓰는 시간. 폰의 망이나 VPN이 막 깨는 중이면 맥에 닿지 못하고 오래 매달린다.
// 끝까지 기다리면 iOS가 서비스 워커를 먼저 멈춰 알림이 아예 뜨지 않고, 그런 일이 되풀이되면 구독까지 취소된다
var READ_MS = 4000
function readPending() {
  var ac = typeof AbortController === 'function' ? new AbortController() : null
  var get = fetch('/api/push/pending', { credentials: 'same-origin', cache: 'no-store', signal: ac ? ac.signal : undefined }).then(function (r) { return r.ok ? r.json() : null }).catch(function () { return null })
  var late = new Promise(function (res) { setTimeout(function () { res(null); if (ac) ac.abort() }, READ_MS) })
  return Promise.race([get, late])
}
self.addEventListener('push', function (e) {
  e.waitUntil((async function () {
    var d = null
    try { d = e.data ? e.data.json() : null } catch (_) { d = null }
    var p = await readPending()
    // 세션 상태 알림: 암호화 본문의 종류 코드가 sess일 때만. 문구는 인증된 pending에서 읽는다 (못 읽으면 고정 문구)
    if (d && d.k === 'sess') {
      var sn = sessNote(p && p.session) || { title: '__APP_NAME__', body: T('aChatChangedTapTo'), chat: null, late: 1 }
      var now = Date.now()
      await self.registration.showNotification(sn.title, { body: sn.body, tag: 'maero-sess', renotify: true, icon: NOTE_ICON, badge: NOTE_ICON, data: { chat: sn.chat, thread: sn.thread || null, late: sn.late || 0, sess: 1, shown: now } })
      await keep('/__shown', { id: sn.chat || '', thread: sn.thread || null, late: sn.late || 0, at: now })
      return
    }
    // 비밀값 입력 요청 : 문구는 인증된 pending의 "변수명 · 설명"만. 탭하면 앱이 입력 시트를 연다
    if ((d && d.k === 'secret') || (!d && p && p.secret)) {
      var sb = p && p.secret ? T('secretRequested', { secret: String(p.secret).slice(0, 140) }) : T('aSecretIsRequestedTap')
      await self.registration.showNotification('__APP_NAME__', { body: sb, tag: 'maero-secret', renotify: true, requireInteraction: true, icon: NOTE_ICON, badge: NOTE_ICON, data: { secret: 1 } })
      return
    }
    // 종료 알림: 암호화 본문의 종류 코드 우선 (앱이 꺼져 pending을 못 읽어도 맞는 문구)
    var lk = d && typeof d.k === 'string' ? d.k : null
    var lt = lk ? lifeText(lk) : ''
    if (lt) {
      await self.registration.showNotification('__APP_NAME__', { body: lt, tag: 'maero-life', renotify: true, icon: NOTE_ICON, badge: NOTE_ICON, data: { life: lk } })
      return
    }
    // iOS는 푸시마다 알림을 보여야 한다 (조용한 푸시를 반복하면 구독이 취소된다). 못 읽으면(맥에 닿지 않음) 그 사실을 알린다
    var body = T('theresANewNotificationBut')
    // 승인을 부른 대화 (id만). 맥에 닿지 못했으면 앱이 열린 뒤 다시 묻는다
    var from = p && !p.attention && !p.test && p.from ? p.from : null
    var data = { perm: 1, chat: from ? String(from.chatId) : null, thread: from && from.thread ? String(from.thread) : null, late: p ? 0 : 1, shown: Date.now() }
    if (p) {
      if (p.attention) body = T('touchIdOrAPassword')
      else if (p.approval) body = T('tapToApproveOrDeny', { v: String(p.approval).slice(0, 140) + (p.count > 1 ? T('andMore4', { v: p.count - 1 }) : '') })
      else if (p.test) body = T('thisIsATestNotifications')
      else if (p.count > 0) body = T('approvalTapToOpen', { count: p.count })
      // 작업자 알림은 승인이 아니다: 안 읽은 대화가 있는 목록으로
      else if (p.worker) { body = T('aWorkerFailedOrFinished'); data = { sess: 1, chat: null, shown: Date.now() } }
      else if (p.life && lifeText(p.life.k)) {
        await self.registration.showNotification('__APP_NAME__', { body: lifeText(p.life.k), tag: 'maero-life', renotify: true, icon: NOTE_ICON, badge: NOTE_ICON, data: { life: p.life.k } })
        return
      }
      // 키 없이 등록된 예전 구독은 종류 코드를 못 받는다: 방금 묶어 보낸 세션 알림이 있으면 그것으로 본다
      else if (p.session && Date.now() - p.session.at < 60000 && sessNote(p.session)) {
        var sx = sessNote(p.session)
        await self.registration.showNotification(sx.title, { body: sx.body, tag: 'maero-sess', renotify: true, icon: NOTE_ICON, badge: NOTE_ICON, data: { chat: sx.chat, thread: sx.thread || null, sess: 1, shown: Date.now() } })
        return
      }
      else body = T('thisApprovalRequestWasAlready')
    }
    await self.registration.showNotification('__APP_NAME__', {
      body: body, tag: 'maero-approval', renotify: true, requireInteraction: true,
      icon: NOTE_ICON, badge: NOTE_ICON, data: data
    })
  })())
})

// 세션 알림은 그 대화 화면으로 (여러 개를 묶은 알림은 목록으로), 승인 알림은 그 승인을 부른 대화로.
// iOS는 이미 떠 있던 앱에 신호(postMessage)나 주소가 닿지 않을 때가 있어, 열 곳을 캐시(/__open)에도 적어 둔다. 앱이 보이게 되면 잠깐 동안 되풀이해 읽고 지운다.
// 앱이 뒤에 있으면 iOS가 notificationclick을 아예 부르지 않는다는 신고도 있다(WebKit 282935, 268797): 띄운 알림을 /__shown에 적어 두고 앱이 사라졌는지 본다.
// late: 알림을 띄울 때 맥에 닿지 못해 어느 대화인지 모른다. 앱이 열린 뒤 다시 물어 찾는다
async function keep(key, o) {
  try { var c = await self.caches.open('maero-open'); if (o) await c.put(key, new Response(JSON.stringify(o))); else await c.delete(key) } catch (_) {}
}
self.addEventListener('notificationclick', function (e) {
  e.notification.close()
  var data = e.notification.data || {}
  var life = data.life
  var chat = (data.sess || data.perm) && typeof data.chat === 'string' && /^[\w-]{1,80}$/.test(data.chat) ? data.chat : null
  var thread = chat && typeof data.thread === 'string' && /^[0-9a-f-]{36}$/i.test(data.thread) ? data.thread : null
  var late = (data.sess || data.perm) && data.late ? 1 : 0
  var msg = { t: data.sess ? 'open-chat' : 'open-perm', id: chat, thread: thread, late: late, at: Date.now(), shown: data.shown || 0 }
  e.waitUntil((async function () {
    var kept = Promise.all([life ? null : keep('/__open', msg), data.sess ? keep('/__shown', null) : null])
    var list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    if (list.length) {
      // 신호를 먼저 보낸다: 뒤에 있던 앱에서는 focus()가 거절되거나 끝나지 않을 수 있다
      if (!life) list[0].postMessage(msg)
      await Promise.all([kept, Promise.resolve().then(function () { return list[0].focus() }).catch(function () {})])
      return
    }
    var of = chat ? encodeURIComponent(chat) + (thread ? '&thread=' + thread : '') : ''
    await self.clients.openWindow(data.sess ? (chat ? '/?chat=' + of : late ? '/?from=sess&late=1' : '/?from=sess') : life ? '/?from=life' : '/?from=push' + (chat ? '&of=' + of : late ? '&late=1' : ''))
    await kept
  })())
})
`)

export const PUSH_CSS = String.raw`
/* 알림 카드. 안쪽 이름은 push-로 시작한다: 전역 목록 줄(.row, .prow, .pline)과 겹치면 그 테두리와 여백이 새어 든다 */
.pushcard{margin-top:14px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.pushcard>h3{font-size:var(--fs-callout);font-weight:600;letter-spacing:-.01em;margin:0}
.pushcard .pst{display:flex;gap:var(--s2);align-items:center;font-size:var(--fs-callout);line-height:var(--lh-head);font-weight:600}
.pushcard .pst.ok{color:var(--ok)}.pushcard .pst.bad{color:var(--bad)}.pushcard .pst.warn{color:var(--warn)}
.pushcard p{font-size:var(--fs-foot);color:var(--ink-2);line-height:1.45}
.pushcard p:empty{display:none}
.push-body{display:flex;flex-direction:column;gap:var(--s3)}
.push-body:empty{display:none}
.push-body>.btn,.push-body .howto{width:100%}
.push-off.btn{border-color:transparent;background:transparent;color:var(--ink-2)}
/* 알림 종류: 한 겹 상자 안에 줄, 줄 사이는 선, 켜고 끄기는 오른쪽 (앱 잠금 시트의 스위치와 같은 모양) */
.push-kinds{display:flex;flex-direction:column;gap:var(--s2);margin-top:var(--s1)}
.push-kinds h3{margin:0;font-size:var(--fs-foot);font-weight:600;color:var(--ink-3)}
.push-list{border:1px solid var(--line);border-radius:var(--r-l);overflow:hidden}
.push-opt{display:flex;align-items:center;gap:var(--s3);min-height:48px;padding:var(--s1) 14px;font-size:var(--fs-callout);font-weight:500;line-height:1.3;color:var(--ink)}
.push-opt + .push-opt{border-top:1px solid var(--line)}
.push-opt .push-name{flex:1;min-width:0}
.push-opt .push-tag{flex:none;display:inline-flex;align-items:center;gap:var(--s1);font-size:var(--fs-foot);color:var(--ink-3)}
.push-opt .push-tag .ic{width:14px;height:14px}
.push-opt input{-webkit-appearance:none;appearance:none;flex:none;position:relative;width:46px;height:28px;margin:0;border-radius:var(--pill);background:var(--line-strong);cursor:pointer}
.push-opt input::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--surface);transition:transform .15s}
.push-opt input:checked,.push-opt input:indeterminate{background:var(--acc)}
.push-opt input:checked::after{transform:translateX(18px)}
.push-opt input:indeterminate::after{transform:translateX(9px)}
.push-opt input:focus-visible{border-radius:var(--pill)}
@media (prefers-reduced-motion:reduce){.push-opt input::after{transition:none}}
/* 알림 벨 버튼(헤더), 안내 배너, 설정 시트 */
.bell{position:relative;flex:none;min-width:var(--tap);min-height:var(--tap);border:0;background:transparent;border-radius:var(--pill);display:inline-flex;align-items:center;justify-content:center;gap:6px;padding:0 10px;color:var(--ink);font-size:var(--fs-foot);font-weight:700}
.bell:active{background:var(--acc-soft)}
.bell.off{color:var(--bad)}
.bell.on{color:var(--ok)}
.bell .dot{position:absolute;top:8px;left:26px;width:10px;height:10px;border-radius:50%;background:var(--bad);border:2px solid var(--bg)}
.bell .tick{position:absolute;top:7px;left:24px;width:14px;height:14px;border-radius:50%;background:var(--ok);color:var(--surface);display:grid;place-items:center}
.bell .tick .ic{width:10px;height:10px;stroke-width:3}
.pushbanner{display:flex;align-items:center;gap:10px;margin:4px 0 8px;padding:6px 6px 6px 14px;background:var(--acc-soft);border:1px solid var(--acc);border-radius:var(--r-m);font-size:var(--fs-sub);font-weight:600}
.pushbanner .ic{color:var(--acc-text)}
.pushbanner .t{flex:1;min-width:0;line-height:1.4}
.pushbanner .go{min-height:var(--tap);padding:0 12px;border:0;background:transparent;color:var(--acc-text);font-weight:800;font-size:var(--fs-sub);border-radius:var(--r-m)}
#pushsheet{position:fixed;inset:0;z-index:19;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
/* 시트 안에서는 카드 상자를 벗긴다: 시트가 이미 상자다 */
.sheet .pushcard{margin:0;border:0;border-radius:0;padding:0;background:transparent}
.sheet .pushcard>h3{display:none}
.sheet.pushs .shd{display:flex;align-items:center;justify-content:space-between;gap:8px}
.pushcard .howto-w{display:flex;flex-direction:column;align-items:flex-start;gap:var(--s2);width:100%}
.pushcard ol[hidden]{display:none}
.pushcard ol{margin:0;padding-left:22px;font-size:var(--fs-sub);line-height:1.7;font-weight:600}
/* 승인 내용: 표·경고·남은 시간 (시트와 승인 탭 공용). 면과 선은 회색만 쓰고 색은 경고 한 상자에만 */
.apbox{display:flex;flex-direction:column;gap:var(--s3)}
.sysrows{display:grid;grid-template-columns:auto 1fr;gap:var(--s2) var(--s4);font-size:var(--fs-sub);margin:0;background:var(--code);border:1px solid var(--line-2);border-radius:var(--r-m);padding:var(--s3)}
.sysrows dt{color:var(--ink-3);font-weight:500;max-width:30vw}
.sysrows dd{margin:0;font-weight:500;min-width:0;overflow-wrap:anywhere}
.sysrows dd.dim{color:var(--ink-3)}
.sysrows ol{margin:0;padding-left:var(--s5)}
.warnbox.soft{background:var(--warn-soft);color:var(--warn)}
.warnbox .ws{flex:1;min-width:0;display:flex;flex-direction:column;gap:var(--s1)}
.systimer{font-size:var(--fs-foot);font-weight:500;color:var(--ink-3);text-align:center;font-variant-numeric:tabular-nums}
.systimer.low{color:var(--bad);font-weight:600}
/* 1회 승인(결제·전송·삭제·게시): 무엇을, 얼마에. 제목과 금액이 먼저 */
.aptitle{font-size:var(--fs-title3);font-weight:600;line-height:var(--lh-head);overflow-wrap:anywhere}
.apamt{margin-top:var(--s1);font-size:var(--fs-title1);font-weight:700;line-height:var(--lh-tight);letter-spacing:-.02em;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.apdetail{margin:0;font-size:var(--fs-sub);color:var(--ink-2);overflow-wrap:anywhere}
.btn.hold{position:relative;overflow:hidden;user-select:none;-webkit-user-select:none;touch-action:none}
.btn.hold::after{content:'';position:absolute;left:0;top:0;bottom:0;width:calc(var(--hold,0) * 100%);background:var(--hold-fill);pointer-events:none}
`

export const PUSH_JS = phoneText(String.raw`(function () {
  'use strict'
  var TAG = 'maero-approval'
  var standalone = !!(navigator.standalone || (window.matchMedia && matchMedia('(display-mode: standalone)').matches))
  // 아이폰 앱 안에는 웹 푸시가 없고 앱이 애플 푸시로 받는다. 상태: on | off | denied | mac(이 맥에 애플 푸시 키가 없음). true를 넘기면 허용을 묻는다.
  // 옛 앱에는 push가 없다: 그러면 RidePush도 없고, 화면은 알림에 관한 것을 하나도 보이지 않는다. mac일 때도 mobile-ui가 보이지 않게 한다
  var inApp = !!window.MaeroApp
  var appPush = inApp && typeof MaeroApp.push === 'function' ? function (ask) { return Promise.resolve(MaeroApp.push(ask === true)).catch(function () { return 'mac' }) } : null
  var supported = !inApp && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
  var regP = null

  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function ic(name) {
    var ns = 'http://www.w3.org/2000/svg'
    var s = document.createElementNS(ns, 'svg'); s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    var u = document.createElementNS(ns, 'use'); u.setAttribute('href', '#i-' + name); s.appendChild(u); return s
  }
  function api(method, path, body) {
    return fetch(path, { method: method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
      .then(function (r) { return r.json().catch(function () { return {} }).then(function (j) { if (!r.ok) throw new Error(j.error || T('requestFailed')); return j }) })
  }
  function keyBytes(b64) {
    var pad = '='.repeat((4 - (b64.length % 4)) % 4)
    var raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'))
    var out = new Uint8Array(raw.length)
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
    return out
  }
  function register() {
    if (!supported) return Promise.reject(new Error('unsupported'))
    if (!regP) regP = navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function () { return navigator.serviceWorker.ready })
    return regP
  }
  function current() { return register().then(function (reg) { return reg.pushManager.getSubscription() }) }

  // 앱에는 id만, 또는 기록 id나 "다시 물어볼 것" 표시가 있으면 묶어서 넘긴다. via: 신호로 왔는지 캐시로 왔는지
  var lastTap = 0
  function openTap(j, via) {
    // 같은 누름이 신호와 캐시로 두 번 온다
    if (j.at && j.at === lastTap) return
    lastTap = j.at || 0
    clearTimeout(missTimer)
    var id = typeof j.id === 'string' && /^[\w-]{1,80}$/.test(j.id) ? j.id : null
    var th = id && typeof j.thread === 'string' && /^[0-9a-f-]{36}$/i.test(j.thread) ? j.thread : ''
    var n = th || (!id && j.late) ? { id: id || '', thread: th, late: !id && !!j.late } : id
    var ev = new CustomEvent(j.t === 'open-perm' ? 'maero:open-perm' : 'maero:open-chat', { detail: n })
    ev.via = via; ev.at = j.at || 0; ev.shown = j.shown || 0
    document.dispatchEvent(ev)
  }
  function dropOpen() { if (window.caches) caches.open('maero-open').then(function (c) { return c.delete('/__open') }).catch(function () {}) }
  var missTimer = 0
  // 알림을 눌렀을 때: 서비스 워커의 신호를 앱에 알린다
  if (supported) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && (e.data.t === 'open-perm' || e.data.t === 'open-chat')) { dropOpen(); openTap(e.data, 'signal') }
    })
    // 신호를 놓쳤을 때(앱이 얼어 있었음 등)의 대비: 서비스 워커가 1분 안에 적어 둔 곳이 있으면 연다
    var takeOpen = function () {
      if (document.hidden || !window.caches) return
      caches.open('maero-open').then(function (c) {
        return c.match('/__open').then(function (r) { return r && r.json().then(function (j) { return c.delete('/__open').then(function (mine) { if (mine && j && Date.now() - j.at < 60000) openTap(j, 'cache') }) }) })
      }).catch(function () {})
    }
    // iOS는 앱을 먼저 앞으로 가져오고 서비스 워커를 늦게 깨울 수 있다: 돌아온 뒤 12초 동안 몇 번 더 읽는다
    var LOOK = [300, 800, 1500, 3000, 5000, 8000, 12000], looks = [], MISS_MS = 2000
    var stopLook = function () { looks.forEach(clearTimeout); looks = []; clearTimeout(missTimer) }
    var came = function () {
      if (document.hidden) return stopLook()
      stopLook()
      takeOpen()
      looks = LOOK.map(function (ms) { return setTimeout(takeOpen, ms) })
      var at = Date.now()
      missTimer = setTimeout(function () { missed(at) }, MISS_MS)
    }
    // 신호 없이 돌아왔다: 나가 있는 동안 뜬 세션 알림이 알림 센터에서 사라졌으면 누른 것이거나 치운 것이다. 둘을 가릴 수 없으므로
    // 옮기지 않고 앱에 알리기만 한다 (앱은 "열기" 단추를 띄운다). 아직 남아 있으면 앱 아이콘으로 연 것이다
    var seenShown = 0
    var missed = function (at) {
      if (document.hidden || !window.caches) return
      caches.open('maero-open').then(function (c) {
        return c.match('/__shown').then(function (r) { return r && r.json() }).then(function (j) {
          if (!j || !(j.at < at) || Date.now() - j.at > 1800000) return
          return navigator.serviceWorker.ready.then(function (reg) { return reg.getNotifications({ tag: 'maero-sess' }) }).then(function (l) {
            var there = l.length > 0
            if (there && seenShown === j.at) return
            seenShown = j.at
            return (there ? Promise.resolve() : c.delete('/__shown')).then(function () {
              document.dispatchEvent(new CustomEvent('maero:missed', { detail: { id: String(j.id || ''), thread: String(j.thread || ''), late: !!j.late, there: there, at: at } }))
            })
          })
        })
      }).catch(function () {})
    }
    window.addEventListener('load', came)
    window.addEventListener('pageshow', came)
    window.addEventListener('focus', takeOpen)
    document.addEventListener('visibilitychange', came)
    renew()
  }
  // 알림을 켠 폰인지와 마지막 구독 주소. iOS는 구독을 말없이 취소하기도 한다: 허용은 그대로인데 구독만 없으면 앱을 열 때 다시 등록한다
  var ON_KEY = 'maero-push-sub'
  function lastSub() { try { return localStorage.getItem(ON_KEY) || '' } catch (_) { return '' } }
  function keepSub(v) { try { if (v) localStorage.setItem(ON_KEY, v); else localStorage.removeItem(ON_KEY) } catch (_) {} }
  function tell(sub) {
    var j = sub.toJSON(), old = lastSub()
    return api('POST', '/api/push/subscribe', { endpoint: j.endpoint, keys: j.keys, old: old && old !== j.endpoint ? old : undefined }).then(function (r) { if (!(r && r.gone)) keepSub(j.endpoint); return r })
  }
  function makeSub(reg) {
    return api('GET', '/api/push/key').then(function (k) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) }) })
  }
  // 있는 구독은 열 때마다 알려 맥의 목록과 맞춘다. 푸시 서비스가 끝난 구독이라고 했으면 버리고 새로 만든다
  function renew(tapped) {
    if (Notification.permission !== 'granted') return Promise.resolve()
    return register().then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        if (sub) return tell(sub).then(function (r) { if (r && r.gone) return sub.unsubscribe().then(function () { return makeSub(reg) }).then(tell) })
        if (lastSub()) return makeSub(reg).then(tell).then(changed)
      })
    }).catch(function () {
      // 사용자가 누른 순간에만 등록되는 기기가 있다: 다음에 화면을 누를 때 한 번 더 해 본다
      if (!tapped && lastSub()) document.addEventListener('click', function () { renew(true) }, { once: true })
    })
  }

  var listeners = []
  function changed() { listeners.forEach(function (f) { try { f() } catch (_) {} }) }
  /** on | off | denied | home(홈 화면 추가 필요) | unsupported */
  function state() {
    if (appPush) return appPush()
    if (!supported) return Promise.resolve(standalone ? 'unsupported' : 'home')
    if (Notification.permission === 'denied') return Promise.resolve('denied')
    return current().then(function (sub) { return Notification.permission === 'granted' && sub ? 'on' : 'off' }, function () { return 'off' })
  }

  if (!inApp || appPush) window.RidePush = {
    state: state,
    onChange: function (f) { listeners.push(f) },
    /** 헤더용 벨 버튼. 꺼져 있으면 빨간 점과 "알림 받기", 켜져 있으면 체크 */
    bell: function () {
      var b = el('button', 'bell'); b.type = 'button'
      function paint() {
        state().then(function (s) {
          var on = s === 'on'
          b.className = 'bell ' + (on ? 'on' : 'off')
          b.textContent = ''
          b.appendChild(ic('bell'))
          if (on) { var t = el('span', 'tick'); t.appendChild(ic('check')); b.appendChild(t) }
          else { b.appendChild(el('span', 'dot')); b.appendChild(el('span', '', T('turnOnNotifications'))) }
          b.setAttribute('aria-label', on ? T('notificationsOnOpenSettings') : T('turnOnNotificationsCurrentlyOff'))
        })
      }
      listeners.push(paint); paint()
      b.onclick = function () { document.dispatchEvent(new Event('maero:push-open')) }
      return b
    },
    /** 바텀시트 본문: 제목 + 닫기 + 기존 카드 */
    sheet: function (onClose) {
      var sh = el('div', 'sheet pushs')
      sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', T('notificationSettings'))
      sh.appendChild(el('div', 'grab'))
      var hd = el('div', 'shd'); hd.appendChild(el('h2', '', T('notifications')))
      var x = el('button', 'icon-btn'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = onClose
      hd.appendChild(x); sh.appendChild(hd)
      sh.appendChild(RidePush.card())
      return sh
    },
    clear: function () {
      if (!supported) return
      navigator.serviceWorker.ready.then(function (reg) { return reg.getNotifications({ tag: TAG }) }).then(function (l) { l.forEach(function (n) { n.close() }) }).catch(function () {})
    },
    card: function () {
      var card = el('section', 'pushcard')
      var prefs = {} // 마지막으로 읽은 설정. 다시 그릴 때 스위치가 꺼졌다 켜지는 것처럼 보이지 않게 한다
      // 알림 종류별 켜고 끄기 (승인 요청 알림은 보안 경로라 항상 켜짐)
      function prefsBox() {
        var wrap = el('div', 'push-kinds'); wrap.setAttribute('role', 'group'); wrap.setAttribute('aria-label', T('notificationTypes'))
        wrap.appendChild(el('h3', '', T('notificationTypes')))
        var box = el('div', 'push-list'); wrap.appendChild(box)
        // 승인 요청은 끌 수 없다: 스위치 대신 자물쇠와 "항상 켜짐" 표시 (아래 목록의 null 자리)
        function always() {
          var a = el('div', 'push-opt'); a.appendChild(el('span', 'push-name', T('approvalRequest')))
          var tag = el('span', 'push-tag'); tag.appendChild(ic('lock')); tag.appendChild(el('span', '', T('alwaysOn'))); a.appendChild(tag); box.appendChild(a)
        }
        // 순서와 이름은 맥의 설정 › 알림과 같다
        // 한 줄이 설정 여러 개를 묶기도 한다. 읽기만 해서는 아무것도 바꾸지 않고, 누를 때만 묶인 것을 함께 바꾼다.
        // 일부만 켜져 있으면(예전에 따로 끈 것이 있으면) 줄 표시로 알린다
        var items = [[['sessionDone'], T('ui.notifyDone')], [['workerDone'], T('ui.notifyWorkerDone')], null, [['worker'], T('ui.notifyFailure')], [['sessionStart'], T('chatsAndWorkStarted')], [['quit'], T('macAppQuit')]]
        var rows = []
        function paintPref(r) {
          var on = r.keys.filter(function (k) { return prefs[k] === true }).length
          r.i.checked = on === r.keys.length
          r.i.indeterminate = on > 0 && on < r.keys.length
          r.some.hidden = !r.i.indeterminate
        }
        items.forEach(function (it) {
          if (!it) return always()
          var l = el('label', 'push-opt'); var i = el('input'); i.type = 'checkbox'; i.disabled = true
          i.onchange = function () {
            var patch = {}; it[0].forEach(function (k) { patch[k] = i.checked }); i.disabled = true; said.textContent = ''
            api('POST', '/api/push/prefs', patch).then(function (p) { prefs = p }, function () { said.textContent = T('couldntSaveTheSetting') }).then(function () { rows.forEach(paintPref); i.disabled = false })
          }
          var some = el('span', 'push-tag', T('partlyOn')); some.hidden = true
          rows.push({ keys: it[0], i: i, some: some })
          l.appendChild(el('span', 'push-name', it[1])); l.appendChild(some); l.appendChild(i); box.appendChild(l)
        })
        wrap.appendChild(el('p', '', T('ui.notifyDoneExplained')))
        rows.forEach(paintPref)
        api('GET', '/api/push/prefs').then(function (p) { prefs = p; rows.forEach(function (r) { paintPref(r); r.i.disabled = false }) }, function () {})
        return wrap
      }
      card.appendChild(el('h3', '', T('approvalNotifications')))
      var st = el('div', 'pst'); card.appendChild(st)
      var hint = el('p'); card.appendChild(hint)
      var row = el('div', 'push-body')
      // 누른 결과(시험 알림, 저장 실패 등)는 따로 적는다: 설명 자리에 적으면 곧바로 다시 그려져 지워진다
      var said = el('p'); said.setAttribute('role', 'status')
      card.appendChild(row)
      // 새 내용이 정해진 뒤에 갈아 끼운다: 단추를 누를 때마다 시트가 비었다 채워지며 출렁이지 않게
      function fill(nodes) { row.textContent = ''; nodes.forEach(function (n) { row.appendChild(n) }) }
      function testBtn() { return btn(T('sendTestNotification'), false, function () { return api('POST', '/api/push/test').then(function (r) { said.textContent = r.result === 'ok' ? T('sentCheckThatItArrives') : r.result === 'none' ? T('noPhonesRegistered') : T('theMacCouldntSendIt') }) }) }
      function btn(label, primary, fn) { var b = el('button', 'btn' + (primary ? ' primary' : ''), label); b.type = 'button'; b.onclick = function () { b.disabled = true; said.textContent = ''; Promise.resolve(fn()).catch(function (e) { said.textContent = T('failed2', { message: e.message }) }).then(function () { b.disabled = false; render() }) }; return b }
      function setSt(cls, icon, text) { st.className = 'pst ' + cls; st.textContent = ''; st.appendChild(ic(icon)); st.appendChild(el('span', '', text)) }
      function enable() {
        return Notification.requestPermission().then(function (perm) {
          if (perm !== 'granted') throw new Error(T('notificationsWerentAllowed'))
          return register().then(function (reg) {
            return api('GET', '/api/push/key').then(function (k) {
              return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) }) })
            })
          }).then(function (sub) { return tell(sub).then(function (r) { if (r && r.gone) return renew(true) }) })
        })
      }
      // 홈 화면 추가 방법: 보조 버튼을 누르면 순서가 펼쳐진다
      function howTo() {
        var w = el('div', 'howto-w')
        var b = el('button', 'btn howto', T('howToAddToThe')); b.type = 'button'; b.setAttribute('aria-expanded', 'false')
        var ol = el('ol'); ol.hidden = true
        ;[T('tapTheShareButtonAt'), T('chooseAddToHomeScreen'), T('openAppNameFromIts')].forEach(function (t) { ol.appendChild(el('li', '', t)) })
        b.onclick = function () { ol.hidden = !ol.hidden; b.setAttribute('aria-expanded', String(!ol.hidden)) }
        w.appendChild(b); w.appendChild(ol)
        return w
      }
      // 작업 완료는 앱 안에서 따로 띄우지 않으므로, 꺼져 있으면 무엇을 못 받는지 알린다
      function offNote() { return el('p', '', T('whileOffFinishedChatsAnd')) }
      // 아이폰 설정에서 알림을 막은 상태 (홈 화면 웹 앱과 아이폰 앱이 같은 안내를 쓴다)
      function denied() { setSt('bad', 'x-circle', T('notificationsAreBlocked')); hint.textContent = appPush ? T('appPushBlocked') : T('inIphoneSettingsNotificationsApp'); fill([said, offNote()]) }
      function render() {
        if (appPush) return appPush().then(function (s) {
          if (s === 'on') { setSt('ok', 'check-circle', T('allowedThisPhoneGetsNotifications')); hint.textContent = T('appPushOn'); fill([prefsBox(), testBtn(), said]) }
          else if (s === 'denied') denied()
          else { setSt('warn', 'info', T('notificationsAreOff')); hint.textContent = T('tapTheButtonAndAllow'); var ab = btn(T('turnOnNotifications'), true, function () { return appPush(true) }); ab.classList.add('lg'); fill([ab, said, offNote()]) }
        }).then(changed)
        if (!supported) {
          if (!standalone) { setSt('warn', 'info', T('addToTheHomeScreen')); hint.textContent = T('onIphoneOnlyAppsAdded'); fill([howTo(), offNote()]) }
          else { setSt('bad', 'x-circle', T('thisDeviceDoesntSupportNotifications')); hint.textContent = T('ios164OrLater'); fill([offNote()]) }
          changed(); return
        }
        if (Notification.permission === 'denied') { denied(); changed(); return }
        // 구독 확인이 답하지 않는 기기가 있다: 빈 카드로 두지 않고, 오래 걸리면 확인하지 못했다고 알린다
        if (!row.firstChild) setSt('', 'info', T('checkingNotificationStatus'))
        var late = new Promise(function (_, no) { setTimeout(function () { no(new Error('late')) }, 8000) })
        Promise.race([current(), late]).then(function (sub) {
          if (Notification.permission === 'granted' && sub) {
            setSt('ok', 'check-circle', T('allowedThisPhoneGetsNotifications'))
            hint.textContent = T('approvalRequestsAlsoShowOn')
            var off = btn(T('turnOffNotifications'), false, function () { keepSub(''); return sub.unsubscribe().then(function () { return api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint }) }) })
            off.classList.add('push-off')
            fill([prefsBox(), testBtn(), said, off])
          } else {
            setSt('warn', 'info', T('notificationsAreOff'))
            if (standalone) {
              hint.textContent = T('tapTheButtonAndAllow')
              var eb = btn(T('turnOnNotifications'), true, enable); eb.classList.add('lg'); fill([eb, said, offNote()])
            } else {
              // 브라우저로 열린 상태: iPhone에서는 눌러도 켜지지 않으므로 주 버튼 대신 홈 화면 추가 방법을 보조 버튼으로 둔다.
              // 이 브라우저가 알림을 지원하면(안드로이드·데스크톱) 보조 버튼으로 여기서도 켤 수 있다
              hint.textContent = T('openTheAppFromThe')
              fill([howTo(), btn(T('turnOnInThisBrowser'), false, enable), said, offNote()])
            }
          }
        }, function () { setSt('bad', 'x-circle', T('couldntCheckNotificationRegistration')); hint.textContent = ''; fill([said]) }).then(changed)
      }
      render()
      return card
    }
  }


  // ── 에이전트가 부른 승인(request_user_approval)의 상세·남은 시간·길게 눌러 허용 ──
  var timers = { sheet: [], tab: [] }
  function fmt(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2) }
  function expiryTimer(p, box, onExpire, g) {
    if (!p.expiresAt) return
    var t = el('div', 'systimer'); box.appendChild(t)
    var timer = null
    var tick = function () {
      var left = p.expiresAt - Date.now()
      t.textContent = left > 0 ? T('leftDeniedAutomaticallyAfterThat', { fmt: fmt(left) }) : T('deniedBecauseTimeRanOut')
      t.className = 'systimer' + (left < 20000 ? ' low' : '')
      if (left <= 0) { clearInterval(timer); if (onExpire) setTimeout(onExpire, 0) }
    }
    tick(); timer = setInterval(tick, 1000); g.push(timer)
  }
  // 금액은 크게 보인다. 값은 textContent로만 넣는다
  function fmtAmount(a) {
    if (!a || typeof a.value !== 'number') return ''
    var cur = String(a.currency || '').toUpperCase()
    var n = a.value.toLocaleString('__LOCALE__', { maximumFractionDigits: 2 })
    return cur === 'KRW' || cur === '원' ? T('nText4', { n: n }) : n + ' ' + cur
  }
  window.RidePerm = {
    /** group: 'sheet'(시트 하나) | 'tab'(승인 탭의 여러 카드). 같은 그룹의 stopTimer가 함께 멈춘다 */
    detail: function (p, onExpire, group) {
      var a = p.approval
      var box = el('div', 'apbox')
      var top = el('div', 'aptop')
      top.appendChild(el('div', 'aptitle', String(a.title || '')))
      var amt = fmtAmount(a.amount)
      if (amt) top.appendChild(el('div', 'apamt', amt))
      box.appendChild(top)
      var dl = el('dl', 'sysrows')
      function row(k, v) { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)) }
      ;(a.items || []).forEach(function (it) { row(String(it.label || ''), String(it.value || '')) })
      row(T('requestedBy'), window.RideWho ? window.RideWho(p, p.chatTitle) : String(p.chatTitle || ''))
      box.appendChild(dl)
      if (a.detail) box.appendChild(el('p', 'apdetail', String(a.detail)))
      expiryTimer(p, box, onExpire, timers[group || 'sheet'])
      return box
    },
    stopTimer: function (group) { var g = timers[group || 'sheet']; g.forEach(clearInterval); g.length = 0 },
    /** ms 동안 누르고 있어야 fn 실행 (ms가 0이면 그냥 탭). 키보드는 Enter/Space를 누르고 있기 */
    hold: function (btn, ms, label, fn) {
      if (!ms) { btn.onclick = fn; return }
      btn.classList.add('hold')
      btn.textContent = label
      var t0 = 0, raf = 0
      function stop() { t0 = 0; cancelAnimationFrame(raf); btn.style.setProperty('--hold', '0') }
      function step() {
        if (!t0) return
        var f = (Date.now() - t0) / ms
        btn.style.setProperty('--hold', String(Math.min(f, 1)))
        if (f >= 1) { stop(); fn() } else raf = requestAnimationFrame(step)
      }
      function start() { if (btn.disabled || t0) return; t0 = Date.now(); step() }
      btn.addEventListener('pointerdown', function (e) { e.preventDefault(); start() })
      ;['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { btn.addEventListener(n, stop) })
      btn.addEventListener('contextmenu', function (e) { e.preventDefault() })
      btn.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); start() } })
      btn.addEventListener('keyup', stop)
      btn.addEventListener('blur', stop)
    }
  }
})()
`)
