// 폰 저장소(/snippets.js → window.RideSnippets). 이름은 "저장소" 하나로 부르고 안에 "프롬프트"·"규칙" 탭이 있다: 프롬프트·규칙을 이름 붙여 저장하고, 누르면 복사(RideCopy.copy)·입력창에 넣기·채팅 규칙에 가져오기.
// 데이터는 맥의 데이터 폴더 snippets.json (RPC snippets.*, 검사는 main의 SnippetStore). String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
// 사용자 글은 textContent로만 그린다. 시트는 #snipsheet(채팅 규칙 시트 위에 겹칠 수 있게 z-index가 더 높다)를 스스로 만든다.
// mergeRules는 shared/snippets.ts의 ES5 거울이고 tests/unit/snippets.test.ts가 같은 결과를 내는지 비교한다.
import { phoneText } from './phone-i18n'

export const SNIPPETS_CSS = String.raw`
#snipsheet{position:fixed;inset:0;z-index:21;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#snipsheet .sheet{min-height:min(50dvh,calc(var(--vh,100dvh) - var(--sat) - 8px))}
.snp-seg{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;border-radius:var(--pill);background:var(--raise)}
.snp-seg button{min-height:var(--tap);border:0;border-radius:var(--pill);background:transparent;color:var(--ink-2);font:700 var(--fs-sub)/1 var(--sans)}
.snp-seg button[aria-selected=true]{background:var(--acc-soft);color:var(--acc-text);box-shadow:inset 0 0 0 1.5px var(--acc)}
.snp-add{display:flex;align-items:center;justify-content:center;gap:6px;min-height:48px;border-radius:var(--r-m);border:1px dashed var(--line);background:transparent;color:var(--acc-text);font:700 var(--fs-sub)/1 var(--sans)}
.snp-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;min-height:0;flex:1 1 auto}
.snp-item{flex:none}
.snp-item{border:1px solid var(--line);border-radius:var(--r-m);background:var(--bg)}
.snp-body{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--ink);padding:12px 14px 6px;font:inherit}
.snp-body:active{background:var(--acc-soft);border-radius:var(--r-m) var(--r-m) 0 0}
.snp-name{display:flex;align-items:center;gap:6px;font-weight:800;font-size:var(--fs-callout)}
.snp-name .t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.snp-name .ok{color:var(--ok);font-size:var(--fs-foot);font-weight:700;flex:none}
.snp-prev{margin-top:2px;font-size:var(--fs-sub);color:var(--ink-2);white-space:pre-wrap;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.snp-acts{display:flex;flex-wrap:wrap;gap:2px;padding:0 6px 4px}
.snp-acts button{min-width:var(--tap);min-height:var(--tap);display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:0 8px;border:0;background:transparent;border-radius:var(--r-s);color:var(--ink-2);font:600 var(--fs-foot)/1 var(--sans)}
.snp-acts button:active{background:var(--acc-soft)}
.snp-acts button .ic{width:18px;height:18px}
.snp-acts .pri{color:var(--acc-text)}
.snp-acts .del{margin-left:auto;color:var(--bad)}
.snp-empty{padding:28px 8px;text-align:center;color:var(--ink-2);font-size:var(--fs-sub)}
.snp-note{font-size:var(--fs-foot);color:var(--ink-2);line-height:1.5}
.snp-f{display:flex;flex-direction:column;gap:6px}
.snp-f label{font-size:var(--fs-sub);font-weight:700;color:var(--ink-2)}
.snp-f input,.snp-f textarea{width:100%;border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--bg);color:var(--ink);font:inherit;font-size:var(--fs-input);line-height:1.5;padding:10px 12px}
.snp-f textarea{resize:none}
.snp-cnt{font-size:var(--fs-foot);color:var(--ink-2)}.snp-cnt.bad{color:var(--bad);font-weight:700}
.snp-row{display:flex;gap:10px}
.snp-sub{font-size:var(--fs-sub);color:var(--ink-2);margin-top:calc(-1 * var(--s2))}
.snp-row button{flex:1;min-height:48px;border-radius:var(--r-m);border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);font-weight:700}
.snp-row .save{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.snp-row button:disabled{opacity:.5}
.snp-store{display:flex;gap:8px}
.snp-store button{flex:1;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:44px;border-radius:var(--r-m);border:1px solid var(--line);background:var(--raise);color:var(--ink);font:600 var(--fs-sub)/1 var(--sans)}
.snp-store button .ic{width:18px;height:18px}
.snp-store button:disabled{opacity:.5}
`

