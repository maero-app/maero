// 폰 화면의 첨부 클라이언트(/attach.js). mobile-ui.ts와 따로 둬서 화면 디자인이 바뀌어도 업로드 로직은 그대로 둔다.
// 흐름: 파일 선택 → (이미지는 canvas로 shared imageLimit(장수)에 맞춰 줄임. 여러 장이면 더 작게, 한 장씩 차례로) → 파일 하나씩 POST /api/attach → 칩(썸네일·진행률·오류) → 보내기 때 id 목록만 chat.send로.
// String.raw 안이므로 백틱과 ${ 를 쓰지 않는다. 인라인 style 속성은 CSP가 막으므로 모양은 ATTACH_CSS 클래스로만 준다 (미리보기는 data: URL만 쓴다).

import { MAX_ATTACHMENTS, imageLimit } from '@shared/attachments'
import { phoneText } from './phone-i18n'

// 이미지 만들기는 부르는 쪽이 extras로 넘긴다 (메뉴를 열 때마다 보일지·켜졌는지 묻는다).

/** 장수별 한 장 한도 (0번은 안 쓴다). shared/attachments.ts의 imageLimit을 표로 넘긴다 */
const LIMITS = Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, n) => imageLimit(n))

export const ATTACH_CSS = String.raw`
#attachBtn[aria-expanded=true],.bt-f .btn[aria-expanded=true]{background:var(--acc-soft);border-color:var(--acc);color:var(--acc-text)}
#attachBtn[disabled]{opacity:.55}
.att-tray{flex:none;display:flex;gap:8px;overflow-x:auto;padding:8px 10px 2px;-webkit-overflow-scrolling:touch;background:var(--bg)}
.att-tray[hidden]{display:none}
.att{flex:none;position:relative;display:flex;align-items:center;gap:8px;min-height:64px;max-width:240px;padding:4px 4px 4px 4px;border-radius:var(--r-m);background:var(--surface);border:1px solid var(--line)}
.att.att-bad{border-color:var(--bad);background:var(--bad-soft)}
.att .th{flex:none;width:56px;height:56px;border-radius:var(--r-s);background:var(--raise);display:grid;place-items:center;overflow:hidden;color:var(--ink-2)}
.att .th img{width:100%;height:100%;object-fit:cover;display:block}
.att .meta{min-width:0;display:flex;flex-direction:column;gap:2px;font-size:var(--fs-foot);line-height:1.3;color:var(--ink-2)}
.att .meta b{color:var(--ink);font-size:var(--fs-foot);font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:150px}
.att.att-bad .meta{color:var(--bad);font-weight:600;white-space:normal;max-width:130px}
.att progress{width:100%;height:6px;border:0;border-radius:3px;overflow:hidden;background:var(--line);accent-color:var(--acc)}
.att progress::-webkit-progress-bar{background:var(--line)}
.att progress::-webkit-progress-value{background:var(--acc)}
.att .rm{flex:none;width:var(--tap);height:var(--tap);display:grid;place-items:center;border:0;background:transparent;color:var(--ink-2);border-radius:50%;padding:0}
.att .rm:active{background:var(--acc-soft)}
.att-cnt{flex:none;align-self:center;font-size:var(--fs-cap);font-weight:700;color:var(--ink-2);padding:0 6px}
.att-menu{flex:none;display:flex;flex-direction:column;gap:2px;margin:6px 10px 0;padding:6px;border-radius:var(--r-m);background:var(--surface);border:1px solid var(--line);box-shadow:var(--shadow)}
.att-menu[hidden]{display:none}
.att-menu button{min-height:48px;display:flex;align-items:center;gap:12px;padding:0 12px;border:0;background:transparent;border-radius:var(--r-s);font-size:var(--fs-callout);font-weight:600;color:var(--ink);text-align:left}
.att-menu button:active{background:var(--acc-soft)}
.att-menu button[hidden],.att-menu .sep[hidden]{display:none}
.att-menu button[aria-checked=true]{background:var(--acc-soft);color:var(--acc-text)}
.att-menu .sep{height:1px;flex:none;margin:4px 6px;background:var(--line)}
.att-menu .lim{font-size:var(--fs-foot);color:var(--ink-2);padding:4px 12px 6px}
.att-menu .lim.warn{color:var(--warn);font-weight:600}
.att-menu .lim[hidden]{display:none}
.m-atts{display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px;justify-content:flex-end;max-width:86%;align-self:flex-end}
.m-atts+.msg.user{margin-top:-2px}
.m-img{display:block;width:132px;height:132px;border-radius:var(--r-m);object-fit:cover;background:var(--raise);border:1px solid var(--line)}
.m-file{display:inline-flex;align-items:center;gap:8px;min-height:var(--tap);max-width:100%;padding:0 12px;border-radius:var(--r-m);background:var(--surface);border:1px solid var(--line);font-size:var(--fs-foot);font-weight:600;color:var(--ink)}
.m-file span.n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px}
.m-file span.s{color:var(--ink-2);font-weight:500}
`

