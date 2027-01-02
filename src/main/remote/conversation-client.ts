// 폰 음성 대화 화면(/conversation.js)과 마이크 조각기(/conversation-worklet.js), 스타일. 서버 쪽은 conversation.ts.
// 마이크 → AudioWorklet(16kHz로 줄여 32ms 조각) → 이미 로그인된 /ws로 바로 보냄. 답 소리는 같은 연결로 받은 PCM을 AudioContext로 이어 재생한다.
// iOS: AudioContext는 버튼을 누른 순간 만들어 풀어 둔다. 화면 잠금·앱 나감·연결 끊김이면 마이크를 끄고 끝낸 이유를 남긴다.
// 소리 장치나 마이크가 끊기면(broken) 맥 쪽 대화와 마이크 허용을 그대로 둔 채 되살려 보고, CUT_END 안에 안 되면 끝낸다(전화에 뺏긴 경우).
// 답 소리는 크기 조절(GainNode)을 거친다. 수화기 전환은 출력 목록에 수화기가 있을 때만 보이고, AudioContext에 setSinkId가 없으면 <audio>로 돌려 바꾼다.
// 장치 이름·id는 폰 밖으로 보내지 않는다 (종류별 개수와 전환 결과만 conv.out으로 남긴다).
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 인라인 style 속성은 CSP가 막는다. 맥에서 온 글은 textContent로만 그린다.
import { phoneText } from './phone-i18n'

export const CONVERSATION_CSS = String.raw`
#conv{position:fixed;inset:0;bottom:auto;height:var(--vh,100dvh);z-index:17;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);padding:var(--top) max(var(--s4),var(--sar)) calc(var(--sab) + var(--s4)) max(var(--s4),var(--sal))}
#conv[hidden]{display:none}
#conv .cv-hd{flex:none;padding:var(--s3) 0}
#conv .cv-hd h2{margin:0;font-size:var(--fs-title2);font-weight:700}
#conv .cv-hd p{font-size:var(--fs-sub);color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#conv .cv-log{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:var(--s3);padding:var(--s2) 0}
#conv .cv-m{font-size:var(--fs-body);line-height:var(--lh-body);white-space:pre-wrap}
#conv .cv-m small{display:block;font-size:var(--fs-foot);color:var(--ink-3)}
#conv .cv-m.me{align-self:flex-end;max-width:88%;padding:var(--s2) var(--s3);border-radius:var(--r-l);background:var(--me);color:var(--me-ink)}
#conv .cv-m.note{font-size:var(--fs-sub);color:var(--ink-2)}
#conv .cv-stage{flex:none;width:100%;min-height:132px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--s2);margin:var(--s2) 0;border:1px solid var(--line-2);border-radius:var(--r-xl);background:var(--surface);color:var(--ink)}
#conv .cv-stage .ic{width:36px;height:36px}
#conv .cv-stage b{font-size:var(--fs-title3)}
#conv .cv-stage span.h{font-size:var(--fs-sub);color:var(--ink-2);text-align:center;padding:0 var(--s3)}
#conv .cv-stage.listening{border-color:var(--ok);color:var(--ok)}
#conv .cv-stage.speaking{border-color:var(--acc);color:var(--acc-text)}
#conv .cv-stage.ended{border-color:var(--warn);color:var(--warn)}
#conv .cv-out{flex:none;display:flex;align-items:center;gap:var(--s3);min-height:var(--tap);font-size:var(--fs-callout);font-weight:600}
#conv .cv-out[hidden]{display:none}
#conv .cv-out .k{flex:none}
#conv .cv-out input{flex:1;min-width:0;height:var(--tap);margin:0;accent-color:var(--acc)}
#conv .cv-out .v{flex:none;min-width:64px;text-align:right;font-size:var(--fs-sub);font-weight:400;color:var(--ink-2)}
#conv .cv-out .seg{flex:1;display:flex;gap:var(--s2)}
#conv .cv-out .seg button{flex:1;min-height:var(--tap);border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--surface);color:var(--ink-2);font-weight:600}
#conv .cv-out .seg button[aria-pressed=true]{background:var(--acc-soft);border-color:var(--acc);color:var(--acc-text)}
#conv .cv-out .seg button:disabled{opacity:.5}
#conv .cv-tip{flex:none;margin:0;font-size:var(--fs-foot);color:var(--ink-2)}
#conv .cv-tip[hidden]{display:none}
#conv .cv-cover{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:var(--s2);width:100%;border:0;border-radius:0;background:var(--photo-bg);color:var(--on-photo-mute);touch-action:none;-webkit-user-select:none;user-select:none}
#conv .cv-cover[hidden]{display:none}
#conv .cv-cover b{font-size:var(--fs-title3);font-weight:600}
#conv .cv-cover span{font-size:var(--fs-sub)}
#conv .cv-hf{flex:none;width:100%;display:flex;align-items:center;gap:var(--s3);min-height:var(--tap);padding:var(--s2) 0;border:0;background:transparent;color:var(--ink);text-align:left}
#conv .cv-hf .tx{flex:1;min-width:0;font-size:var(--fs-callout);font-weight:600}
#conv .cv-hf small{display:block;font-size:var(--fs-foot);font-weight:400;color:var(--ink-2)}
#conv .cv-hf i{flex:none;position:relative;width:48px;height:28px;border-radius:var(--pill);background:var(--line-strong)}
#conv .cv-hf i::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--on-photo)}
#conv .cv-hf[aria-checked=true] i{background:var(--warn)}
#conv .cv-hf[aria-checked=true] i::after{left:23px}
#conv .cv-hf:disabled{opacity:.5}
#conv .cv-acts{flex:none;display:flex;gap:var(--s2);padding-top:var(--s2)}
#conv .cv-acts .btn{flex:1}
`

