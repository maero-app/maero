// `codesign -d --verbose=4`의 글에서 배포용 서명인지 본다 (check-package.mjs)
export const signatureInfo = (out) => ({
  team: /^TeamIdentifier=([A-Z0-9]{10})$/m.exec(out)?.[1] ?? null,
  developerId: /^Authority=Developer ID Application: /m.test(out),
  runtime: /flags=0x[0-9a-f]+\([^)]*\bruntime\b/.test(out),
  timestamp: /^Timestamp=/m.test(out)
})

/** 배포용 서명에서 모자란 것. team은 앱 본체의 팀 */
export function signatureProblems(out, team) {
  const s = signatureInfo(out)
  return [!s.developerId && 'Developer ID 서명이 아님', (!s.team || s.team !== team) && '앱과 팀이 다름', !s.runtime && 'hardened runtime이 꺼짐', !s.timestamp && '시각 도장이 없음'].filter(Boolean)
}
