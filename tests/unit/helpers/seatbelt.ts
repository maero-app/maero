/**
 * 만든 샌드박스 프로필 글을 커널과 같은 순서로 따진다 (샌드박스를 걸 수 없는 곳에서도 돈다).
 * 이름이 좁은 동작(file-read-data)의 규칙을 먼저 보고, 맞는 것이 없을 때만 넓은 이름(file-read*)을 본다. 같은 이름 안에서는 마지막에 맞는 규칙이 이긴다.
 * macOS 27의 libsandbox로 컴파일한 판정표에서 확인했다: 좁은 이름으로 막은 뒤 넓은 이름으로 여는 규칙은 버려진다.
 */
export function denied(profile: string, op: string, path: string): boolean {
  const rules = profile.split(/\n(?=\()/).flatMap((text) => {
    const m = /^(?:\(when \(defined\? '[\w-]+\) )?\((deny|allow) ([a-z*\- ]+?) \(/.exec(text)
    return m ? [{ deny: m[1] === 'deny', ops: m[2].split(' '), text }] : []
  })
  const hit = (t: string) =>
    [...t.matchAll(/\(regex #"([^"]+)"\)/g)].some((m) => new RegExp(m[1]).test(path)) ||
    [...t.matchAll(/\((literal|subpath) "([^"]+)"\)/g)].some(([, k, p]) => path === p || (k === 'subpath' && path.startsWith(p + '/')))
  for (const name of [op, op.replace(/^(file-(?:read|write))-.*$/, '$1*')]) {
    const last = rules.filter((r) => r.ops.includes(name) && hit(r.text)).at(-1)
    if (last) return last.deny
  }
  return false
}

/** 이 실행 파일이 샌드박스 밖(no-sandbox)에서 뜨는가: 마지막에 맞는 process-exec 규칙이 정한다 */
export function unsandboxed(profile: string, exec: string): boolean {
  let free = false
  for (const rule of profile.split(/\n(?=\()/)) {
    if (!rule.startsWith('(allow process-exec')) continue
    const hit = [...rule.matchAll(/\(regex #"([^"]+)"\)/g)].some((m) => new RegExp(m[1]).test(exec)) || [...rule.matchAll(/\((literal|subpath) "([^"]+)"\)/g)].some(([, k, p]) => exec === p || (k === 'subpath' && exec.startsWith(p + '/')))
    if (hit) free = rule.includes('(with no-sandbox)')
  }
  return free
}
