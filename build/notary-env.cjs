// 공증 정보(환경 변수)가 한 묶음으로 갖춰졌는지 본다. 값은 읽거나 보여 주지 않는다. 고르는 순서는 electron-builder와 같다.
const SETS = [
  { need: ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'], when: ['APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD'] },
  { need: ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'], when: ['APPLE_API_KEY', 'APPLE_API_KEY_ID', 'APPLE_API_ISSUER'] },
  { need: ['APPLE_KEYCHAIN_PROFILE'], when: ['APPLE_KEYCHAIN_PROFILE'] }
]
exports.notaryProblem = (env) => {
  const set = SETS.find((s) => s.when.some((k) => env[k]))
  if (!set) return '공증 정보가 없습니다. APPLE_KEYCHAIN_PROFILE을 주세요'
  const missing = set.need.filter((k) => !env[k])
  return missing.length ? `공증 정보가 빠졌습니다: ${missing.join(', ')}` : null
}
