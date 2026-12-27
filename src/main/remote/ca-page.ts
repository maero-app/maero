// CA 받기 안내 페이지 (HTTP, port+1, LAN 전용). 스크립트 없는 정적 HTML이고 공개 인증서 링크와 지문만 담는다
import { CA_NAME } from '@shared/identity'
import { DISPLAY_NAME } from '@shared/i18n/core'
import type { Lang } from '@shared/i18n/core'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface CaPageInfo {
  /** SHA-256 지문 (AA:BB:...) */
  fingerprint: string
  /** 이 맥 이름 (설명용) */
  hostLabel: string
  /** 설치 후 접속할 HTTPS 주소 (짝 맺기는 앱 화면의 QR로) */
  httpsUrl?: string
  lang?: Lang
}

/** 글이 문단째 들어가는 페이지라 사전 대신 여기에 두 언어를 나란히 둔다 (한쪽이 빠지면 타입 오류) */
type Words = Record<'title' | 'intro' | 'check' | 'next' | 'done' | 'address' | 'ios' | 'android' | 'remove' | 'getProfile' | 'getCert', string>
const WORDS: Record<Lang, Words> = {
  ko: {
    title: `${DISPLAY_NAME.ko} 인증서 설치`,
    intro: `이 폰이 맥의 ${DISPLAY_NAME.ko}에 HTTPS로 안전하게 접속하려면, 맥의 마에로가 만든 로컬 인증 기관(CA) 인증서를 한 번 설치하고 신뢰해야 합니다. 공개 인증서만 받으며 비밀 정보는 없습니다.`,
    check: '설치 전에 아래 지문이 맥의 마에로 화면에 보이는 지문과 같은지 확인하세요. 다르면 설치하지 마세요.',
    getProfile: '프로파일 받기',
    ios: `<li>"이 웹사이트에서 구성 프로파일을 다운로드하려고 합니다" 창에서 <b>허용</b>.</li>
<li>설정 앱 &gt; <b>프로파일이 다운로드됨</b>(또는 일반 &gt; VPN 및 기기 관리) &gt; <b>설치</b>. "확인되지 않음"으로 보이는 것은 정상입니다(서명하지 않은 프로파일).</li>
<li>설정 &gt; 일반 &gt; 정보 &gt; 맨 아래 <b>인증서 신뢰 설정</b> &gt; <b>${CA_NAME}</b>를 켭니다. 이 단계를 빼면 접속되지 않습니다.</li>`,
    getCert: '인증서 받기 (.cer)',
    android: `<li>설정 &gt; 보안 및 개인정보 보호 &gt; 기타 보안 설정 &gt; 암호화 및 사용자 인증 정보 &gt; <b>인증서 설치</b> &gt; <b>CA 인증서</b>.</li>
<li>방금 받은 maero-ca.cer를 고릅니다. (메뉴 이름은 제조사마다 조금 다릅니다)</li>`,
    next: '다음 단계',
    done: '설치를 마쳤으면 맥의 마에로의 <b>원격 접속 &gt; 폰 연결</b> QR을 스캔하세요.',
    address: '주소',
    remove: '필요 없어지면 iPhone은 설정 &gt; 일반 &gt; VPN 및 기기 관리에서 프로파일을 지우면 됩니다.'
  },
  en: {
    title: `Install the ${DISPLAY_NAME.en} certificate`,
    intro: `To connect this phone to ${DISPLAY_NAME.en} on your Mac securely over HTTPS, install and trust the local certificate authority (CA) certificate the app created. You only do this once. The download is a public certificate and contains nothing secret.`,
    check: 'Before you install, check that this fingerprint matches the one shown in maero on the Mac. If it doesn’t, don’t install it.',
    getProfile: 'Get the profile',
    ios: `<li>When asked “This website is trying to download a configuration profile”, tap <b>Allow</b>.</li>
<li>Open Settings &gt; <b>Profile Downloaded</b> (or General &gt; VPN &amp; Device Management) &gt; <b>Install</b>. “Not Verified” is expected because the profile isn’t signed.</li>
<li>Go to Settings &gt; General &gt; About &gt; <b>Certificate Trust Settings</b> at the bottom, and turn on <b>${CA_NAME}</b>. You can’t connect without this step.</li>`,
    getCert: 'Get the certificate (.cer)',
    android: `<li>Settings &gt; Security &amp; privacy &gt; More security settings &gt; Encryption &amp; credentials &gt; <b>Install a certificate</b> &gt; <b>CA certificate</b>.</li>
<li>Choose the maero-ca.cer file you just downloaded. (Menu names vary by manufacturer.)</li>`,
    next: 'Next step',
    done: 'Once it’s installed, scan the QR code under <b>Remote access &gt; Connect a phone</b> in maero on the Mac.',
    address: 'Address',
    remove: 'When you no longer need it, remove the profile in iPhone Settings &gt; General &gt; VPN &amp; Device Management.'
  }
}

export function caPageHtml(i: CaPageInfo): string {
  const lang = i.lang ?? 'ko'
  const t = WORDS[lang]
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title}</title>
<style>
body{font:16px/1.55 -apple-system,system-ui,sans-serif;margin:0;padding:20px;background:#111;color:#eee;max-width:640px}
h1{font-size:20px;margin:0 0 12px}h2{font-size:17px;margin:24px 0 8px}
a.btn{display:block;text-align:center;padding:14px;margin:10px 0;border-radius:10px;background:#2f6feb;color:#fff;text-decoration:none;font-weight:600}
a.alt{background:#333}
code{font:13px ui-monospace,monospace;word-break:break-all;background:#222;padding:2px 4px;border-radius:4px}
ol{padding-left:22px}li{margin:6px 0}.fp{font:13px ui-monospace,monospace;word-break:break-all;background:#222;padding:10px;border-radius:8px}
.warn{color:#f0b429}
</style></head><body>
<h1>${t.title} (${esc(i.hostLabel)})</h1>
<p>${t.intro}</p>
<p class="warn">${t.check}</p>
<div class="fp">SHA-256 ${esc(i.fingerprint)}</div>

<h2>iPhone · iPad</h2>
<a class="btn" href="/ca.mobileconfig">${t.getProfile}</a>
<ol>
${t.ios}
</ol>

<h2>Android</h2>
<a class="btn alt" href="/ca.cer">${t.getCert}</a>
<ol>
${t.android}
</ol>

<h2>${t.next}</h2>
<p>${t.done}${i.httpsUrl ? ` ${t.address}: <code>${esc(i.httpsUrl)}</code>` : ''}</p>
<p>${t.remove}</p>
</body></html>
`
}