export const SNIPPETS_JS = phoneText(String.raw`(function () {
  'use strict'
  var TEXT_MAX = 10000, NAME_MAX = 60, RULES_MAX = 10000
  var LABEL = { prompt: T('prompt'), rule: T('rule') }
  var NOTE = T('dontSaveSecretsSuchAs')
  var deps = { rpc: null, toast: function () {} }
  var st = { box: null, opts: null, kind: 'prompt', list: [], edit: null, copied: null, opener: null }

  // shared/snippets.ts mergeRules의 거울: 결과가 상한을 넘으면 null
  function mergeRules(current, add, mode) {
    var cur = String(current || '').trim()
    var a = String(add || '').trim()
    var next = mode === 'replace' || !cur ? a : cur + '\n\n' + a
    return next.length > RULES_MAX ? null : next
  }
  function defaultName(text) {
    var line = (String(text || '').trim().split('\n')[0] || '').trim()
    return line.length > 30 ? line.slice(0, 29) + '…' : line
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
  function btn(cls, icon, label, aria) {
    var b = el('button', cls)
    b.type = 'button'
    if (icon) b.appendChild(ic(icon))
    if (label) b.appendChild(el('span', '', label))
    if (aria) b.setAttribute('aria-label', aria)
    return b
  }
  function box() {
    if (!st.box) {
      st.box = document.createElement('div')
      st.box.id = 'snipsheet'
      st.box.hidden = true
      document.body.appendChild(st.box)
      st.box.onclick = function (e) { if (e.target === st.box) close() }
      // 채팅 규칙 시트 위에 열렸을 때 Esc는 이 시트만 닫는다 (캡처 단계에서 먼저 받는다)
      // 지우기 확인 시트가 위에 떠 있으면 Esc는 그 시트의 것이다
      window.addEventListener('keydown', function (e) {
        var cf = document.getElementById('confirmsheet')
        if (e.key === 'Escape' && st.box && !st.box.hidden && (!cf || cf.hidden)) { e.stopPropagation(); if (st.edit && !st.opts.draft) { st.edit = null; render() } else close() }
      }, true)
    }
    return st.box
  }

  function load() {
    if (!deps.rpc) return Promise.resolve()
    return deps.rpc('snippets.list').then(function (l) { st.list = Array.isArray(l) ? l : []; if (st.box && !st.box.hidden && !st.edit) render() }, function (err) { deps.toast(T('couldntLoadTheLibrary', { message: err.message }), true) })
  }
  function touch(s) { if (deps.rpc) deps.rpc('snippets.touch', [s.id]).catch(function () {}) }

  function close() {
    var b = box()
    b.hidden = true
    b.textContent = ''
    st.edit = null
    var back = st.opts && st.opts.parent
    var o = st.opener
    st.opener = null
    if (back) back.show()
    if (o && o.focus) o.focus()
  }

  // opts: { kind, onInsert(text), onPick(text, mode), draft: {kind, name, text} }
  function open(opts) {
    st.opts = opts || {}
    st.kind = st.opts.onPick ? 'rule' : (st.opts.draft ? st.opts.draft.kind : (st.opts.kind || 'prompt'))
    st.edit = st.opts.draft ? { kind: st.opts.draft.kind, name: st.opts.draft.name || '', text: st.opts.draft.text || '' } : null
    st.opener = document.activeElement
    if (st.opts.parent) st.opts.parent.hide()
    box().hidden = false
    render()
    load()
  }

  // 채팅 규칙 시트에서 왔으면 왼쪽에 뒤로 화살표(같은 자리에서 화면이 바뀐 것처럼), 아니면 오른쪽 닫기
  function header(sh, title, back) {
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd')
    if (back) { var bk = btn('icon-btn', 'chevron-left', '', back.label); bk.onclick = back.fn; hd.appendChild(bk) }
    hd.appendChild(el('h2', '', title))
    var x = btn('icon-btn close', 'x', '', T('close'))
    x.onclick = close
    hd.appendChild(x)
    sh.appendChild(hd)
    return hd
  }

  function render() {
    var b = box()
    b.textContent = ''
    var sh = el('div', 'sheet')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true')
    b.appendChild(sh)
    if (st.edit) return renderEdit(sh)
    var title = T('library')
    sh.setAttribute('aria-label', st.opts.onPick ? T('libraryChooseARuleFor') : title)
    header(sh, title, st.opts.parent ? { label: T('backToChatRules'), fn: close } : null)
    if (st.opts.onPick) sh.appendChild(el('p', 'snp-sub', T('chooseARuleToAdd')))
    if (!st.opts.onPick) {
      var seg = el('div', 'snp-seg')
      seg.setAttribute('role', 'tablist')
      ;['prompt', 'rule'].forEach(function (k) {
        var t = el('button', '', LABEL[k])
        t.type = 'button'
        t.setAttribute('role', 'tab')
        t.setAttribute('aria-selected', st.kind === k ? 'true' : 'false')
        t.onclick = function () { st.kind = k; render() }
        seg.appendChild(t)
      })
      sh.appendChild(seg)
    }
    var add = btn('snp-add', 'plus', T('newWord2', { v: LABEL[st.kind] }))
    add.onclick = function () { st.edit = { kind: st.kind, name: '', text: '' }; render() }
    sh.appendChild(add)
    var shown = st.list.filter(function (s) { return s.kind === st.kind })
    if (!shown.length) {
      sh.appendChild(el('p', 'snp-empty', T('nothingSavedYet', { v: LABEL[st.kind], v2: st.kind === 'rule' ? T('youCanAlsoAddOne') : T('savePromptsYouUseOften') })))
    } else {
      var ul = el('ul', 'snp-list')
      ul.setAttribute('aria-label', T('listRecentlyUsedFirst', { v: LABEL[st.kind] }))
      shown.forEach(function (s) { ul.appendChild(item(s)) })
      sh.appendChild(ul)
    }
    sh.appendChild(el('p', 'snp-note', NOTE))
  }

  function copy(s) {
    var c = window.RideCopy
    if (!c) { deps.toast(T('couldntCopy'), true); return }
    c.copy(s.text).then(function (ok) {
      if (!ok) { deps.toast(T('couldntCopyTouchAndHold3'), true); return }
      touch(s)
      st.copied = s.id
      deps.toast(T('copiedPasteItIntoThe', { name: s.name }), false, 2200)
      render()
      setTimeout(function () { if (st.copied === s.id) { st.copied = null; if (st.box && !st.box.hidden && !st.edit) render() } }, 1500)
    })
  }

  function item(s) {
    var li = el('li', 'snp-item')
    var body = el('button', 'snp-body')
    body.type = 'button'
    var nm = el('span', 'snp-name')
    nm.appendChild(el('span', 't', s.name))
    if (st.copied === s.id) nm.appendChild(el('span', 'ok', T('copied')))
    body.appendChild(nm)
    body.appendChild(el('span', 'snp-prev', s.text))
    body.setAttribute('aria-label', s.name + (st.opts.onPick ? T('tapToAddAfterThe') : T('tapToCopy')))
    body.onclick = function () { if (st.opts.onPick) pick(s, 'append'); else copy(s) }
    li.appendChild(body)
    var acts = el('div', 'snp-acts')
    if (st.opts.onPick) {
      var ap = btn('pri', 'append', T('add')); ap.onclick = function () { pick(s, 'append') }
      var rp = btn('', 'replace', T('replace')); rp.onclick = function () { pick(s, 'replace') }
      acts.appendChild(ap); acts.appendChild(rp)
    } else {
      var cp = btn('pri', st.copied === s.id ? 'check' : 'copy', T('copy')); cp.onclick = function () { copy(s) }
      acts.appendChild(cp)
      if (s.kind === 'prompt' && st.opts.onInsert) {
        var ins = btn('', 'reuse', T('putInTheMessageBox'))
        ins.onclick = function () { touch(s); var f = st.opts.onInsert; close(); f(s.text) }
        acts.appendChild(ins)
      }
    }
    var ed = btn('', 'pencil', '', T('edit4', { name: s.name })); ed.onclick = function () { st.edit = { id: s.id, kind: s.kind, name: s.name, text: s.text }; render() }
    var del = btn('del', 'trash', '', T('deleteWord6', { name: s.name })); del.onclick = function () { remove(s) }
    acts.appendChild(ed); acts.appendChild(del)
    li.appendChild(acts)
    return li
  }

  function pick(s, mode) {
    touch(s)
    var f = st.opts.onPick
    if (f(s.text, mode) !== false) close()
  }

  function remove(s) {
    var go = function () { removeNow(s) }
    if (window.RideConfirm) window.RideConfirm({ title: T('deleteWord7', { name: s.name }), body: [T('itemsDeletedFromTheLibrary')], ok: T('deleteWord8'), danger: true, onOk: go })
    else if (confirm(T('deleteFromTheLibraryThis', { name: s.name }))) go()
  }
  function removeNow(s) {
    deps.rpc('snippets.remove', [s.id]).then(function () {
      st.list = st.list.filter(function (x) { return x.id !== s.id })
      deps.toast(T('deletedFromTheLibrary'))
      render()
    }, function (err) { deps.toast(T('couldntDeleteIt2', { message: err.message }), true) })
  }

  function renderEdit(sh) {
    var e = st.edit
    var title = (e.id ? T('edit5', { v: LABEL[e.kind] }) : T('newWord2', { v: LABEL[e.kind] }))
    sh.setAttribute('aria-label', T('library2', { title: title }))
    var fromList = !(st.opts.draft && !e.id)
    header(sh, title, fromList ? { label: T('backToTheLibrary'), fn: function () { st.edit = null; render() } } : st.opts.parent ? { label: T('backToChatRules'), fn: close } : null)
    var f1 = el('div', 'snp-f')
    var l1 = el('label', '', T('name')); l1.setAttribute('for', 'snpName')
    var name = el('input'); name.id = 'snpName'; name.value = e.name; name.maxLength = NAME_MAX; name.placeholder = T('exampleReportFormat'); name.setAttribute('autocomplete', 'off')
    f1.appendChild(l1); f1.appendChild(name)
    var f2 = el('div', 'snp-f')
    var l2 = el('label', '', T('content')); l2.setAttribute('for', 'snpText')
    var ta = el('textarea'); ta.id = 'snpText'; ta.value = e.text
    f2.appendChild(l2); f2.appendChild(ta)
    var cnt = el('div', 'snp-cnt')
    f2.appendChild(cnt)
    sh.appendChild(f1); sh.appendChild(f2)
    sh.appendChild(el('p', 'snp-note', NOTE))
    var row = el('div', 'snp-row sticky')
    var cancel = el('button', '', T('cancel')); cancel.type = 'button'
    var sv = el('button', 'save', T('save')); sv.type = 'button'
    row.appendChild(cancel); row.appendChild(sv)
    sh.appendChild(row)
    function refresh() {
      e.name = name.value; e.text = ta.value
      var n = ta.value.trim().length, over = n > TEXT_MAX
      cnt.textContent = T('nTEXTMAXText', { n: n, TEXTMAX: TEXT_MAX })
      cnt.className = 'snp-cnt' + (over ? ' bad' : '')
      sv.disabled = over || !name.value.trim() || !ta.value.trim()
    }
    name.oninput = refresh
    // Enter는 다음 칸으로. 한글 조합을 끝내는 Enter는 넘기지 않는다
    name.setAttribute('enterkeyhint', 'next')
    name.onkeydown = function (ev) { if (ev.key === 'Enter' && !ev.isComposing && ev.keyCode !== 229) { ev.preventDefault(); ta.focus() } }
    ta.oninput = refresh
    cancel.onclick = function () { if (st.opts.draft && !e.id) close(); else { st.edit = null; render() } }
    sv.onclick = function () {
      sv.disabled = true
      var input = { kind: e.kind, name: name.value, text: ta.value }
      if (e.id) input.id = e.id
      deps.rpc('snippets.save', [input]).then(function (it) {
        deps.toast(e.id ? T('updated', { v: LABEL[e.kind] }) : T('savedToTheLibrary', { v: LABEL[e.kind] }))
        if (st.opts.draft && !e.id) { close(); return }
        st.edit = null
        st.kind = it && it.kind ? it.kind : st.kind
        render()
        load()
      }, function (err) { deps.toast(T('couldntSave', { message: err.message }), true); refresh() })
    }
    refresh()
    // 비어 있는 새 항목만 바로 입력하게 한다. 기존 글은 키보드 없이 맨 위부터 보여 준다
    ta.scrollTop = 0
    if (!e.name && !e.text) name.focus()
  }

  // 채팅 규칙 시트에 넣는 "저장소에서 가져오기 / 저장소에 저장" 줄. getText(): 지금 편집 중인 글, setText(v): 편집 글 바꾸기
  function rulesBar(getText, setText, parent) {
    var bar = el('div', 'snp-store')
    var pk = btn('', 'bookmark', T('insertFromLibrary'))
    var sv = btn('', 'bookmark-plus', T('saveToLibrary'))
    pk.onclick = function () {
      open({ parent: parent, onPick: function (text, mode) {
        var next = mergeRules(getText(), text, mode)
        if (next === null) { deps.toast(T('chatRulesCanBeUp', { RULESMAX: RULES_MAX }), true); return false }
        setText(next)
        deps.toast(mode === 'replace' ? T('rulesReplacedTapSaveTo') : T('rulesAddedTapSaveTo'))
      } })
    }
    sv.onclick = function () {
      var t = String(getText() || '').trim()
      if (!t) { deps.toast(T('noRulesToSave')); return }
      open({ parent: parent, draft: { kind: 'rule', name: defaultName(t), text: t } })
    }
    bar.update = function () { var t = String(getText() || '').trim(); sv.disabled = !t || t.length > TEXT_MAX }
    bar.update()
    bar.appendChild(pk); bar.appendChild(sv)
    return bar
  }

  window.RideSnippets = {
    init: function (d) { deps.rpc = d.rpc; deps.toast = d.toast || deps.toast },
    open: open,
    close: close,
    rulesBar: rulesBar,
    // 맥·다른 폰에서 바뀌면 (snippets:changed) 열려 있는 목록을 다시 읽는다
    changed: function () { if (st.box && !st.box.hidden) load() },
    mergeRules: mergeRules,
    defaultName: defaultName
  }
})()
`)
