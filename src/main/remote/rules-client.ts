// 폰 규칙 화면(/rules.js → window.RideRules): 설정 › 규칙. 맥의 설정 › 규칙(RulesSection.tsx·DefaultPromptSection.tsx)과 같은 순서·이름·설명·저장 방식이다.
// 문구는 T('ui.…')로 맥 사전을 그대로 쓴다. 맥 화면을 바꾸면 여기도 함께 바꾼다. 다른 점은 둘: 파일 경로를 보이지 않고, "폴더 바꾸기" 대신 등록된 프로젝트를 고른다.
// RPC는 rules.get·rules.save [대상, 읽은 버전, 글, 증명?]·rules.setEvery·rules.preview, ui.defaultPrompt·ui.setDefaultPrompt [글, 읽은 글]. 대상은 null(글로벌)이나 프로젝트 id다. 형식·출발지·앱 잠금은 맥이 검사한다.
// 맥에서 바뀌면 rules:changed를 받고 다시 읽는다. 같은 글을 쓰던 중일 때만 어느 글을 남길지 고르게 한다 (맥 ruleDrafts.ts와 같은 방법).
// 쓰던 글은 이 폰에 남는다(저장하거나 버리면 지운다). String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { phoneText } from './phone-i18n'

export const RULES_CSS = String.raw`
/* 규칙 화면. 쓰던 글이 있으면 저장 줄이 제 항목 안에서 아래에 붙어 있어, 키보드가 올라와도 쓰는 글의 저장 단추가 보인다 */
.abr-sec{display:flex;flex-direction:column;gap:var(--s2);min-width:0}
.abr-sec+.abr-sec{border-top:1px solid var(--line);padding-top:var(--s4)}
.abr-sec h3{margin:0;font-size:var(--fs-head);font-weight:700;color:var(--ink)}
.abr-hint{margin:0;font-size:var(--fs-sub);line-height:1.5;color:var(--ink-2);overflow-wrap:anywhere}
.abr-hint code{font-family:var(--mono);font-size:var(--fs-foot)}
.abr-tabs{display:flex;gap:var(--s1);border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none}
.abr-tabs button{flex:none;display:inline-flex;align-items:center;gap:6px;min-width:var(--tap);min-height:var(--tap);margin-bottom:-1px;padding:0 var(--s2);border:0;border-bottom:2px solid transparent;border-radius:0;background:transparent;color:var(--ink-2);font:500 var(--fs-callout)/1.3 var(--sans);white-space:nowrap}
.abr-tabs button[aria-selected=true]{border-bottom-color:var(--acc);color:var(--ink)}
.abr-tabs button i{font-style:normal;font-size:var(--fs-foot);color:var(--acc-text)}
.abr-pane{display:flex;flex-direction:column;gap:var(--s2);padding-top:var(--s1)}
.abr-pane[hidden],.abr-clash[hidden],.abr-foot [hidden]{display:none}
.abr-sel{position:relative}
.abr-sel .ic{position:absolute;right:var(--s3);top:50%;width:18px;height:18px;margin-top:-9px;color:var(--ink-3);pointer-events:none}
.abr-pick{-webkit-appearance:none;appearance:none;width:100%;min-width:0;min-height:var(--tap);padding:0 40px 0 var(--s3);border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--surface);color:var(--ink);font:500 var(--fs-input)/1.3 var(--sans);text-overflow:ellipsis}
#rulesheet .abr-text{height:clamp(150px,34dvh,300px);scroll-margin:var(--s3) 0 118px}
#rulesheet .abr-code{font-family:var(--mono)}
.kb #rulesheet .abr-text{height:clamp(96px,calc(var(--vh,100dvh) - 240px),300px)}
.sheet pre.abr-pre{max-height:34dvh;min-height:96px;color:var(--ink-2);word-break:normal;overflow-wrap:anywhere;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
.abr-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:var(--s2);margin:0 calc(-1 * var(--s1));padding:var(--s2) var(--s1);background:var(--surface)}
.abr-foot.stick{position:sticky;bottom:calc(-1 * var(--sab) - 18px);z-index:1}
.kb .abr-foot.stick{bottom:-18px}
.abr-foot button,.abr-clash button{min-width:var(--tap);min-height:var(--tap);padding:0 var(--s3);border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--surface);color:var(--ink);font:600 var(--fs-sub)/1.3 var(--sans)}
.abr-foot button:active,.abr-clash button:active{background:var(--hover)}
.abr-foot button:disabled,.abr-clash button:disabled{opacity:.5}
.abr-foot .abr-save{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.abr-cnt{font-size:var(--fs-foot);color:var(--ink-2)}
.abr-cnt.over{color:var(--bad);font-weight:700}
.abr-un{margin-right:auto;font-size:var(--fs-foot);line-height:1.35;color:var(--warn)}
.abr-clash{display:flex;flex-direction:column;gap:var(--s2);padding:var(--s3);border:1px solid var(--warn);border-radius:var(--r-m)}
.abr-clash p{margin:0;font-size:var(--fs-sub);line-height:1.45;color:var(--ink)}
.abr-two{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--s2)}
.abr-every{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:var(--tap);padding:0;border:0;background:transparent;color:var(--ink);font:400 var(--fs-callout)/1.4 var(--sans);text-align:left}
.abr-every:disabled{opacity:.5}
.abr-knob{flex:none;position:relative;width:46px;height:28px;border-radius:var(--pill);background:var(--line-strong)}
.abr-knob::after{content:"";position:absolute;top:3px;left:3px;width:22px;height:22px;border-radius:50%;background:var(--surface);transition:transform .15s}
.abr-every[aria-checked=true] .abr-knob{background:var(--acc)}
.abr-every[aria-checked=true] .abr-knob::after{transform:translateX(18px)}
`

