// 폰 화면의 음성 입력 클라이언트(/voice.js). mobile-ui.ts와 따로 둬서 화면 디자인이 바뀌어도 마이크 로직은 그대로 둔다.
// 기본은 getUserMedia + MediaRecorder로 녹음해 /api/voice로 올리고, 맥의 Whisper가 변환한 글자를 입력창에 넣는다.
// 녹음을 못 하는 브라우저에서만 브라우저 받아쓰기(Web Speech)를 폴백으로 쓴다.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 인라인 style 속성은 CSP가 막으므로 모양은 VOICE_CSS 클래스로만 준다.
import { phoneText } from './phone-i18n'

export const VOICE_CSS = String.raw`
#voiceStatus{flex:none;display:flex;align-items:center;gap:8px;padding:6px 16px;font-size:var(--fs-foot);font-weight:600;line-height:1.4;color:var(--ink-2)}
#voiceStatus[hidden]{display:none}
#voiceStatus.rec{color:var(--bad)}
#voiceStatus.bad{color:var(--bad);align-items:flex-start}
#voiceStatus.ok{color:var(--ok)}
#mic[disabled]{opacity:.55}
.vset .vrow{display:flex;align-items:center;gap:10px;min-height:var(--tap);font-size:var(--fs-sub);font-weight:600;color:var(--ink)}
.vset .vrow input{width:22px;height:22px;flex:none;margin:0;accent-color:var(--acc)}
.vset .vrow .t{flex:1}
.vset .vnote{font-size:var(--fs-foot);color:var(--ink-3);line-height:1.5}
`

