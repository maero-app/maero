// 폰 화면의 도구 호출 접기(/toolgroup.js). 데스크톱 채팅이 쓰는 shared/toolGroups.ts(groupItems·summarizeTools·summaryText)의 ES5 거울이다.
// 같은 기준: 연속된 도구 호출을 한 덩어리로 묶고, 요약 한 줄(개수·이름별·실패, 실행 중이면 "실행 중")만 보인다.
// tests/unit/tool-groups.test.ts가 이 코드와 shared 구현이 같은 결과를 내는지 비교한다. String.raw 안이므로 백틱과 ${ 를 쓰지 않는다.
import { phoneText } from './phone-i18n'

export const TOOLGROUP_CSS = String.raw`
.toolgrp{align-self:stretch;display:flex;flex-direction:column;gap:6px}
.toolgrp>button{display:flex;align-items:center;gap:8px;min-height:var(--tap);width:100%;padding:5px 10px;border-radius:var(--r-s);background:var(--raise);border:1px solid transparent;font:var(--fs-foot)/1.4 var(--sans);color:var(--ink-2);text-align:left}
.toolgrp>button .sum{flex:0 1 auto;min-width:0;overflow-wrap:anywhere}
.toolgrp>button .cur{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:var(--fs-foot)/1.4 var(--mono)}
.toolgrp>button .chev{flex:none;transition:transform .15s}
.toolgrp>button[aria-expanded=true] .chev{transform:rotate(90deg)}
.toolgrp.run>button .icw{color:var(--acc-text)}
.toolgrp.fail>button{border-color:var(--bad)}.toolgrp.fail>button .icw{color:var(--bad)}
.toolgrp .tools{display:flex;flex-direction:column;gap:6px}
.toolgrp .tools[hidden]{display:none}
`

export const TOOLGROUP_JS = phoneText(String.raw`(function () {
  'use strict'
  function shortName(name) {
    if (!name) return T('tools')
    return name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/^[\w-]+\./, '')
  }
  // 연속된 tool 항목을 한 덩어리로 묶는다. 다른 종류가 끼면 거기서 끊는다
  function group(items) {
    var out = []
    items.forEach(function (item, index) {
      if (item.kind !== 'tool') { out.push({ kind: 'item', item: item, index: index }); return }
      var last = out[out.length - 1]
      if (last && last.kind === 'tools') last.tools.push(item)
      else out.push({ kind: 'tools', key: 'tools:' + (item.toolId || index), tools: [item], index: index })
    })
    return out
  }
  function summarize(tools) {
    var counts = {}, order = [], running = 0, failed = 0, current = null
    tools.forEach(function (t) {
      var n = shortName(t.name)
      if (!(n in counts)) { counts[n] = 0; order.push(n) }
      counts[n]++
      if (t.status === 'running') { running++; current = t } else if (t.status === 'failed') failed++
    })
    var byName = order.map(function (n, i) { return [n, counts[n], i] })
    byName.sort(function (a, b) { return b[1] - a[1] || a[2] - b[2] })
    return { total: tools.length, running: running, failed: failed, byName: byName.map(function (e) { return [e[0], e[1]] }), current: current }
  }
  function text(s, maxNames) {
    maxNames = maxNames || 4
    var shown = s.byName.slice(0, maxNames).map(function (e) { return e[0] + ' ' + e[1] })
    var rest = s.byName.length - maxNames
    var parts = [T('totalVText', { total: s.total, v: s.running > 0 ? T('running3') : T('used3') }), shown.join(', ') + (rest > 0 ? T('andMore5', { rest: rest }) : '')]
    if (s.failed > 0) parts.push(T('failed3', { failed: s.failed }))
    return parts.filter(Boolean).join(' · ')
  }
  window.RideToolGroups = { shortName: shortName, group: group, summarize: summarize, text: text }
})()
`)