export const RULES_JS = phoneText(String.raw`(function () {
  'use strict'
  var KEY = 'maero-rules', KEEP = 20, AGENTS = ['claude', 'codex', 'gemini'], NAME = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' }
  // prove: 앱 잠금 증명 (lock-client.ts). drafted: 쓰던 글이 생기거나 없어졌다 (설정 줄을 다시 그린다). prompt: 받은 기본 프롬프트 (새 대화 화면도 쓴다)
  var deps = { rpc: null, toast: function () {}, prove: null, lockOn: function () { return false }, drafted: function () {}, prompt: function () {} }
  // 쓰던 글: 열쇠(g, p:<프로젝트 id>, d:<공통·에이전트>) → t 글, base 그 글이 시작된 버전
  var kept = {}, timer = 0, ui = null
  try { var v0 = JSON.parse(localStorage.getItem(KEY)); if (v0 && typeof v0 === 'object') Object.keys(v0).forEach(function (k) { var d = v0[k]; if (d && typeof d.t === 'string' && typeof d.base === 'string') kept[k] = { t: d.t, base: d.base, at: +d.at || 0 } }) } catch (_) {}
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n }
  function btn(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; b.onclick = fn; return b }
  function add(box) { for (var i = 1; i < arguments.length; i++) box.appendChild(arguments[i]); return box }
  function chevron() {
    var ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use')
    s.setAttribute('class', 'ic'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true')
    u.setAttribute('href', '#i-chevron-down'); s.appendChild(u); return s
  }
  function plain(t) { return String(t || '').replace(/\r\n?/g, '\n') }

  function flush() {
    clearTimeout(timer); timer = 0
    Object.keys(kept).sort(function (a, b) { return kept[b].at - kept[a].at }).slice(KEEP).forEach(function (k) { delete kept[k] })
    try { if (Object.keys(kept).length) localStorage.setItem(KEY, JSON.stringify(kept)); else localStorage.removeItem(KEY) } catch (_) {}
  }
  function keep(k, t, base) {
    var had = !!kept[k]
    if (t === null) delete kept[k]; else kept[k] = { t: t, base: base, at: Date.now() }
    // 긴 글을 한 글자마다 쓰지 않게 조금 모은다. 화면을 떠날 때는 바로 쓴다
    clearTimeout(timer); timer = setTimeout(flush, 300)
    if (had !== !!kept[k]) { flush(); deps.drafted() }
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden && timer) flush() })
  window.addEventListener('pagehide', function () { if (timer) flush() })

  // 증명은 저장할 내용 전체에 묶인다. 맥(lock.ts rulesRef·everyRef)과 같은 방법으로 만든다
  function refOf(args) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(args))).then(function (b) {
      return 'rules:' + [].map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16) }).join('')
    })
  }
  function proved(method, args, ref) {
    if (!deps.lockOn()) return deps.rpc(method, args)
    return Promise.resolve(ref).then(function (r) { return deps.prove(r, true, function (proof) { return deps.rpc(method, proof ? args.concat([proof]) : args) }) })
  }
  function failed(e) { deps.toast(T('ui.setCouldntSave') + ': ' + e.message, true) }

  /** 화면을 그린다. sh: 빈 시트 상자 */
  function open(sh) {
    // docs: 맥에 저장된 글과 버전. 기본 프롬프트는 글이 곧 버전이다
    var me = ui = { docs: {}, max: 0, dpMax: 0, every: null, orch: null, pid: null, busy: false, again: false, seq: 0 }
    var projects = null, macProject = null, fields = [], painters = []

    // ── 쓰던 글 (맥 ruleDrafts.ts와 같다) ──
    function draft(k) {
      var d = me.docs[k], t = kept[k]
      if (!d) return { value: t ? t.t : '', dirty: false, stale: false, base: '' }
      var dirty = !!t && t.t !== d.text, base = dirty ? t.base : d.version
      return { value: dirty ? t.t : d.text, dirty: dirty, stale: dirty && base !== d.version, base: base }
    }
    function edit(k, v) {
      var d = me.docs[k], was = draft(k)
      if (!d) return
      keep(k, v === d.text ? null : v, was.dirty ? was.base : d.version)
      paint()
    }
    function drop(k) { if (kept[k]) keep(k, null) }
    function mineOn(k) { keep(k, draft(k).value, me.docs[k].version) }
    function put(k, text, version) {
      me.docs[k] = { text: text, version: version }
      if (kept[k] && kept[k].t === text) drop(k)
    }

    // ── 부품 ──
    function section(title) { var s = el('section', 'abr-sec'); s.setAttribute('aria-label', title); s.appendChild(el('h3', '', title)); sh.appendChild(s); return s }
    function tabs(box, label, names, shown) {
      var bar = el('div', 'abr-tabs'), panes = [], bs = []
      bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', label)
      box.appendChild(bar)
      function show(i) {
        bs.forEach(function (b, j) { b.setAttribute('aria-selected', String(i === j)); panes[j].hidden = i !== j })
        shown(i)
      }
      names.forEach(function (n, i) {
        var b = btn('', n, function () { show(i); paint() }), p = el('div', 'abr-pane')
        b.setAttribute('role', 'tab'); p.setAttribute('role', 'tabpanel'); p.setAttribute('aria-label', n)
        bar.appendChild(b); box.appendChild(p); bs.push(b); panes.push(p)
      })
      return { panes: panes, buttons: bs, show: show }
    }
    /** 글 칸 하나와 그 아래 고르기 상자. key(): 지금 보이는 글의 열쇠 */
    function field(box, key, label, hint, cls, saveOne) {
      var ta = el('textarea', 'abr-text' + cls), clash = el('div', 'abr-clash'), now = el('pre', 'abr-pre'), two = el('div', 'abr-two')
      ta.setAttribute('aria-label', label); ta.placeholder = hint; ta.spellcheck = false
      clash.setAttribute('role', 'alert'); now.tabIndex = 0
      var theirs = btn('', T('ui.useSavedRules'), function () { drop(key()); paint() })
      var mine = btn('', T('ui.keepMyRules'), function () { mineOn(key()); saveOne(key()) })
      add(two, theirs, mine)
      add(clash, el('p', '', T('ui.chooseWhichRulesToKeep')), now, two)
      add(box, ta, clash)
      ta.oninput = function () { edit(key(), ta.value) }
      fields.push(ta)
      painters.push(function () {
        var k = key(), d = draft(k)
        ta.readOnly = !me.docs[k]
        if (ta.value !== d.value) ta.value = d.value
        clash.hidden = !d.stale
        if (d.stale) now.textContent = me.docs[k].text || T('ui.theRulesAreEmptySo')
        theirs.disabled = mine.disabled = me.busy
      })
    }
    function foot(box) {
      var f = el('div', 'abr-foot'), cnt = el('span', 'abr-cnt'), un = el('span', 'abr-un')
      un.setAttribute('role', 'status')
      box.appendChild(add(f, cnt, un))
      return { box: f, count: function (text, over) { cnt.textContent = text; cnt.hidden = !text; cnt.className = 'abr-cnt' + (over ? ' over' : '') }, note: function (ds) {
        var stale = ds.some(function (d) { return d.stale }), dirty = ds.some(function (d) { return d.dirty })
        f.classList.toggle('stick', dirty)
        un.textContent = stale ? T('ui.rulesChangedElsewhere') : dirty ? T('ui.setUnsaved') : ''
        return { stale: stale, dirty: dirty }
      } }
    }
    function toggle(box, label, get, set) {
      var b = btn('abr-every', null, function () {
        var v = !get()
        b.disabled = true
        set(v).then(function () { b.disabled = false; load() }, function (e) { b.disabled = false; paint(); failed(e) })
      })
      b.setAttribute('role', 'switch')
      add(b, el('span', 'abr-knob'), el('span', '', label))
      box.appendChild(b)
      painters.push(function () { b.setAttribute('aria-checked', String(!!get())); if (get() === null) b.disabled = true; else if (!me.busy) b.disabled = false })
    }

    // ── 절대 규칙 ──
    var abs = section(T('ui.absoluteRules')), h = el('p', 'abr-hint')
    h.appendChild(document.createTextNode(T('ui.asSystemInstructionsInEvery')))
    abs.appendChild(h)
    var previewOn = false
    var at = tabs(abs, T('ui.absoluteRules'), [T('ui.global'), T('ui.project'), T('ui.whatGetsIncluded')], function (i) { previewOn = i === 2; if (previewOn) preview() })
    function pkey() { return 'p:' + me.pid }
    field(at.panes[0], function () { return 'g' }, T('ui.globalRules'), T('ui.exampleNeverStoreSecretsIn'), ' abr-code', saveRules)
    var sel = el('div', 'abr-sel'), pick = el('select', 'abr-pick'), none = el('p', 'abr-hint', T('noProjectsForRules')), pbox = el('div', 'abr-pane')
    pick.setAttribute('aria-label', T('ui.project'))
    add(at.panes[1], add(sel, pick, chevron()), none, pbox)
    field(pbox, pkey, T('ui.projectRules'), T('ui.rulesOnlyForThisProject'), ' abr-code', saveRules)
    pick.onchange = function () { me.pid = pick.value; paint(); load() }
    var pre = el('pre', 'abr-pre')
    pre.tabIndex = 0
    at.panes[2].appendChild(pre)
    function preview() {
      var pid = me.pid
      return deps.rpc('rules.preview', [pid]).then(function (t) { if (ui === me && pid === me.pid) pre.textContent = t || T('ui.theRulesAreEmptySo') }, function (e) { if (ui === me) pre.textContent = T('couldntLoadRules', { message: e.message }) })
    }
    var af = foot(abs)
    var aback = btn('', T('ui.setDiscard'), function () { drop('g'); drop(pkey()); paint() }), asave = btn('abr-save', T('ui.save'), function () { saveRules() })
    add(af.box, aback, asave)
    painters.push(function () {
      var ds = [draft('g'), draft(pkey())], n = Math.max(ds[0].value.length, ds[1].value.length), over = me.max > 0 && n > me.max, s = af.note(ds)
      af.count(over ? T('nRULESMAXText', { n: n.toLocaleString(), RULESMAX: me.max.toLocaleString() }) : '', over)
      aback.hidden = !s.dirty
      aback.disabled = me.busy
      asave.disabled = me.busy || !s.dirty || s.stale || over
      sel.hidden = pbox.hidden = !me.pid
      sel.style.display = me.pid ? '' : 'none'
      none.style.display = projects && !me.pid ? '' : 'none'
      var want = JSON.stringify([projects, me.pid, Object.keys(kept)])
      if (pick.dataset.of === want) return
      pick.dataset.of = want
      pick.textContent = ''
      ;(projects || []).forEach(function (p) {
        var o = el('option', '', p.name + (kept['p:' + p.id] ? ' · ' + T('ui.setUnsaved') : ''))
        o.value = p.id; o.selected = p.id === me.pid
        pick.appendChild(o)
      })
    })

    // ── 메시지마다 규칙 ──
    toggle(section(T('ui.rulesInEveryMessage')), T('ui.addsTheAbsoluteRulesBefore'), function () { return me.every }, function (v) {
      return proved('rules.setEvery', [v], 'rules:every:' + v).then(function () { me.every = v })
    })

    // ── 기본 프롬프트 ──
    var dp = section(T('ui.defaultPrompt')), SC = ['common'].concat(AGENTS), cur = 0
    dp.appendChild(el('p', 'abr-hint', T('ui.copiedOnceIntoANew')))
    var dt = tabs(dp, T('ui.defaultPrompt'), SC.map(function (k) { return NAME[k] || T('ui.shared') }), function (i) { cur = i })
    SC.forEach(function (k, i) {
      field(dt.panes[i], function () { return 'd:' + k }, NAME[k] ? T('ui.defaultPrompt2', { v: NAME[k] }) : T('ui.sharedDefaultPrompt'), NAME[k] ? T('ui.leaveEmptyToUseThe', { v: NAME[k] }) : T('ui.exampleKeepAnswersShortOnly'), '', savePrompt)
      if (NAME[k]) dt.buttons[i].appendChild(el('i', '', T('ui.override')))
    })
    var df = foot(dp)
    var dback = btn('', T('ui.setDiscard'), function () { SC.forEach(function (k) { drop('d:' + k) }); paint() })
    var dclear = btn('', T('ui.clear'), function () { edit('d:' + SC[cur], '') }), dsave = btn('abr-save', T('ui.save'), function () { savePrompt() })
    add(df.box, dback, dclear, dsave)
    painters.push(function () {
      var ds = SC.map(function (k) { return draft('d:' + k) }), n = ds[cur].value.trim().length, s = df.note(ds)
      var over = me.dpMax > 0 && ds.some(function (d) { return d.value.trim().length > me.dpMax })
      df.count(me.dpMax ? T('ui.nDEFAULTPROMPTMAXText', { n: n, DEFAULTPROMPTMAX: me.dpMax }) : '', n > me.dpMax)
      ds.forEach(function (d, i) { if (i) dt.buttons[i].lastChild.hidden = !d.value.trim() })
      dback.hidden = !s.dirty
      dback.disabled = me.busy
      dclear.disabled = me.busy || !ds[cur].value
      dsave.disabled = me.busy || over || !s.dirty || s.stale
    })
    toggle(dp, T('ui.alsoApplyToOrchestratorSessions'), function () { return me.orch }, function (v) {
      return deps.rpc('ui.setDefaultPrompt', [{ applyToOrchestrator: v }]).then(takePrompt)
    })
    dp.appendChild(el('p', 'abr-hint', T('ui.byDefaultItsAddedOnly')))

    function paint() { if (ui === me) painters.forEach(function (f) { f() }) }

    // ── 읽기 ──
    function takePrompt(d) {
      if (!d) return
      me.dpMax = d.max || me.dpMax; me.orch = !!d.applyToOrchestrator
      SC.forEach(function (k) { var t = plain(k === 'common' ? d.text : d.agents && d.agents[k]); put('d:' + k, t, t) })
      deps.prompt(d)
    }
    function takeRule(k, d) { put(k, plain(d.text), d.version); me.every = !!d.everyMessage; if (d.max) me.max = d.max; macProject = d.project || null }
    /** 맥의 지금 값을 모두 다시 받는다. 쓰던 글은 그대로 남는다. 저장하는 중이면 끝난 뒤에 한다 */
    function load() {
      if (me.busy) { me.again = true; return Promise.resolve() }
      var n = ++me.seq, bad = null
      function live() { return ui === me && n === me.seq && !me.busy }
      function miss(e) { bad = e }
      return Promise.all([
        deps.rpc('rules.get', [null]).catch(miss),
        deps.rpc('ui.defaultPrompt').catch(miss),
        deps.rpc('projects.list').catch(miss)
      ]).then(function (r) {
        if (!live()) return
        if (r[0]) takeRule('g', r[0])
        if (r[1]) takePrompt(r[1])
        if (r[2]) projects = (r[2].projects || []).filter(function (p) { return !p.missing })
        // 처음에는 맥 설정 화면이 보이는 프로젝트를 연다
        var ids = (projects || []).map(function (p) { return p.id })
        if (ids.indexOf(me.pid) < 0) me.pid = ids.indexOf(macProject) >= 0 ? macProject : ids[0] || null
        paint()
        var pid = me.pid
        return (pid ? deps.rpc('rules.get', [pid]).then(function (d) { if (live() && pid === me.pid) takeRule('p:' + pid, d) }, miss) : Promise.resolve()).then(function () {
          if (!live()) return
          paint()
          if (previewOn) preview()
          if (bad) deps.toast(T('couldntLoadRules', { message: bad.message }), true)
        })
      })
    }

    // ── 저장 (맥 RulesSection.tsx·DefaultPromptSection.tsx의 save와 같다) ──
    function settle(k, sent) {
      // 저장하는 사이에 더 쓴 글은 남긴다
      if (kept[k]) { if (kept[k].t === sent) drop(k); else mineOn(k) }
    }
    function done() { me.busy = false; me.again = false; paint(); if (ui === me) load() }
    function saveRules(only) {
      if (me.busy) return
      var ks = ['g', pkey()].filter(function (k) { return draft(k).dirty && (!only || k === only) }), i = 0
      if (!ks.length) return
      me.busy = true; paint()
      function next() {
        if (i >= ks.length) { deps.toast(T('ui.rulesSaved') + '. ' + T('ui.appliesToAgentPanesYou')); return }
        var k = ks[i++], d = draft(k), args = [k === 'g' ? null : k.slice(2), d.base, d.value]
        return proved('rules.save', args, deps.lockOn() ? refOf(args) : '').then(function (r) {
          takeRule(k, r)
          if (!r.ok) { if (draft(k).dirty) deps.toast(T('ui.rulesNotSavedChanged') + '. ' + T('ui.rulesChangedElsewhere'), true); return }
          settle(k, d.value)
          return next()
        })
      }
      next().then(done, function (e) { done(); failed(e) })
    }
    function savePrompt(only) {
      if (me.busy) return
      var sent = SC.filter(function (k) { return draft('d:' + k).dirty && (!only || only === 'd:' + k) }), texts = {}
      if (!sent.length) return
      sent.forEach(function (k) { texts[k] = draft('d:' + k).value })
      function form(of) { var a = {}; AGENTS.forEach(function (k) { a[k] = of(k) }); return { text: of('common'), agents: a } }
      me.busy = true; paint()
      deps.rpc('ui.setDefaultPrompt', [
        form(function (k) { return k in texts ? texts[k] : me.docs['d:' + k].text }),
        form(function (k) { return k in texts ? draft('d:' + k).base : me.docs['d:' + k].text })
      ]).then(function (d) {
        takePrompt(d)
        if (!d.ok) { deps.toast(T('ui.rulesNotSavedChanged') + '. ' + T('ui.rulesChangedElsewhere'), true); return }
        sent.forEach(function (k) { settle('d:' + k, texts[k]) })
        deps.toast(T('ui.defaultPromptSaved') + '. ' + T('ui.openSessionsDontChangeIt'))
      }).then(done, function (e) { done(); deps.toast(T('ui.couldntSaveTheDefaultPrompt') + ': ' + e.message, true) })
    }

    // 키보드가 올라오면 쓰던 칸과 그 저장 줄이 함께 보이게 한다
    me.fit = function () { var a = document.activeElement; if (ui === me && fields.indexOf(a) >= 0) a.scrollIntoView({ block: 'nearest' }) }
    me.reload = load
    at.show(0); dt.show(0)
    paint()
    load()
  }
  if (window.visualViewport) visualViewport.addEventListener('resize', function () { if (ui) setTimeout(function () { if (ui) ui.fit() }, 120) })

  window.RideRules = {
    init: function (d) { Object.keys(d).forEach(function (k) { deps[k] = d[k] }) },
    open: open,
    /** 시트가 닫혔다 (쓰던 글은 남는다) */
    closed: function () { if (timer) flush(); ui = null },
    isOpen: function () { return !!ui },
    /** 맥이나 다른 폰에서 바뀌었거나, 다시 연결됐다 */
    changed: function () { if (ui) ui.reload() },
    /** 저장하지 않은 글이 남아 있는가 */
    unsaved: function () { return Object.keys(kept).length > 0 }
  }
})()
`)
