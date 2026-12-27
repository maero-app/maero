// 폰 입력칸의 Enter(/enter.js → window.RideEnter.bind): 외부 키보드 Enter·Cmd+Enter는 보내기, Shift·Option+Enter와 화면 키보드 Enter는 줄바꿈.
// 채팅(#input)이 쓴다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
// 두 키보드의 Enter는 이벤트가 똑같다(iOS 27.2 실측: 둘 다 code 'Enter', keyCode 13). 그래서 화면이 줄었는지(<html>의 .kb, mobile-ui.ts fit)로 가른다.
// 떠 있는 키보드처럼 화면이 안 줄 때는 글자 키의 code가 비었는지('Unidentified')를 보조로 본다. 화면 키보드일 수 있으면 줄바꿈으로 둔다(원치 않는 전송이 더 나쁘다).
// iOS 한글은 조합 이벤트 없이 지우고 다시 넣는 방식이라 Enter 때 글이 이미 완성돼 있다. 조합 이벤트가 오는 환경(맥·안드로이드 브라우저)은 아래에서 따로 다룬다.

export const ENTER_JS = String.raw`(function () {
  'use strict'
  // 한글은 Enter가 후보 고르기가 아니라 글자 끝내기라서 바로 보내도 된다. 일본어·중국어 조합은 입력기에 맡긴다
  var HANGUL = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]$/
  // always: 한 줄 칸(이름 바꾸기). 줄바꿈이 없으니 화면 키보드의 Enter로도 저장한다
  function bind(t, submit, always) {
    var composing = false, last = '', wait = false, swallow = false, soft = false, timer = 0
    function fire() {
      if (!wait) return
      wait = false
      clearTimeout(timer)
      submit()
    }
    t.addEventListener('compositionstart', function () { composing = true; last = '' })
    t.addEventListener('compositionupdate', function (e) { last = e.data || '' })
    t.addEventListener('compositionend', function (e) {
      composing = false
      last = e.data || last
      // 조합 글자가 칸에 들어간 뒤에 보낸다
      if (wait) { clearTimeout(timer); timer = setTimeout(fire, 0) }
    })
    t.addEventListener('keydown', function (e) {
      var enter = e.key === 'Enter' || e.keyCode === 13 || e.code === 'Enter' || e.code === 'NumpadEnter'
      swallow = false
      var kb = document.documentElement.classList.contains('kb')
      if (e.key && e.key.length === 1) soft = !kb && (!e.code || e.code === 'Unidentified')
      if (!enter || e.shiftKey || e.altKey) return
      var screen = soft || !e.code || e.code === 'Unidentified' || kb
      if (screen && !always && !e.metaKey && !e.ctrlKey) return
      var ime = composing || e.isComposing || e.keyCode === 229
      if (ime && !HANGUL.test(last)) return
      e.preventDefault()
      swallow = true
      // 길게 누르면 반복해서 온다: 줄도 넣지 않고 다시 보내지도 않는다
      if (e.repeat || wait) return
      wait = true
      if (!ime) { fire(); return }
      // compositionend가 먼저 왔거나 아예 오지 않는 경우까지 한 번만 보낸다
      timer = setTimeout(fire, composing ? 120 : 0)
    })
    // 조합 중 Enter는 preventDefault와 상관없이 줄이 들어올 수 있다
    t.addEventListener('beforeinput', function (e) {
      if (swallow && (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph')) e.preventDefault()
    })
    t.addEventListener('keyup', function () { swallow = false })
    t.addEventListener('blur', function () { swallow = false; soft = false })
  }
  window.RideEnter = { bind: bind }
})()
`