export const ATTACH_JS = phoneText(String.raw`(function () {
  var MAX_N = __MAX__
  var LIMITS = __LIMITS__
  var MAX_FILE = 25 * 1024 * 1024
  var MAX_TOTAL = 50 * 1024 * 1024
  var BLOCKED = /\.(exe|msi|bat|cmd|com|scr|sh|command|app|dmg|pkg|jar|vbs|ps1|apk|ipa|dylib|so|bin|workflow|terminal)$/i
  var LIMIT = T('upTo25MbEach', { MAXN: MAX_N })

  function fmtSize(n) {
    if (n < 1024) return n + ' B'
    if (n < 1048576) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB'
    return (n / 1048576).toFixed(1) + ' MB'
  }
  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  function ic(n) {
    var s = el('span', 'icw')
    s.setAttribute('aria-hidden', 'true')
    s.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><use href="#i-' + String(n).replace(/[^a-z-]/g, '') + '"></use></svg>'
    return s
  }
  function errMsg(r) {
    try { var j = JSON.parse(r.responseText); if (j && j.message) return j.message } catch (e) {}
    if (r.status === 401) return T('youveBeenSignedOutReload')
    if (r.status === 413) return T('thisFileIsTooLarge')
    if (r.status === 0) return T('uploadFailedBecauseTheConnection')
    return T('couldntUpload', { status: r.status })
  }

  // 이미지를 비트맵으로: 먼저 createImageBitmap, 안 되면 data URL + Image (CSP가 blob:을 막는다)
  function loadBitmap(file) {
    if (window.createImageBitmap) {
      return createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return viaImage(file) })
    }
    return viaImage(file)
  }
  function viaImage(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader()
      fr.onerror = function () { reject(new Error('read')) }
      fr.onload = function () {
        var im = new Image()
        im.onload = function () { resolve(im) }
        im.onerror = function () { reject(new Error('decode')) }
        im.src = fr.result
      }
      fr.readAsDataURL(file)
    })
  }
  function drawTo(bmp, w, h) {
    var c = document.createElement('canvas')
    c.width = w
    c.height = h
    var x = c.getContext('2d')
    x.fillStyle = '#fff'
    x.fillRect(0, 0, w, h)
    x.drawImage(bmp, 0, 0, w, h)
    return c
  }
  function toBlob(c, q) {
    return new Promise(function (resolve) { c.toBlob(resolve, 'image/jpeg', q) })
  }
  var PASS = /^image\/(jpeg|png|webp)$/
  /** 이미지: 한도(lim) 안의 jpeg/png/webp는 그대로, 그 밖(큰 사진·HEIC 등)은 JPEG 0.85로 다시 만든다. 미리보기도 같이 만든다 */
  function prepImage(file, lim) {
    return loadBitmap(file).then(function (bmp) {
      var w = bmp.width, h = bmp.height
      var long = Math.max(w, h)
      var k = Math.min(1, lim.edge / long)
      var ts = Math.min(1, 112 / long)
      var th = drawTo(bmp, Math.max(1, Math.round(w * ts)), Math.max(1, Math.round(h * ts)))
      var thumb = th.toDataURL('image/jpeg', 0.7)
      if (PASS.test(file.type) && k === 1 && file.size <= lim.bytes) { if (bmp.close) bmp.close(); return { blob: file, name: file.name, mime: file.type, thumb: thumb } }
      var base = (file.name || 'photo').replace(/\.[^.]*$/, '') || 'photo'
      var c = drawTo(bmp, Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)))
      if (bmp.close) bmp.close()
      return toBlob(c, 0.85).then(function (b) {
        if (!b) throw new Error('encode')
        if (b.size > lim.bytes) return toBlob(c, 0.7).then(function (b2) { return { blob: b2 || b, name: base + '.jpg', mime: 'image/jpeg', thumb: thumb } })
        return { blob: b, name: base + '.jpg', mime: 'image/jpeg', thumb: thumb }
      })
    })
  }

  function pad(n) { return (n < 10 ? '0' : '') + n }
  /** clipboardData에서 파일을 꺼낸다 (files가 비면 items). 스크린샷처럼 이름이 image.png면 시각·순번 이름을 붙인다 */
  function pastedFiles(dt) {
    if (!dt) return []
    var files = Array.prototype.slice.call(dt.files || [])
    if (!files.length) {
      Array.prototype.forEach.call(dt.items || [], function (it) { if (it.kind === 'file') { var f = it.getAsFile(); if (f) files.push(f) } })
    }
    var d = new Date()
    var t = '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds())
    return files.map(function (f, i) {
      if (f.name && !/^image\.\w+$/i.test(f.name)) return f
      var m = /^image\/(png|jpeg|gif|webp)$/.exec(f.type)
      var ext = m ? m[1].replace('jpeg', 'jpg') : 'png'
      try { return new File([f], T('pastedImage', { v: t, v2: i ? '-' + (i + 1) : '', ext: ext }), { type: f.type }) } catch (e) { return f }
    })
  }

  // 큰 사진 여러 장을 한꺼번에 펼치면 폰 메모리가 모자라므로 한 장씩 처리한다
  var line = Promise.resolve()
  function inLine(fn) { var p = line.then(fn); line = p.catch(function () {}); return p }

  window.RideAttach = {
    bitmap: loadBitmap,
    draw: drawTo,
    jpeg: toBlob,
    attach: function (o) {
      var drafts = []
      var seq = 0
      // extra: 한 화면에 두 번째로 붙일 때 (여러 개 만들기 시트). id가 겹치지 않게 클래스만 준다
      var tray = el('div', 'att-tray')
      if (!o.extra) tray.id = 'attachTray'
      tray.hidden = true
      tray.setAttribute('role', 'list')
      tray.setAttribute('aria-label', T('attachedFiles'))
      var menu = el('div', 'att-menu')
      if (!o.extra) menu.id = 'attachMenu'
      menu.hidden = true
      menu.setAttribute('role', 'menu')
      var form = o.form
      if (form && form.parentNode) { form.parentNode.insertBefore(menu, form); form.parentNode.insertBefore(tray, menu) }

      function mkInput(accept, capture) {
        var i = document.createElement('input')
        i.type = 'file'
        i.hidden = true
        if (accept) i.accept = accept
        if (capture) i.setAttribute('capture', 'environment')
        if (!capture) i.multiple = true
        i.tabIndex = -1
        i.onchange = function () { var f = Array.prototype.slice.call(i.files || []); i.value = ''; add(f) }
        document.body.appendChild(i)
        return i
      }
      var inLib = mkInput('image/*')
      var inCam = mkInput('image/*', true)
      var inFile = mkInput('')
      function item(icon, label, input) {
        var b = el('button')
        b.type = 'button'
        b.setAttribute('role', 'menuitem')
        b.appendChild(ic(icon))
        b.appendChild(el('span', '', label))
        b.onclick = function () { closeMenu(); if (typeof input === 'function') input(); else input.click() }
        menu.appendChild(b)
        return b
      }
      item('image', T('photoLibrary'), inLib)
      item('camera', T('takePhoto'), inCam)
      item('file', T('chooseFile'), inFile)
      // extras: [{ icon, label, show(), on(), fn }]
      var extras = (o.extras || []).map(function (x) { return { x: x, b: item(x.icon, x.label, x.fn) } })
      if (extras.length) menu.insertBefore(el('div', 'sep'), extras[0].b)
      menu.appendChild(el('div', 'lim', LIMIT))
      var agnote = el('div', 'lim warn')
      agnote.hidden = true
      menu.appendChild(agnote)

      function openMenu() { var nt = o.note ? o.note(o.chat()) : ''; agnote.textContent = nt; agnote.hidden = !nt; var any = false; extras.forEach(function (e) { e.b.hidden = !e.x.show(); any = any || !e.b.hidden; e.b.setAttribute('role', 'menuitemcheckbox'); e.b.setAttribute('aria-checked', e.x.on() ? 'true' : 'false') }); if (extras.length) extras[0].b.previousSibling.hidden = !any; menu.hidden = false; o.btn.setAttribute('aria-expanded', 'true') }
      function closeMenu() { menu.hidden = true; o.btn.setAttribute('aria-expanded', 'false') }
      o.btn.setAttribute('aria-haspopup', 'menu')
      o.btn.setAttribute('aria-expanded', 'false')
      o.btn.onclick = function () {
        if (!menu.hidden) return closeMenu()
        openMenu()
        var first = menu.querySelector('button')
        if (first) first.focus()
      }
      document.addEventListener('click', function (e) { if (!menu.hidden && !menu.contains(e.target) && !o.btn.contains(e.target)) closeMenu() })
      menu.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); closeMenu(); o.btn.focus() } })

      // 입력칸에 붙여넣은 이미지·파일(길게 눌러 붙여넣기, 키보드 붙여넣기)도 같은 업로드 경로로 올린다. 글자만 있으면 그대로 둔다
      var pasteAt = o.paste || form
      if (pasteAt) pasteAt.addEventListener('paste', function (e) {
        var files = pastedFiles(e.clipboardData)
        if (!files.length) return
        e.preventDefault()
        add(files)
      })

      function mine() { return drafts.filter(function (d) { return d.chat === o.chat() }) }
      function total() { return mine().reduce(function (s, d) { return s + (d.status === 'err' ? 0 : d.size) }, 0) }

      function add(files) {
        var chat = o.chat()
        if (!chat || !files.length) return
        var limit = LIMITS[Math.min(MAX_N, mine().filter(function (d) { return d.status !== 'err' && d.kind === 'image' }).length + files.filter(function (f) { return /^image\//.test(f.type) }).length)]
        files.forEach(function (f) {
          if (mine().filter(function (d) { return d.status !== 'err' }).length >= MAX_N) return o.toast(T('youCanAttachUpTo2', { MAXN: MAX_N, name: f.name }), true)
          var d = { key: ++seq, chat: chat, name: f.name || T('file'), size: f.size, kind: /^image\//.test(f.type) ? 'image' : 'file', thumb: '', status: 'prep', pct: 0, id: '', msg: '', xhr: null }
          drafts.push(d)
          if (BLOCKED.test(d.name)) return fail(d, T('thisFileTypeCantBe'))
          if (d.kind === 'file' && f.size > MAX_FILE) return fail(d, T('thisFileIsTooLarge2'))
          render()
          var p = d.kind === 'image' && f.type !== 'image/gif'
            ? inLine(function () { if (drafts.indexOf(d) < 0) throw new Error('gone'); return prepImage(f, limit) }).catch(function () { throw new Error(/heic|heif/i.test(f.type + f.name) ? T('couldntReadThisPhotoFormat2') : T('couldntReadTheImage')) })
            : Promise.resolve({ blob: f, name: f.name || T('file'), mime: f.type || 'application/octet-stream', thumb: '' })
          p.then(function (r) {
            if (drafts.indexOf(d) < 0) return
            d.name = r.name
            d.size = r.blob.size
            d.thumb = r.thumb
            if (r.blob.size > MAX_FILE) return fail(d, T('thisFileIsTooLarge2'))
            if (total() > MAX_TOTAL) return fail(d, T('attachmentsAreTooLargeMax'))
            upload(d, r)
          }, function (e) { if (drafts.indexOf(d) >= 0) fail(d, e.message) })
        })
        render()
      }
      function drop(d) { fetch('/api/attach?chat=' + encodeURIComponent(d.chat) + '&id=' + encodeURIComponent(d.id), { method: 'DELETE' }).catch(function () {}) }
      function fail(d, msg) {
        d.status = 'err'
        d.msg = msg
        render()
        o.toast(d.name + ': ' + msg, true)
      }
      function upload(d, r) {
        d.status = 'up'
        var x = new XMLHttpRequest()
        d.xhr = x
        x.open('POST', '/api/attach?chat=' + encodeURIComponent(d.chat) + '&name=' + encodeURIComponent(r.name))
        x.setRequestHeader('Content-Type', r.mime || 'application/octet-stream')
        x.upload.onprogress = function (e) { if (e.lengthComputable) { d.pct = e.loaded / e.total; render() } }
        x.onload = function () {
          d.xhr = null
          if (x.status === 200) {
            try { d.id = JSON.parse(x.responseText).attachment.id } catch (e) { return fail(d, T('couldntUpload2')) }
            d.status = 'done'
            d.pct = 1
            render()
          } else fail(d, errMsg(x))
        }
        x.onerror = function () { d.xhr = null; fail(d, T('uploadFailedBecauseTheConnection')) }
        x.onabort = function () { d.xhr = null }
        x.send(r.blob)
      }
      function remove(d) {
        var i = drafts.indexOf(d)
        if (i >= 0) drafts.splice(i, 1)
        if (d.xhr) d.xhr.abort()
        // 서버에 올라간 임시 파일도 바로 지운다 (실패해도 일정 시간 뒤 서버가 정리한다)
        if (d.id) drop(d)
        render()
        o.onChange()
      }

      function chip(d) {
        var c = el('div', 'att' + (d.status === 'err' ? ' att-bad' : ''))
        c.setAttribute('role', 'listitem')
        var th = el('span', 'th')
        if (d.thumb) {
          var im = document.createElement('img')
          im.src = d.thumb
          im.alt = ''
          th.appendChild(im)
        } else th.appendChild(ic(d.status === 'err' ? 'alert' : d.kind === 'image' ? 'image' : 'file'))
        c.appendChild(th)
        var m = el('span', 'meta')
        if (d.status === 'err') m.appendChild(el('span', '', d.msg))
        else {
          m.appendChild(el('b', '', d.name))
          if (d.status === 'done') m.appendChild(el('span', '', fmtSize(d.size)))
          else {
            var pr = document.createElement('progress')
            pr.max = 1
            if (d.status === 'up') pr.value = d.pct
            pr.setAttribute('aria-label', d.name + (d.status === 'up' ? T('uploading2', { n: Math.round(d.pct * 100) }) : T('preparing')))
            m.appendChild(pr)
          }
        }
        c.appendChild(m)
        var b = el('button', 'rm')
        b.type = 'button'
        b.setAttribute('aria-label', T('remove', { name: d.name }))
        b.appendChild(ic('x'))
        b.onclick = function () { remove(d) }
        c.appendChild(b)
        return c
      }
      function render() {
        var l = mine()
        tray.textContent = ''
        tray.hidden = !l.length
        l.forEach(function (d) { tray.appendChild(chip(d)) })
        if (l.length) {
          var n = el('span', 'att-cnt', l.filter(function (d) { return d.status !== 'err' }).length + '/' + MAX_N)
          if (!o.extra) n.id = 'attachCnt'
          n.setAttribute('aria-label', T('attached', { textContent: n.textContent }))
          tray.appendChild(n)
        }
        o.onChange()
      }

      return {
        /** 보낼 수 있는 업로드 id (이 대화의 완료분) */
        ids: function () { return mine().filter(function (d) { return d.status === 'done' }).map(function (d) { return d.id }) },
        /** 올리는 중이거나 준비 중인 파일이 있으면 true (보내기를 막는다) */
        busy: function () { return mine().some(function (d) { return d.status === 'prep' || d.status === 'up' }) },
        count: function () { return mine().filter(function (d) { return d.status === 'done' }).length },
        /** 보낸 뒤 칩만 비운다 (서버는 이미 id를 소비했다) */
        clear: function () { drafts = drafts.filter(function (d) { return d.chat !== o.chat() }); render() },
        refresh: function () { closeMenu(); render() },
        setDisabled: function (v) { o.btn.disabled = !!v }
      }
    }
  }
})()
`, { MAX: String(MAX_ATTACHMENTS), LIMITS: JSON.stringify(LIMITS) })
