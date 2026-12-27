// 소스에서 화면에 나갈 수 있는 한글 문자열을 찾는다. scripts/check-i18n.mjs와 시험이 쓴다.
// 파서는 이미 쓰는 rolldown의 parseAst(oxc)다. 폰 클라이언트처럼 String.raw 안에 든 코드도 따로 파싱한다.
import { readFileSync } from 'node:fs'
import { parseAst } from 'rolldown/parseAst'

export const HANGUL = /[\u3131-\u318e\uac00-\ud7a3]/

const kids = (n) => {
  const out = []
  for (const k in n) {
    if (k === 'type' || k === 'start' || k === 'end') continue
    const v = n[k]
    if (Array.isArray(v)) out.push(...v.filter((x) => x && typeof x.type === 'string'))
    else if (v && typeof v.type === 'string') out.push(v)
  }
  return out
}
const isStr = (n) => (n.type === 'Literal' || n.type === 'StringLiteral') && typeof n.value === 'string'
const unparen = (n) => (n.type === 'ParenthesizedExpression' ? unparen(n.expression) : n)
/** + 연결이 문자열인가 (왼쪽부터 문자열이 나온 뒤만 글로 본다: a + b + '개'의 a + b는 숫자 덧셈일 수 있다) */
const stringy = (n) => isStr(n) || n.type === 'TemplateLiteral' || (n.type === 'BinaryExpression' && n.operator === '+' && (stringy(n.left) || stringy(n.right)))

function nameOf(n) {
  n = unparen(n)
  if (n.type === 'Identifier') return n.name.length > 1 || n.name === 'n' ? n.name : 'v'
  if (n.type === 'MemberExpression' || n.type === 'StaticMemberExpression') return n.property?.type === 'Identifier' && !n.computed ? (n.property.name === 'length' ? 'n' : n.property.name) : 'v'
  if (n.type === 'ChainExpression' || n.type === 'TSNonNullExpression' || n.type === 'TSAsExpression') return nameOf(n.expression)
  if (n.type === 'CallExpression') {
    const c = n.callee.type === 'MemberExpression' ? n.callee.property?.name : n.callee.name
    if (/^(String|Number|cut|scrub|slice|trim|toLocaleString|tilde|show|join|encodeURIComponent|clip|short)$/.test(c ?? '')) return nameOf(n.arguments[0] && /^(String|Number|cut|scrub|tilde|show|clip|short)$/.test(c) ? n.arguments[0] : n.callee.object ?? n.callee)
    if (/^(round|floor|ceil|max|min)$/.test(c ?? '')) return 'n'
    return c && c.length > 1 && c !== 'filter' && c !== 'map' ? c : 'v'
  }
  return 'v'
}

function finish(parts) {
  const params = []
  let ko = ''
  for (const p of parts) {
    if (typeof p === 'string') { ko += p; continue }
    let base = nameOf(p.node).replace(/[^A-Za-z0-9]/g, '') || 'v'
    if (/^\d/.test(base)) base = 'v'
    let name = base
    for (let i = 2; params.some((x) => x.name === name); i++) name = base + i
    params.push({ name, node: p.node })
    ko += `{${name}}`
  }
  return { ko, params }
}

const COMPARE_CALL = /^(includes|startsWith|endsWith|indexOf|lastIndexOf|split|match|has|get|replace|replaceAll|localeCompare)$/