export const VOICE_JS = phoneText(String.raw`(function () {
  var MAX_MS = 60000
  var MIN_MS = 600
  var GUIDE = T('youCanAlsoDictateWith')
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition
  // 말을 마치면 바로 보내기(기본 켜짐). 끄면 예전처럼 입력창에 넣기만 한다
  var AUTO_KEY = 'maero.voiceAutoSend'
  function autoOn() { try { return localStorage.getItem(AUTO_KEY) !== '0' } catch (e) { return true } }
  function setAuto(on) { try { localStorage.setItem(AUTO_KEY, on ? '1' : '0') } catch (e) {} }

  function pickMime() {
    if (!window.MediaRecorder) return ''
    var c = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
    if (!MediaRecorder.isTypeSupported) return ''
    for (var i = 0; i < c.length; i++) if (MediaRecorder.isTypeSupported(c[i])) return c[i]
    return ''
  }
  function fmt(ms) {
    var s = Math.floor(ms / 1000)
    return Math.floor(s / 60) + ':' + (s % 60 < 10 ? '0' : '') + (s % 60)
  }
  function mediaError(e) {
    var n = e && e.name
    if (n === 'NotAllowedError' || n === 'PermissionDeniedError' || n === 'SecurityError') return window.MaeroApp ? T('microphoneAccessWasDeniedAllow') : T('microphoneAccessWasDeniedAllow2')
    if (n === 'NotFoundError' || n === 'OverconstrainedError') return T('couldntFindAMicrophone')
    if (n === 'NotReadableError' || n === 'AbortError') return T('cantUseTheMicrophoneCheck')
    return T('couldntTurnOnTheMicrophone', { v: n || T('unknownError') })
  }

  window.RideVoice = {
    autoSend: autoOn,
    setAutoSend: setAuto,
    /** 설정 시트 카드: 자동 전송 토글 */
    card: function () {
      var c = document.createElement('div')
      c.className = 'ucard flat vset'
      var l = document.createElement('label')
      l.className = 'vrow'
      var cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = autoOn()
      cb.onchange = function () { setAuto(cb.checked) }
      var t = document.createElement('span')
      t.className = 't'
      t.textContent = T('sendAsSoonAsI')
      l.appendChild(cb)
      l.appendChild(t)
      var p = document.createElement('p')
      p.className = 'vnote'
      p.textContent = T('whenYouStopTheMicrophone')
      c.appendChild(l)
      c.appendChild(p)
      return c
    },
    attach: function (o) {
      var mic = o.mic
      var input = o.input
      var submit = o.submit
      var state = 'idle'
      // 자동 전송 대기: 변환을 기다리는 동안 사용자가 입력창을 고치면 취소한다
      var auto = null
      // 녹음을 시작한 대화. 변환되는 동안 알림을 눌러 다른 대화로 옮겼으면 글자는 원래 대화의 입력창에 둔다
      var owner = null
      function moved() { return !!o.chat && o.chat() !== owner }
      input.addEventListener('input', function () {
        if (!auto || auto.off) return
        auto.off = true
        if (state === 'send') say(T('youEditedTheMessageBox'), '')
      })
      var bar = document.createElement('div')
      bar.id = 'voiceStatus'
      bar.setAttribute('role', 'status')
      bar.setAttribute('aria-live', 'polite')
      bar.hidden = true
      var form = input.form
      if (form && form.parentNode) form.parentNode.insertBefore(bar, form)
      var hideTimer = 0
      var stream = null, recorder = null, chunks = [], t0 = 0, tick = 0, mime = '', sr = null

      function say(text, kind, ms) {
        clearTimeout(hideTimer)
        bar.textContent = text || ''
        bar.className = kind || ''
        bar.hidden = !text
        if (text && ms) hideTimer = setTimeout(function () { bar.hidden = true }, ms)
      }
      function fail(msg) {
        setState('idle')
        say(msg + GUIDE, 'bad', 15000)
      }
      function setState(s) {
        state = s
        var on = s === 'rec' || s === 'sr'
        mic.setAttribute('aria-pressed', on ? 'true' : 'false')
        mic.setAttribute('aria-label', on ? T('finishDictation') : T('dictate'))
        mic.disabled = s === 'starting' || s === 'send'
      }
      function put(text) {
        var v = input.value
        input.value = v + (v && !/\s$/.test(v) ? ' ' : '') + text
        if (input.oninput) input.oninput()
        else input.dispatchEvent(new Event('input'))
      }
      function release() {
        clearInterval(tick)
        if (stream) stream.getTracks().forEach(function (t) { t.stop() })
        stream = null
      }

      function start() {
        owner = o.chat ? o.chat() : null
        say(T('checkingMicrophonePermission'), '')
        setState('starting')
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }).then(function (s) {
          stream = s
          mime = pickMime()
          try {
            recorder = mime ? new MediaRecorder(s, { mimeType: mime }) : new MediaRecorder(s)
          } catch (e) {
            release()
            return fail(T('couldntStartRecordingOnThis'))
          }
          chunks = []
          recorder.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data) }
          recorder.onerror = function () { release(); fail(T('somethingWentWrongWhileRecording')) }
          recorder.onstop = onStopped
          recorder.start()
          t0 = Date.now()
          setState('rec')
          tick = setInterval(function () {
            var el = Date.now() - t0
            say(T('recordingTapTheMicrophoneAgain', { fmt: fmt(el), fmt2: fmt(MAX_MS) }), 'rec')
            if (el >= MAX_MS) stop()
          }, 250)
          say(T('recording000TapThe', { fmt: fmt(MAX_MS) }), 'rec')
        }, function (e) { release(); fail(mediaError(e)) })
      }
      function stop() {
        if (recorder && recorder.state !== 'inactive') {
          clearInterval(tick)
          try { recorder.stop() } catch (e) { release(); fail(T('couldntFinishRecording')) }
        }
      }
      function onStopped() {
        var ms = Date.now() - t0
        var type = (recorder && recorder.mimeType) || mime || 'audio/mp4'
        release()
        recorder = null
        var blob = new Blob(chunks, { type: type })
        chunks = []
        if (ms < MIN_MS || blob.size < 1000) return fail(T('thatWasTooShortTap'))
        auto = submit && autoOn() ? { before: input.value, off: false } : null
        setState('send')
        say(T('convertingToTextOnThe'), '')
        var ctl = window.AbortController ? new AbortController() : null
        var to = setTimeout(function () { if (ctl) ctl.abort() }, 90000)
        fetch('/api/voice', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': type }, body: blob, signal: ctl ? ctl.signal : undefined }).then(function (r) {
          return r.json().then(function (j) { return { status: r.status, body: j } }, function () { return { status: r.status, body: {} } })
        }).then(function (r) {
          clearTimeout(to)
          var a = auto
          auto = null
          if (r.status === 200 && r.body && typeof r.body.text === 'string') {
            setState('idle')
            if (!r.body.text.trim()) return say(T('couldntMakeOutAnySpeech'), 'bad', 8000)
            if (moved()) { o.stray(owner, r.body.text.trim()); return say(T('whatYouSaidIsIn'), 'ok', 5000) }
            put(r.body.text.trim())
            // 변환 중에 입력창이 바뀌었으면(직접 고침) 보내지 않는다
            if (a && !a.off && input.value.indexOf(a.before) === 0) {
              say(T('sent3'), 'ok', 2500)
              return submit()
            }
            return say(T('addedCheckItThenSend'), 'ok', 4000)
          }
          if (r.status === 401) return fail(T('youveBeenSignedOutReopen'))
          if (r.status === 404) return fail(T('theMacAppDoesntSupport'))
          fail((r.body && r.body.message) || T('couldntConvertItError', { status: r.status }))
        }, function (e) {
          clearTimeout(to)
          auto = null
          fail(e && e.name === 'AbortError' ? T('conversionIsTakingTooLong') : T('cantReachTheMacCheck2'))
        })
      }

      // 폴백: 녹음을 못 하는 브라우저에서만 브라우저 받아쓰기
      function startSpeech() {
        var base = input.value
        owner = o.chat ? o.chat() : null
        sr = new SR()
        sr.lang = 'ko-KR'
        sr.interimResults = true
        sr.continuous = false
        var heard = false
        sr.onresult = function (e) {
          if (moved()) { if (sr) sr.stop(); return }
          var t = ''
          for (var i = 0; i < e.results.length; i++) t += e.results[i][0].transcript
          heard = true
          input.value = base + (base && t ? ' ' : '') + t
          if (input.oninput) input.oninput()
        }
        sr.onerror = function (e) {
          var c = e && e.error
          var msg = c === 'not-allowed' || c === 'service-not-allowed' ? T('speechRecognitionWasDeniedSiri') : c === 'no-speech' ? T('noSpeechWasHeard') : c === 'network' ? T('couldntReachTheSpeechRecognition') : T('speechRecognitionFailed', { v: c || T('unknown') })
          sr = null
          fail(msg)
        }
        sr.onend = function () {
          if (!sr) return
          sr = null
          setState('idle')
          say(heard ? '' : T('couldntMakeOutAnySpeech2', { GUIDE: GUIDE }), heard ? '' : 'bad', 8000)
        }
        try { sr.start() } catch (e) { sr = null; return fail(T('couldntStartSpeechRecognition')) }
        setState('sr')
        say(T('listeningGoAhead2'), 'rec')
      }

      mic.onclick = function () {
        if (state === 'rec') return stop()
        if (state === 'sr') { if (sr) sr.stop(); return }
        if (state !== 'idle') return
        var canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)
        if (!window.isSecureContext) return fail(T('browsersBlockTheMicrophoneOn'))
        if (canRecord) return start()
        if (SR) return startSpeech()
        fail(T('thisBrowserCantRecordAudio'))
      }
      document.addEventListener('visibilitychange', function () { if (document.hidden && state === 'rec') stop() })
    }
  }
})()
`)
