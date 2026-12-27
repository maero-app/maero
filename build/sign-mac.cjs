// 앱 안의 실행 파일을 안쪽부터 서명한다 (electron-builder의 mac.sign). 순서는 @electron/osx-sign이 정한다: 깊은 파일부터, 앱 본체가 마지막.
// 여기서는 파일마다 꼭 필요한 권한만 준다. 라이브러리, spawn-helper, 프레임워크 안의 도구에는 아무 권한도 주지 않는다.
const { join, relative } = require('node:path')

/** 앱 안의 경로에 줄 권한 파일. 없으면 null */
function entitlementsFor(app, file) {
  const p = relative(app, file)
  if (p === '' || /^Contents\/MacOS\/[^/]+$/.test(p)) return join(__dirname, 'entitlements.mac.plist')
  if (/^Contents\/Resources\/helpers\/[^/]+\.app(\/Contents\/MacOS\/[^/]+)?$/.test(p)) return join(__dirname, 'entitlements.mac.helper.plist')
  if (/^Contents\/Frameworks\/[^/]+ Helper[^/]*\.app(\/Contents\/MacOS\/[^/]+)?$/.test(p)) return join(__dirname, 'entitlements.mac.inherit.plist')
  return null
}

/** 권한을 파일마다 정한 서명 설정. 빈 배열은 "권한 없음"이다 (값을 비우면 osx-sign이 기본 권한을 넣는다) */
const withEntitlements = (opts) => ({
  ...opts,
  preAutoEntitlements: false,
  optionsForFile: (file) => ({ ...opts.optionsForFile?.(file), hardenedRuntime: true, entitlements: entitlementsFor(opts.app, file) ?? [] })
})

// signAsync만 끝날 때까지 기다린다 (sign은 옛 콜백 함수라 곧바로 돌아온다)
module.exports = async (opts) => (await import('@electron/osx-sign')).signAsync(withEntitlements(opts))
Object.assign(module.exports, { entitlementsFor, withEntitlements })