/** 마이크 소리를 16kHz 16비트로 줄이는 조각기 (윈도 싱크 저역 통과). 테스트가 makeResampler만 꺼내 쓴다 */
export const CONVERSATION_WORKLET_JS = String.raw`function makeResampler(from, to, emit) {
  var ratio = from / to
  var cut = Math.min(1, to / from) * 0.92
  var half = Math.ceil(8 / cut)
  var PH = 64
  var taps = []
  for (var p = 0; p < PH; p++) {
    var row = new Float32Array(half * 2), sum = 0
    for (var i = 0; i < half * 2; i++) {
      var x = i - half + 1 - p / PH
      var y = Math.PI * cut * x
      var v = Math.abs(x) >= half ? 0 : (y === 0 ? 1 : Math.sin(y) / y) * (0.5 + 0.5 * Math.cos(Math.PI * x / half))
      row[i] = v
      sum += v
    }
    for (var j = 0; j < half * 2; j++) row[j] /= sum
    taps.push(row)
  }
  var buf = new Float32Array(16384), len = half, pos = half
  return function (input) {
    buf.set(input, len)
    len += input.length
    while (pos + half + 1 < len) {
      var c = Math.floor(pos), ph = Math.floor((pos - c) * PH), t = taps[ph], a = 0, o = c - half + 1
      for (var k = 0; k < t.length; k++) a += buf[o + k] * t[k]
      emit(a)
      pos += ratio
    }
    var cutAt = Math.floor(pos) - half
    if (cutAt > 0) { buf.copyWithin(0, cutAt, len); len -= cutAt; pos -= cutAt }
  }
}
if (typeof registerProcessor === 'function') {
  registerProcessor('maero-mic', class extends AudioWorkletProcessor {
    constructor() {
      super()
      var self = this, out = new Int16Array(512), n = 0
      this.on = true
      this.port.onmessage = function () { self.on = false }
      this.rs = makeResampler(sampleRate, 16000, function (v) {
        out[n++] = Math.max(-32768, Math.min(32767, Math.round(v * 32767)))
        if (n === 512) { self.port.postMessage(out.buffer, [out.buffer]); out = new Int16Array(512); n = 0 }
      })
    }
    process(inputs) {
      var ch = inputs[0] && inputs[0][0]
      if (this.on && ch && ch.length) this.rs(ch)
      return this.on
    }
  })
}
`