/** 코드 한 덩어리에서 문구 단위를 뽑는다. base는 파일 안에서의 시작 위치 */
export function scanCode(code, { lang = 'ts', base = 0, client = false } = {}) {
  const ast = parseAst(code, { lang })
  const units = []
  const clients = []
  const add = (n, parts, ctx, kind) => {
    const u = finish(parts)
    if (!HANGUL.test(u.ko.replace(/\{\w+\}/g, ''))) return
    units.push({ start: n.start + base, end: n.end + base, base, kind, ctx, client, ...u })
  }
  const visit = (n, parent, ctx) => {
    if (/^TS(TypeAnnotation|LiteralType|UnionType|TypeAliasDeclaration|InterfaceDeclaration|TypeParameterInstantiation)$/.test(n.type)) return
    if (n.type === 'ImportDeclaration' || n.type === 'ExportAllDeclaration') return
    if (n.type === 'ThrowStatement') ctx = { ...ctx, throws: true }
    if (/^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|MethodDefinition)$/.test(n.type)) ctx = { ...ctx, fn: true }
    if (n.type === 'TaggedTemplateExpression') {
      const raw = code.slice(n.tag.start, n.tag.end) === 'String.raw'
      if (raw) {
        clients.push(n.quasi)
        for (const e of n.quasi.expressions) visit(e, n, ctx)
        return
      }
    }
    if (n.type === 'TemplateLiteral' && !client && /^\s*(<!doctype|<\w+[\s>])/.test(n.quasis[0].value.raw) && n.quasis.some((q) => /<\/\w+>/.test(q.value.raw))) {
      scanHtml(code.slice(n.start + 1, n.end - 1), n.start + 1 + base, units)
      for (const e of n.expressions) visit(e, n, ctx)
      return
    }
    if (isStr(n)) {
      const cmp = compare(n, parent)
      if (HANGUL.test(n.value)) add(n, [n.value], { ...ctx, compare: cmp, attr: parent?.type === 'JSXAttribute' }, 'str')
      return
    }
    if (n.type === 'TemplateLiteral') {
      const parts = []
      n.quasis.forEach((q, i) => { parts.push(q.value.cooked ?? q.value.raw); if (n.expressions[i]) parts.push({ node: n.expressions[i] }) })
      add(n, parts, { ...ctx, compare: compare(n, parent) }, 'tpl')
      for (const e of n.expressions) visit(e, n, ctx)
      return
    }
    if (n.type === 'BinaryExpression' && n.operator === '+' && stringy(n)) {
      const parts = []
      const deep = []
      const flat = (x) => {
        if (x.type === 'ParenthesizedExpression' && stringy(x.expression)) return flat(x.expression)
        if (isStr(x)) parts.push(x.value)
        else if (x.type === 'TemplateLiteral') x.quasis.forEach((q, i) => { parts.push(q.value.cooked); if (x.expressions[i]) { parts.push({ node: x.expressions[i] }); deep.push(x.expressions[i]) } })
        else if (x.type === 'BinaryExpression' && x.operator === '+' && stringy(x)) { flat(x.left); flat(x.right) }
        else { parts.push({ node: x }); deep.push(x) }
      }
      flat(n)
      add(n, parts, { ...ctx, compare: compare(n, parent) }, 'cat')
      for (const e of deep) visit(e, n, ctx)
      return
    }
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') {
      let run = []
      const flush = () => {
        const texts = run.filter((c) => c.type === 'JSXText')
        if (texts.some((c) => HANGUL.test(c.value))) {
          // 앞뒤의 빈 줄은 JSX 규칙대로 없앤다
          const parts = run.map((c) => (c.type === 'JSXText' ? c.value.replace(/\s*\n\s*/g, (m, o, s) => (o === 0 || o + m.length === s.length ? '' : ' ')) : isStr(c.expression) ? c.expression.value : { node: c.expression }))
          add({ start: run[0].start, end: run.at(-1).end }, parts, ctx, 'jsx')
          for (const c of run) if (c.type !== 'JSXText') visit(c.expression, c, ctx)
        } else for (const c of run) if (c.type !== 'JSXText') visit(c, n, ctx)
        run = []
      }
      for (const c of n.children) {
        const simple = c.type === 'JSXText' || (c.type === 'JSXExpressionContainer' && c.expression.type !== 'JSXEmptyExpression' && !hasJsx(c.expression))
        if (simple) run.push(c)
        else { flush(); visit(c, n, ctx) }
      }
      flush()
      if (n.openingElement) visit(n.openingElement, n, ctx)
      return
    }
    for (const c of kids(n)) visit(c, n, ctx)
  }
  visit(ast, null, {})
  for (const q of clients) {
    // String.raw라 글자 위치가 그대로다. ${...}는 같은 길이의 이름으로 바꿔 파싱한다
    let t = code.slice(q.start + 1, q.end - 1)
    for (const e of q.expressions) {
      const s = code.lastIndexOf('${', e.start) - q.start - 1
      const f = code.indexOf('}', e.end) - q.start
      t = t.slice(0, s) + '$'.repeat(f - s) + t.slice(f)
    }
    if (/^\s*(\/\*|@|\.|#|:root|html|\w+[^=(]*\{)/.test(t) && !/^\s*(function|'use strict'|\(function)/.test(t)) continue // CSS
    units.push(...scanCode(t, { lang: 'js', base: base + q.start + 1, client: true }))
  }
  return units
}
const hasJsx = (n) => n.type?.startsWith('JSX') || kids(n).some(hasJsx)
function compare(n, p) {
  if (!p) return false
  if (p.type === 'BinaryExpression' && /^[!=]==?$/.test(p.operator)) return true
  if (p.type === 'SwitchCase' && p.test === n) return true
  if ((p.type === 'Property' || p.type === 'MemberExpression') && (p.key === n || p.property === n)) return true
  return p.type === 'CallExpression' && p.arguments.includes(n) && p.callee.type === 'MemberExpression' && COMPARE_CALL.test(p.callee.property?.name ?? '')
}

/** HTML 조각: 태그 사이 글과 속성 값 */
function scanHtml(html, base, units) {
  const push = (s, e) => {
    const t = html.slice(s, e)
    const l = t.length - t.trimStart().length
    const r = t.trimEnd().length
    if (HANGUL.test(t)) units.push({ start: base + s + l, end: base + s + r, base: 0, kind: 'html', ctx: {}, client: false, ko: t.trim(), params: [...t.matchAll(/\$\{([^}]*)\}/g)].map((m) => ({ name: m[1], html: true })) })
  }
  const re = /<!--[\s\S]*?-->|<\/?[\w-]+((?:"[^"]*"|[^">])*)>/g
  let at = 0
  for (let m; (m = re.exec(html)); ) {
    push(at, m.index)
    at = re.lastIndex
    if (m[1]) for (const a of m[1].matchAll(/="([^"]*)"/g)) { const s = m.index + m[0].indexOf(m[1]) + a.index + 2; push(s, s + a[1].length) }
  }
  push(at, html.length)
}

export function scanFile(file) {
  const src = readFileSync(file, 'utf8')
  const units = scanCode(src, { lang: file.endsWith('x') ? 'tsx' : 'ts' })
  const line = lineAt(src)
  for (const u of units) { u.file = file; u.line = line(u.start) }
  return { src, units: units.sort((a, b) => a.start - b.start || b.end - a.end) }
}
export function lineAt(src) {
  const nl = [-1]
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') nl.push(i)
  return (p) => { let a = 0, b = nl.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (nl[m] < p) a = m; else b = m - 1 } return a + 1 }
}