export const CONVERSATION_JS = phoneText(String.raw`(function () {
  var PHASE = {
    starting: { t: T('gettingReady'), h: T('startingVoiceChatOnThe'), i: 'spinner' },
    listening: { t: T('listening'), h: T('repliesAsSoonAsYou'), i: 'mic' },
    thinking: { t: T('thinking'), h: '', i: 'spinner' },
    speaking: { t: T('speaking'), h: T('tapToStop'), i: 'voice-wave' },
    running: { t: T('workingOnTheMac'), h: T('youCanKeepTalkingMeanwhile'), i: 'mic' }
  }
  var LOST = 10000
  // 막히면 이만큼 뒤 이유와 '다시 시작'을 보인다: 맥의 답 없음 / 마이크 / 맥 준비
  var SLOW_LINK = 4000, SLOW_MIC = 5000, SLOW_MAC = 9000, RELINK = 8000
  var STUCK = {
    link: [T('theMacIsSlowTo'), T('wiFiOnTheMac')],
    ask: [T('waitingForTheMicrophone'), T('ifAMicrophonePromptIs')],
    sound: [T('noSoundFromTheMicrophone'), T('theIphoneCouldntOpenIts')],
    mac: [T('theMacIsTakingA'), T('waitALittleLongerOr')]
  }
  // 답 소리 크기 0~100 → -24dB~0dB. 가장 작아도 소리가 사라지지 않게 한다. 스피커와 수화기는 따로 기억한다
  var VOL = { speaker: 60, receiver: 100 }
  var COVER_AGAIN = 8000
  // 끊긴 소리 되살리기. 맥은 마이크 소리가 10초 없으면 끝내므로(conversation.ts LOST_MS) 그보다 먼저 결론을 낸다.
  // 수화기에서 CUT_SPEAKER 안에 안 되면 스피커로 옮겨 남은 시간 동안 더 해 본다.
  var CUT_END = 8000, CUT_SPEAKER = 3000, CUT_POLL = 250
  // 재생이 이만큼 넘게 밀리면 남은 소리를 버린다: 맥은 예상 길이 + 4초(phone-audio.ts DONE_GRACE_MS) 뒤 끝난 것으로 보고 마이크를 다시 듣는다
  var LAG_MAX = 3000
  // 맥에서 음성 대화를 켰나 (모르면 null)
  var ready = null
  var o = null, S = null, gen = 0, box = null, ui = {}

  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  function send(m, a) { o.rpc(m, a).catch(function () {}) }
  function volKey(to) { return 'maero-conv-vol-' + to }
  function volOf(to) {
    var v = null
    try { v = localStorage.getItem(volKey(to)) } catch (e) {}
    return v !== null && /^(\d{1,2}|100)$/.test(v) ? Number(v) : VOL[to]
  }
  function gainOf(v) { return Math.pow(10, (v - 100) * 0.24 / 20) }

  // ── 화면 ──
  function build() {
    box = el('section')
    box.id = 'conv'
    box.hidden = true
    box.setAttribute('role', 'dialog')
    box.setAttribute('aria-modal', 'true')
    box.setAttribute('aria-label', T('voiceChat'))
    var hd = el('div', 'cv-hd')
    hd.appendChild(el('h2', '', T('voiceChat')))
    ui.title = el('p')
    hd.appendChild(ui.title)
    ui.log = el('div', 'cv-log')
    ui.stage = el('button', 'cv-stage')
    ui.stage.type = 'button'
    ui.stage.onclick = hush
    ui.hf = el('button', 'cv-hf')
    ui.hf.type = 'button'
    ui.hf.setAttribute('role', 'switch')
    var tx = el('span', 'tx', T('handsFree'))
    tx.appendChild(el('small', '', T('controlTheMacByVoice')))
    ui.hf.appendChild(tx)
    ui.hf.appendChild(el('i'))
    ui.hf.onclick = toggleHandsFree
    // 답 소리 크기
    var vr = el('label', 'cv-out')
    vr.appendChild(el('span', 'k', T('replyVolume')))
    ui.vol = el('input')
    ui.vol.type = 'range'
    ui.vol.min = '0'
    ui.vol.max = '100'
    ui.vol.step = '5'
    ui.vol.oninput = function () {
      var to = S ? S.to : 'speaker'
      try { localStorage.setItem(volKey(to), String(Number(ui.vol.value))) } catch (e) {}
      setVol(Number(ui.vol.value))
    }
    ui.volText = el('span', 'v')
    vr.appendChild(ui.vol)
    vr.appendChild(ui.volText)
    // 듣는 곳: 수화기가 목록에 있을 때만 보인다
    ui.out = el('div', 'cv-out')
    ui.out.appendChild(el('span', 'k', T('listenOn')))
    var seg = el('div', 'seg')
    ui.outs = {}
    ;[['speaker', T('speaker')], ['receiver', T('earpiece')]].forEach(function (x) {
      var b = ui.outs[x[0]] = el('button', '', x[1])
      b.type = 'button'
      b.onclick = function () { if (S) switchTo(S, x[0]) }
      seg.appendChild(b)
    })
    ui.out.appendChild(seg)
    ui.tip = el('p', 'cv-tip')
    // 귀에 댔을 때 잘못 눌리지 않게 하는 덮개
    ui.cover = el('button', 'cv-cover')
    ui.cover.type = 'button'
    ui.coverText = el('b', '', T('usingTheEarpiece'))
    ui.cover.appendChild(ui.coverText)
    ui.cover.appendChild(el('span', '', T('doubleTapToOpen')))
    ui.cover.onclick = coverTap
    ui.cover.hidden = ui.out.hidden = ui.tip.hidden = true
    box.addEventListener('pointerdown', function () { if (S && S.to === 'receiver' && ui.cover.hidden) coverLater(S) }, true)
    ui.acts = el('div', 'cv-acts')
    ;[hd, ui.log, ui.stage, vr, ui.out, ui.tip, ui.hf, ui.acts, ui.cover].forEach(function (x) { box.appendChild(x) })
    document.body.appendChild(box)
  }
  function acts(list) {
    ui.acts.textContent = ''
    list.forEach(function (a) {
      var b = el('button', 'btn lg ' + a[1], a[0])
      b.type = 'button'
      b.onclick = a[2]
      ui.acts.appendChild(b)
    })
  }
  function stage(cls, icon, title, hint) {
    ui.stage.className = 'cv-stage ' + cls
    ui.stage.textContent = ''
    ui.stage.appendChild(o.ic(icon))
    ui.stage.appendChild(el('b', '', title))
    if (hint) ui.stage.appendChild(el('span', 'h', hint))
  }
  function draw() {
    if (!S) return
    var p = PHASE[S.phase] || PHASE.starting
    ui.coverText.textContent = S.cut ? T('reconnectingTheSound') : T('usingTheEarpiece')
    if (S.stuck) stage('ended', 'info', STUCK[S.stuck][0], STUCK[S.stuck][1])
    // 끊긴 동안은 듣는 중이라고 하지 않는다
    else if (S.cut) stage('starting', 'spinner', T('reconnectingTheSound'), S.cut.asked ? T('allowTheMicrophoneIfAsked') : T('whatYouSayNowIsnt'))
    // 마이크가 아직 안 켜졌으면 듣는 중이라고 하지 않는다
    else if (!S.mic && S.phase !== 'starting') stage('starting', 'spinner', T('turningOnTheMicrophone'), T('allowTheMicrophoneIfAsked'))
    else stage(S.phase, p.i, p.t, p.h)
    ui.hf.disabled = S.phase === 'starting'
    ui.hf.setAttribute('aria-checked', S.handsFree ? 'true' : 'false')
  }
  function line(cls, text, label) {
    if (!text) return
    var m = el('div', 'cv-m ' + cls)
    if (label) m.appendChild(el('small', '', label))
    m.appendChild(document.createTextNode(text))
    ui.log.appendChild(m)
    while (ui.log.childNodes.length > 40) ui.log.removeChild(ui.log.firstChild)
    ui.log.scrollTop = ui.log.scrollHeight
  }

  // ── 시작 ──
  /** 맥에서 켜져 있는지 묻는다. 바뀌었으면 화면(음성 대화 버튼)을 다시 맞춘다 */
  function sync() {
    return o.rpc('conv.info', []).then(function (r) { return !!r && r.ready === true }, function () { return false }).then(function (v) {
      if (ready === v) return
      ready = v
      if (o.changed) o.changed()
    })
  }
  /** 이 접속에서 쓸 수 없는 이유. 쓸 수 있으면 '' */
  function blocked() {
    if (ready !== true) return T('voiceChatIsOffOnThe')
    if (!window.isSecureContext) return T('theMicrophoneDoesntWorkOn')
    if (!(window.AudioContext || window.webkitAudioContext) || !window.AudioWorkletNode || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return T('thisBrowserDoesntSupportVoice')
    return ''
  }
  /** old: 답이 없어 버리는 연결. 아직 그 연결이면 새로 붙은 뒤 시작한다 */
  function start(chat, takeover, old) {
    if (S) return
    var AC = window.AudioContext || window.webkitAudioContext
    var no = blocked()
    if (no) return o.toast(no, true)
    var mic = document.getElementById('mic')
    if (mic && mic.getAttribute('aria-pressed') === 'true') return o.toast(T('finishDictationFirst'), true)
    if (!old && !linked()) return o.toast(T('tryAgainOnceTheMac'), true)
    // 버튼을 누른 이 순간에 소리 재생을 풀어 둔다 (iOS는 나중에 만들면 소리가 막힌다)
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record' } catch (e) {}
    var ctx = new AC({ latencyHint: 'interactive' })
    ctx.resume()
    var hush0 = ctx.createBufferSource()
    hush0.buffer = ctx.createBuffer(1, 1, 24000)
    hush0.connect(ctx.destination)
    hush0.start()
    var vol = ctx.createGain()
    vol.gain.value = gainOf(volOf('speaker'))
    vol.connect(ctx.destination)
    var s = S = { my: ++gen, chat: chat, ws: null, ctx: ctx, vol: vol, to: 'speaker', dev: null, tag: null, sw: 0, swBusy: false, swAt: 0, cut: null, dead: false, track: null, haltAt: 0, lag: 0, phase: 'starting', handsFree: false, ok: false, mic: false, micAt: 0, askAt: 0, stream: null, node: null, srcs: {}, nextAt: 0, at: Date.now(), rx: Date.now(), stuck: '', lock: null }
    s.onMsg = function (m) { if (S === s) onMsg(s, m) }
    s.onClose = function () { if (S === s) end('lost') }
    s.onDev = function () { if (S === s && s.stream) listOuts(s) }
    s.tick = setInterval(function () { if (S === s) tick(s, takeover) }, 500)
    // 전화·시리·소리 길 바뀜: iOS는 'interrupted'로 바꾼다
    ctx.onstatechange = function () {
      if (S !== s) return
      if (ctx.state === 'running') return resumed(s)
      if (!s.haltAt) s.haltAt = Date.now()
      if (ctx.state === 'interrupted') broken(s, 'ctx')
    }
    ui.log.textContent = ''
    ui.title.textContent = chat.title || T('chatWord')
    ui.out.hidden = ui.tip.hidden = ui.cover.hidden = true
    drawOut(s)
    box.hidden = false
    baseActs()
    draw()
    if (old && o.ws() === old && o.reconnect) o.reconnect()
    if (linked()) join(s, takeover, !!old)
  }
  function linked() { var w = o.ws(); return !!w && w.readyState === 1 }
  function baseActs() { acts([[T('endVoiceChat'), 'danger', function () { end('user') }]]) }
  function join(s, takeover, again) {
    var ws = s.ws = o.ws()
    s.at = s.rx = Date.now()
    ws.addEventListener('message', s.onMsg)
    ws.addEventListener('close', s.onClose)
    s.again = again
    o.rpc('conv.start', [s.chat.id, takeover === true]).then(function (r) {
      if (S !== s) return
      if (r && r.ok) { s.ok = true; wake(s); return openMic(s) }
      // 방금 버린 내 연결의 대화가 맥에 아직 남아 있는 경우다: 묻지 않고 이어받는다 (한 번만)
      if (r && r.code === 'busy' && r.where === 'phone' && s.again) {
        ws.removeEventListener('message', s.onMsg)
        ws.removeEventListener('close', s.onClose)
        return join(s, true, false)
      }
      release(s)
      box.hidden = true
      if (r && r.code === 'off') { sync(); return o.toast(T('voiceChatIsOffOnThe'), true) }
      if (!r || r.code !== 'busy') return o.toast(T('couldntStartVoiceChat'), true)
      o.confirm({ title: T('voiceChatIsActive', { v: r.where === 'mac' ? T('onTheMac') : T('onAnotherPhone') }), body: [T('itCanOnlyRunIn'), T('takingOverEndsItThere')], ok: T('takeOver'), onOk: function () { start(s.chat, true) } })
    }, function (e) {
      if (S !== s) return
      if (o.ws() !== ws || ws.readyState !== 1) return end('lost')
      release(s)
      box.hidden = true
      o.toast(/unknown method/.test(e.message) ? T('restartTheMacAppTo') : T('couldntStartVoiceChat2', { message: e.message }), true)
    })
  }
  function tick(s, takeover) {
    var now = Date.now()
    if (!s.ws) {
      // 새 연결을 기다리는 중
      if (linked()) return join(s, takeover, true)
      if (now - s.at > RELINK) return end('lost')
    } else {
      if (o.ws() !== s.ws || now - s.rx > LOST) return end('lost')
      // 화면 꺼짐 방지는 안 되는 기기도 있다
      if (s.ctx.state !== 'running') resumeCtx(s)
      // 알림 없이 멈춘 경우도 잡는다
      if (s.mic && !s.cut) {
        var k = s.ctx.state !== 'running' ? 'ctx' : s.dead || s.track.readyState === 'ended' ? 'ended' : s.track.muted ? 'mute' : s.tag && s.tag.paused ? 'audio' : ''
        if (k) broken(s, k)
      }
    }
    var why = !s.ws ? '' : now - s.rx > SLOW_LINK || (!s.ok && now - s.at > SLOW_LINK) ? 'link' : s.askAt && !s.mic && now - s.askAt > SLOW_MIC ? (s.stream ? 'sound' : 'ask') : s.phase === 'starting' && now - s.at > SLOW_MAC ? 'mac' : ''
    if (why === s.stuck) return
    s.stuck = why
    if (why) {
      // 덮개에 가려 이유를 못 보는 일이 없게 연다
      ui.cover.hidden = true
      acts([[T('endVoiceChat'), 'danger', function () { end('user') }], [T('startAgain'), 'primary', function () { restart(s) }]])
    } else {
      baseActs()
      if (s.to === 'receiver') coverLater(s)
    }
    draw()
  }
  function restart(s) {
    if (S !== s) return
    var link = s.stuck === 'link'
    release(s, 'error')
    send('conv.stop', [link ? 'lost' : 'error'])
    start(s.chat, false, link || !linked() ? s.ws : undefined)
  }
  function resumeCtx(s) {
    try { var p = s.ctx.resume(); if (p && p.catch) p.catch(function () {}) } catch (e) {}
  }
  /** 소리가 끊겼다. kind: ctx(소리 장치 중단) / mute(마이크 음소거) / ended(마이크 종료) / audio(수화기용 <audio> 멈춤). 겹치면 한 번의 되살리기로 묶는다 */
  function broken(s, kind) {
    if (S !== s || (!s.mic && kind !== 'ended')) return
    var now = Date.now(), c = s.cut
    if (kind === 'ended') s.dead = true
    if (c) { c.kinds[kind] = true; c.last = now; return }
    // 마이크 소리가 이미 멎어 있었으면 그때부터 센다 (맥의 10초와 어긋나지 않게)
    c = s.cut = { at: now, from: s.micAt || now, last: now, heard: 0, kinds: {}, asked: false, spk: false }
    c.kinds[kind] = true
    send('conv.out', ['cut', { kind: kind, to: s.to, switching: s.swBusy, sinceSwitch: s.swAt ? now - s.swAt : null, playing: Object.keys(s.srcs).length > 0 }])
    c.timer = setInterval(function () { if (S === s && s.cut === c) revive(s) }, CUT_POLL)
    draw()
    revive(s)
  }
  function revive(s) {
    var c = s.cut, now = Date.now()
    if (now - c.from >= CUT_END) return end('interrupted')
    var run = s.ctx.state === 'running', gone = s.dead || !s.track || s.track.readyState === 'ended'
    // 끊긴 뒤에 새로 들어온 마이크 소리까지 봐야 되살아난 것이다
    if (run && !gone && !s.track.muted && !(s.tag && s.tag.paused) && c.heard > c.last) return cutEnd(s, c.spk ? 'speaker' : 'back')
    if (!run) resumeCtx(s)
    else {
      if (s.tag && s.tag.paused && !c.play) {
        c.play = true
        s.tag.play().then(function () { c.play = false }, function (e) {
          c.play = false
          // 누르지 않고는 틀 수 없다고 하면 기다려도 소용없다
          if (S === s && s.cut === c && s.to === 'receiver' && e && e.name === 'NotAllowedError') back(s, 'cut')
        })
      }
      // 마이크를 다시 부르면 허용 창이 뜰 수 있다: 정말 끝났고, 소리 장치가 돌아온 뒤(통화 중이 아닐 때) 한 번만
      if (gone && !c.asked) {
        c.asked = true
        // 허용 창이 떴을 때 덮개에 가리지 않게 한다
        ui.cover.hidden = true
        draw()
        openMic(s)
      }
    }
    if ((s.to === 'receiver' || s.swBusy) && now - c.from >= CUT_SPEAKER) back(s, 'cut')
  }
  /** 되살리기를 마친다. how: back / speaker(스피커로 돌아와 살아남) / 끝난 이유 */
  function cutEnd(s, how) {
    var c = s.cut
    if (!c) return
    clearInterval(c.timer)
    s.cut = null
    var k = c.kinds
    send('conv.out', ['cut-end', { how: how, ms: Date.now() - c.at, to: s.to, ctx: !!k.ctx, mute: !!k.mute, ended: !!k.ended, audio: !!k.audio, asked: c.asked }])
    if (S !== s) return
    draw()
    if (c.asked && s.to === 'receiver') coverLater(s)
  }
  /** 소리 장치가 다시 돈다: 멈춘 동안 밀린 재생 알림을 다시 맞춘다 */
  function resumed(s) {
    if (s.haltAt) s.lag += Date.now() - s.haltAt
    s.haltAt = 0
    var ids = Object.keys(s.srcs)
    if (s.lag > LAG_MAX && ids.length) {
      stopPlay(s)
      ids.forEach(function (id) { send('conv.play', ['done', id]) })
    } else ids.forEach(function (id) { tellStart(s, id) })
  }
  function openMic(s) {
    if (!s.cut) s.askAt = Date.now()
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      // 허락을 기다리는 사이 끝났으면 바로 끈다
      if (S !== s) return stopTracks(stream)
      var first = !s.stream
      if (!first) closeMic(s)
      s.stream = stream
      s.dead = false
      s.askAt = Date.now()
      // 장치 이름은 마이크를 허용한 뒤에만 보인다
      listOuts(s)
      if (first && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', s.onDev)
      var tr = s.track = stream.getAudioTracks()[0]
      tr.onended = function () { broken(s, 'ended') }
      tr.onmute = function () { broken(s, 'mute') }
      return s.ctx.audioWorklet.addModule('/conversation-worklet.js').then(function () {
        if (S !== s || s.stream !== stream) return
        var src = s.ctx.createMediaStreamSource(stream)
        var node = s.node = new AudioWorkletNode(s.ctx, 'maero-mic', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
        var zero = s.ctx.createGain()
        zero.gain.value = 0
        node.port.onmessage = function (e) { if (S === s && s.node === node) sendMic(s, e.data) }
        src.connect(node)
        node.connect(zero)
        zero.connect(s.ctx.destination)
        s.src = src
        if (s.ctx.state !== 'running') resumeCtx(s)
      })
    }).catch(function (e) {
      if (S !== s) return
      var n = e && e.name, no = n === 'NotAllowedError' || n === 'SecurityError'
      if (s.cut && !no) return end('interrupted')
      end('error', no ? T('microphoneAccessWasDeniedAllow') : n === 'NotReadableError' || n === 'AbortError' ? T('cantUseTheMicrophoneCheck') : T('couldntTurnOnTheMicrophone', { v: n || T('unknownError') }))
    })
  }
  function sendMic(s, buf) {
    // 되살리는 동안의 소리는 보내지 않는다: 화면에 듣는 중이라고 하지 않으므로
    if (s.cut) { s.cut.heard = Date.now(); revive(s); if (S !== s || s.cut) return }
    s.micAt = Date.now()
    // 소리가 실제로 들어온 뒤에야 듣는 중이라고 한다
    if (!s.mic) { s.mic = true; draw() }
    if (s.ws.readyState !== 1) return
    // 회선이 막혀 8초치 넘게 쌓이면 끊긴 것으로 본다 (늦은 소리를 몰아 보내지 않는다)
    if (s.ws.bufferedAmount > 256 * 1024) return end('lost')
    var out = new Uint8Array(4 + buf.byteLength)
    out[0] = 0x52; out[1] = 0x4d
    out.set(new Uint8Array(buf), 4)
    s.ws.send(out)
  }
  function wake(s) {
    if (!navigator.wakeLock) return
    navigator.wakeLock.request('screen').then(function (l) { if (S === s) s.lock = l; else l.release() }, function () {})
  }

  // ── 받기 ──
  function onMsg(s, m) {
    s.rx = Date.now()
    if (typeof m.data !== 'string') return onAudio(s, m.data)
    var d
    if (m.data.indexOf('{"e":"conv"') !== 0) return
    try { d = JSON.parse(m.data).a[0] } catch (e) { return }
    if (d.k === 'ping') send('conv.pong', [d.at])
    else if (d.k === 'state') { s.phase = d.phase; s.handsFree = d.handsFree === true; if (d.title) ui.title.textContent = d.title; draw() }
    else if (d.k === 'user') line('me', d.text)
    else if (d.k === 'reply') line('', d.text)
    else if (d.k === 'result') line(d.ok ? '' : 'note', d.text, d.source === 'session' ? T('chatReply') : T('result'))
    // 말로 켜 달라고 했다: 화면에서 한 번 확인한다
    else if (d.k === 'ask-hands-free') { if (!s.handsFree) toggleHandsFree() }
    else if (d.k === 'notice') line('note', d.text)
    else if (d.k === 'stop') { stopPlay(s); send('conv.play', ['stopped']) }
    // 다시 시작 직전 대화의 끝 알림은 이 대화 것이 아니다 (시작 답보다 먼저 온다)
    else if (d.k === 'end' && s.ok) end(d.reason, d.text, true)
  }
  function onAudio(s, buf) {
    var dv = new DataView(buf)
    if (buf.byteLength < 10 || dv.getUint8(0) !== 0x52 || dv.getUint8(1) !== 0x41) return
    var n = dv.getUint8(2), rate = dv.getUint32(4), id = ''
    for (var i = 0; i < n; i++) id += String.fromCharCode(dv.getUint8(8 + i))
    var pcm = new Int16Array(buf, 8 + n + (n & 1))
    var ab = s.ctx.createBuffer(1, pcm.length, rate), ch = ab.getChannelData(0)
    for (var k = 0; k < pcm.length; k++) ch[k] = pcm[k] / 32768
    var src = s.ctx.createBufferSource()
    src.buffer = ab
    src.connect(s.vol)
    // 새로 읽기 시작하는 소리부터 밀린 시간을 다시 센다
    if (!Object.keys(s.srcs).length) { s.lag = 0; if (s.haltAt) s.haltAt = Date.now() }
    var at = Math.max(s.ctx.currentTime + 0.02, s.nextAt)
    s.nextAt = at + ab.duration
    var it = { src: src, at: at, told: false }
    s.srcs[id] = it
    tellStart(s, id)
    src.onended = function () {
      if (s.srcs[id] !== it) return
      delete s.srcs[id]
      if (S === s) send('conv.play', ['done', id])
    }
    src.start(at)
  }
  /** 재생이 시작되는 때 맥에 알린다. 그때 소리 장치가 멈춰 있으면 다시 돌 때(resumed) 알린다 */
  function tellStart(s, id) {
    var it = s.srcs[id]
    if (it.told) return
    clearTimeout(it.timer)
    it.timer = setTimeout(function () {
      if (S !== s || s.srcs[id] !== it || s.ctx.state !== 'running') return
      it.told = true
      send('conv.play', ['start', id, Math.round((s.ctx.outputLatency || s.ctx.baseLatency || 0) * 1000)])
    }, Math.max(0, (it.at - s.ctx.currentTime) * 1000))
  }
  function stopPlay(s) {
    Object.keys(s.srcs).forEach(function (k) {
      var it = s.srcs[k]
      clearTimeout(it.timer)
      it.src.onended = null
      try { it.src.stop() } catch (e) {}
    })
    s.srcs = {}
    s.nextAt = 0
  }

  // ── 답 소리 크기와 듣는 곳 ──
  function setVol(v) {
    var t = v < 35 ? T('low') : v < 75 ? T('medium') : T('high')
    ui.volText.textContent = t + ' ' + v
    ui.vol.setAttribute('aria-valuetext', t + ' ' + v)
    // 말하는 중에도 툭 끊기는 소리 없이 바뀌게 짧게 이어 준다
    if (S) S.vol.gain.setTargetAtTime(gainOf(v), S.ctx.currentTime, 0.03)
  }
  function drawOut(s) {
    ui.vol.value = String(volOf(s.to))
    setVol(volOf(s.to))
    Object.keys(ui.outs).forEach(function (k) {
      ui.outs[k].setAttribute('aria-pressed', s.to === k ? 'true' : 'false')
      ui.outs[k].disabled = s.swBusy
    })
  }
  function tip(t) { ui.tip.textContent = t; ui.tip.hidden = !t }
  /** 출력 장치 이름 → 종류. 'AV Receiver' 같은 앰프를 수화기로 잘못 보지 않게 수화기는 이름 전체가 맞아야 한다 */
  function kindOf(label) {
    var n = String(label || '').split(' - ').pop().trim()
    if (/^((iphone|built-?in|internal|headset)\s*)*(receiver|earpiece|handset)$/i.test(n) || /^(iphone\s*)?(내장\s*)?(수화기|수신기|리시버)$/i.test(n)) return 'receiver'
    if (/airpods|bluetooth|buds|beats|headset|hands-?free|블루투스|버즈|에어팟/i.test(n)) return 'bluetooth'
    if (/speaker|스피커/i.test(n)) return 'speaker'
    return 'other'
  }
  function canSink(s) { return { media: !!window.HTMLMediaElement && 'setSinkId' in HTMLMediaElement.prototype, ctx: typeof s.ctx.setSinkId === 'function' } }
  function listOuts(s) {
    if (!navigator.mediaDevices.enumerateDevices) return
    navigator.mediaDevices.enumerateDevices().then(function (l) {
      if (S !== s) return
      var n = { outputs: 0, speaker: 0, receiver: 0, bluetooth: 0, other: 0 }, can = canSink(s), found = null
      l.forEach(function (d) {
        if (d.kind !== 'audiooutput') return
        var k = kindOf(d.label)
        n.outputs++
        n[k]++
        if (k === 'receiver' && d.deviceId && d.deviceId !== 'default' && !found) found = d.deviceId
      })
      n.mediaSink = can.media
      n.ctxSink = can.ctx
      var sig = JSON.stringify(n)
      if (s.sig !== sig) { s.sig = sig; send('conv.out', ['list', n]) }
      s.dev = can.media || can.ctx ? found : null
      ui.out.hidden = !s.dev && s.to === 'speaker'
      if (!s.dev && s.to === 'receiver') return back(s, 'gone')
      if (s.dev) { if (s.to === 'speaker' && !s.swBusy && !s.failed) tip('') }
      else tip(T('theEarpieceCantBeSelected', { v: /iPhone/.test(navigator.userAgent) ? T('inWebAppsOnThis') : T('onThisDevice') }))
    }, function () {})
  }
  function coded(why) { var e = new Error(why); e.why = why; return e }
  /** 소리 길을 바꾼다. 새 길이 준비될 때까지 지금 길을 끊지 않는다. id가 ''면 기본(스피커) */
  function sinkTo(s, id) {
    if (typeof s.ctx.setSinkId === 'function') return s.ctx.setSinkId(id).then(function () { if (s.ctx.sinkId !== id) throw coded('sink') })
    if (!id) {
      if (!s.tag) return Promise.resolve()
      // 먼저 원래 길로 옮기고 <audio>를 놓는다
      var old = s.tag, back1 = s.dest
      s.tag = s.dest = null
      try { s.vol.connect(s.ctx.destination); s.vol.disconnect(back1) } catch (e) {}
      old.onpause = null
      return Promise.resolve(old.setSinkId('')).catch(function () {}).then(function () { old.pause(); old.srcObject = null })
    }
    var tag = new Audio(), dest = s.ctx.createMediaStreamDestination()
    tag.srcObject = dest.stream
    // 누른 순간에 둘 다 불러야 iOS가 막지 않는다
    s.trying = tag
    var p = tag.setSinkId(id), q = tag.play()
    return Promise.all([p, q]).then(function () {
      if (S !== s || s.trying !== tag) throw coded('timeout')
      if (tag.sinkId !== id) throw coded('sink')
      s.trying = null
      s.tag = tag
      s.dest = dest
      s.vol.connect(dest)
      s.vol.disconnect(s.ctx.destination)
      tag.onpause = function () { if (s.tag === tag) broken(s, 'audio') }
    }).catch(function (e) {
      if (s.trying === tag) s.trying = null
      drop(tag)
      throw e
    })
  }
  function drop(tag) {
    tag.onpause = null
    try { tag.setSinkId('').catch(function () {}) } catch (e) {}
    try { tag.pause(); tag.srcObject = null } catch (e) {}
  }
  function why(e) { return (e && e.why) || (e && e.name === 'NotAllowedError' ? 'denied' : 'error') }
  function switchTo(s, to) {
    if (s.swBusy || s.to === to) return
    if (to === 'speaker') return back(s, 'ok')
    if (!s.dev || s.cut) return
    var my = ++s.sw, timer
    s.swBusy = true
    s.failed = false
    s.swAt = Date.now()
    drawOut(s)
    tip(T('switchingToTheEarpiece'))
    var p
    try { p = sinkTo(s, s.dev) } catch (e) { p = Promise.reject(e) }
    Promise.race([p, new Promise(function (_, rej) { timer = setTimeout(function () { rej(coded('timeout')) }, 4000) })]).then(function () {
      clearTimeout(timer)
      if (S !== s || s.sw !== my) return
      s.swBusy = false
      s.to = 'receiver'
      drawOut(s)
      tip(T('ifSoundStillComesFrom'))
      cover(s)
      // 바꾼 뒤에도 마이크가 살아 있어야 성공이다
      setTimeout(function sure() {
        if (S !== s || s.sw !== my || s.to !== 'receiver') return
        // 끊겨서 되살리는 중이면 그 결과를 보고 정한다
        if (s.cut) return setTimeout(sure, 500)
        if (s.ctx.state !== 'running' || Date.now() - s.micAt > 1000) return back(s, 'mic')
        send('conv.out', ['switch', 'receiver', true, 'ok'])
      }, 1500)
    }, function (e) {
      clearTimeout(timer)
      if (S === s && s.sw === my) back(s, why(e))
    })
  }
  /** 스피커로 돌아간다. code가 'ok'면 사용자가 고른 것이고, 아니면 수화기 전환이 실패한 이유다 */
  function back(s, code) {
    s.sw++
    // 스피커로 소리가 나기 전에 말로 끊기를 끄게 한다
    if (s.to === 'receiver') send('conv.near', [false])
    var t = s.trying
    s.trying = null
    if (t) drop(t)
    s.to = 'speaker'
    s.swBusy = false
    s.swAt = Date.now()
    if (s.cut) s.cut.spk = true
    s.failed = code !== 'ok'
    clearTimeout(s.cv)
    ui.cover.hidden = true
    drawOut(s)
    ui.out.hidden = !s.dev
    tip(code === 'ok' ? '' : code === 'gone' ? T('theEarpieceIsNoLonger') : code === 'cut' ? T('theEarpieceSoundCutOut') : T('couldntSwitchToTheEarpiece'))
    if (code !== 'ok') send('conv.out', ['switch', 'receiver', false, code])
    var p
    try { p = sinkTo(s, '') } catch (e) { p = Promise.reject(e) }
    p.then(function () { if (code === 'ok') send('conv.out', ['switch', 'speaker', true, 'ok']) }, function (e) { send('conv.out', ['switch', 'speaker', false, why(e)]) })
    if (s.ctx.state !== 'running') resumeCtx(s)
  }
  // 웹앱은 근접 센서로 화면을 끌 수 없다: 귀에 대는 동안 화면 전체를 덮는다
  function cover(s) {
    clearTimeout(s.cv)
    if (S !== s || s.to !== 'receiver' || s.stuck) return
    s.tap = null
    ui.cover.hidden = false
  }
  function coverLater(s) { clearTimeout(s.cv); s.cv = setTimeout(function () { cover(s) }, COVER_AGAIN) }
  function coverTap(e) {
    var s = S
    if (!s) return
    var now = Date.now(), t = s.tap
    s.tap = { at: now, x: e.clientX, y: e.clientY }
    // 볼에 스친 것을 두 번 누름으로 보지 않게 시간과 자리를 함께 본다
    if (!t || now - t.at > 450 || Math.abs(t.x - e.clientX) > 40 || Math.abs(t.y - e.clientY) > 40) return
    ui.cover.hidden = true
    coverLater(s)
  }

  // ── 조작 ──
  function hush() {
    if (!S || !Object.keys(S.srcs).length) return
    stopPlay(S)
    send('conv.hush')
  }
  function toggleHandsFree() {
    var s = S
    if (!s) return
    function set(on) {
      function bad() { if (S === s) line('note', T('couldntChangeHandsFree')) }
      o.rpc('conv.handsFree', [on, on]).then(function (r) { if (!r || !r.ok) return bad(); if (S === s) { s.handsFree = r.handsFree === true; draw() } }, bad)
    }
    if (s.handsFree) return set(false)
    o.confirm({ title: T('turnOnHandsFree'), body: [T('controlTheMacByVoice2'), T('payingSendingDeletingAsk')], ok: T('turnOn'), onOk: function () { if (S === s) set(true) } })
  }

  // ── 끝 ──
  function stopTracks(stream) { stream.getTracks().forEach(function (t) { t.onended = t.onmute = null; t.stop() }) }
  function closeMic(s) {
    if (s.stream) stopTracks(s.stream)
    if (s.node) { s.node.port.onmessage = null; try { s.node.port.postMessage('stop'); s.src.disconnect(); s.node.disconnect() } catch (e) {} }
    s.stream = s.node = s.track = null
  }
  /** how: 되살리는 중에 끝나면 기록에 남길 결과 */
  function release(s, how) {
    S = null
    cutEnd(s, how)
    clearInterval(s.tick)
    clearTimeout(s.cv)
    ui.cover.hidden = ui.out.hidden = ui.tip.hidden = true
    if (s.ws) {
      s.ws.removeEventListener('message', s.onMsg)
      s.ws.removeEventListener('close', s.onClose)
    }
    if (navigator.mediaDevices.removeEventListener) navigator.mediaDevices.removeEventListener('devicechange', s.onDev)
    if (s.trying) drop(s.trying)
    if (s.tag) drop(s.tag)
    s.trying = s.tag = null
    closeMic(s)
    stopPlay(s)
    s.ctx.onstatechange = null
    try { s.ctx.close() } catch (e) {}
    if (s.lock) { try { s.lock.release() } catch (e) {} }
    try { if (navigator.audioSession) navigator.audioSession.type = 'auto' } catch (e) {}
  }
  var WHY = {
    hidden: T('voiceChatEndedBecauseYou'),
    interrupted: T('voiceChatEndedBecauseA'),
    lost: T('voiceChatEndedBecauseThe')
  }
  function end(reason, text, remote) {
    var s = S
    if (!s) return
    release(s, remote ? 'mac' : reason === 'interrupted' ? 'fail' : reason)
    if (!remote) send('conv.stop', [reason])
    if (reason === 'user') { box.hidden = true; return }
    // 돌아왔을 때 보이게 이유를 남겨 둔다
    ui.hf.disabled = true
    ui.hf.setAttribute('aria-checked', 'false')
    stage('ended', 'info', T('voiceChatEnded'), T('theMicrophoneIsOff', { v: text || WHY[reason] || T('voiceChatEndedBecauseOf') }))
    acts([[T('close'), 'quiet', function () { box.hidden = true }], [T('startAgain'), 'primary', function () { start(s.chat, false, reason === 'lost' ? s.ws || o.ws() : undefined) }]])
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden) end('hidden') })
  window.addEventListener('pagehide', function () { end('hidden') })
  document.addEventListener('freeze', function () { end('hidden') })

  window.RideConversation = {
    /** opts: rpc, ws(), reconnect, chat(), confirm, toast, ic, changed */
    init: function (opts) { o = opts; build() },
    why: blocked,
    sync: sync,
    /** 음성 대화 중인가. 그동안은 연결을 짧은 확인으로 갈아타지 않는다 (갈아타면 대화가 끝난다) */
    active: function () { return !!S },
    /** 지금 보는 채팅으로 음성 대화를 시작한다 (입력창의 음성 대화 버튼). 마이크 허락 때문에 사용자 탭 안에서 부른다 */
    start: function () { var c = o.chat(); if (c) start({ id: c.id, title: c.title }) }
  }
})()
`)
