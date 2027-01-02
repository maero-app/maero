// 폰 브라우저용 화면. 서버가 그대로 내려 주는 정적 파일이라 비밀이 없다.
// 클라이언트 코드는 String.raw 안에 있으므로 백틱과 ${ 를 쓰지 않는다. 사용자 텍스트는 textContent로만 그린다.
// CSP(style-src 'self')가 인라인 style 속성과 <style>을 막으므로 모든 모양은 /app.css 클래스로만 준다.
// 아이콘·일러스트는 icons.ts의 SVG 스프라이트를 <use href="#i-이름">으로 쓴다.
import { LIMIT_TEXT } from '@shared/provider-switch'
import { acpMap } from '@shared/acp-agents'
import { createHash } from 'node:crypto'
import { spriteSvg } from './icons'
import { VOICE_CSS, VOICE_JS } from './voice-client'
import { CONVERSATION_CSS, CONVERSATION_JS, CONVERSATION_WORKLET_JS } from './conversation-client'
import { ATTACH_CSS, ATTACH_JS } from './attach-client'
import { TOOLGROUP_CSS, TOOLGROUP_JS } from './toolgroup-client'
import { COPY_CSS, COPY_JS } from './copy-client'
import { MSGSOURCE_CSS, MSGSOURCE_JS } from './msgsource-client'
import { MODE_CSS, MODE_JS } from './mode-client'
import { RESOURCE_CSS, RESOURCE_JS } from './resource-client'
import { RULES_CSS, RULES_JS } from './rules-client'
import { ENTER_JS } from './enter-client'
import { SLASH_CSS, SLASH_JS } from './slash-client'
import { CHAT_TITLE_MAX } from '@shared/chat-title'
import { SNIPPETS_CSS, SNIPPETS_JS } from './snippets-client'
import { LOCK_CSS, LOCK_JS } from './lock-client'
import type { Lang } from '@shared/i18n/core'
import { phoneEn } from '@shared/i18n/phone.en'
import { inLang, phoneText } from './phone-i18n'
import { PUSH_CSS, PUSH_JS, SW_JS } from './push-client'
import { VIEWER_CSS, VIEWER_JS } from './viewer-client'
import { MARKDOWN_CSS, MARKDOWN_JS } from './markdown-client'
import { ARTIFACT_CSS, ARTIFACT_JS } from './artifact-client'
import { PERMSUM_JS } from './permsum-client'
import { SECRET_CSS, SECRET_JS } from './secret-client'
import { PIN_CSS, PIN_JS } from './pin-client'
import { SHOW_CSS, SHOW_JS } from './show-client'
import { LINEAR_CSS } from './linear-css'
import { FAVICON_64, ICON_192, ICON_512, ICON_MASKABLE_512, ICON_VERSION, TOUCH_ICON_180 } from './push-icons'

const INDEX = phoneText(`<!doctype html>
<html lang="__LANG__">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="color-scheme" content="light dark">
<meta name="theme-color" content="#fbfbfc" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0a0b0d" media="(prefers-color-scheme: dark)">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="__APP_NAME__">
<link rel="manifest" href="/manifest.webmanifest?v=${ICON_VERSION}">
<link rel="icon" href="/favicon.png?v=${ICON_VERSION}" type="image/png" sizes="64x64">
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=${ICON_VERSION}" sizes="180x180">
<link rel="stylesheet" href="/app.css">
<title>__APP_NAME__</title>
</head>
<body>
${spriteSvg()}
<section id="login" hidden>
  <form id="loginForm" class="login-box" novalidate>
    <svg class="gx hero" viewBox="0 0 96 96" aria-hidden="true"><use href="#g-link"></use></svg>
    <h1>__APP_NAME__</h1>
    <p class="lead">{{scanTheConnectPhoneQr}}</p>
    <label for="tok" class="lbl">{{pairingCodeOrAccessToken}}</label>
    <div class="field">
      <svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-lock"></use></svg>
      <input id="tok" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="{{pairingCodeOrToken}}" aria-describedby="loginErr">
    </div>
    <p id="loginErr" class="err" role="alert"></p>
    <details id="loginMore" class="more" hidden><summary>{{details}}</summary><p>{{awayFromHomeCheckThat}}</p></details>
    <button id="loginBtn" class="btn primary lg" type="submit">{{connect}}</button>
  </form>
</section>
<section id="app" hidden>
  <div id="net" role="status" hidden></div>
  <div id="ptr" aria-hidden="true"><svg class="ic" viewBox="0 0 24 24"><use href="#i-refresh"></use></svg></div>

  <div id="v-chats" class="view">
    <header class="bar"><div class="bt"><h1 id="chatsH">{{chats}}</h1><p id="chatsSub" class="sub"></p></div><button id="pickAll" class="text-btn acc" type="button" hidden>{{selectAll2}}</button><button id="pickBtn" class="text-btn" type="button" hidden>{{select}}</button><button id="newBtn" class="text-btn acc" type="button" aria-haspopup="dialog"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-plus"></use></svg><span>{{newWord}}</span></button></header>
    <main id="chatsPane" tabindex="-1"></main>
  </div>

  <div id="v-usage" class="view" hidden>
    <header class="bar sub-bar"><button id="usageBack" class="icon-btn" type="button" aria-label="{{backToChats}}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chevron-left"></use></svg></button><div class="bt"><h1>{{usageLeft}}</h1><p id="usageSub" class="sub"></p></div></header>
    <main id="usagePane" tabindex="-1"></main>
  </div>

  <div id="v-perms" class="view" hidden>
    <header class="bar"><div class="bt"><h1>{{approvals}}</h1><p id="permsSub" class="sub"></p></div></header>
    <main id="permsPane" tabindex="-1"></main>
  </div>


  <div id="v-settings" class="view" hidden>
    <header class="bar"><div class="bt"><h1>{{settings}}</h1></div></header>
    <main id="setPane" tabindex="-1"></main>
  </div>

  <div id="v-chat" class="view" hidden>
    <header class="bar chat-bar">
      <button id="back" class="icon-btn" type="button" aria-label="{{backToList}}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chevron-left"></use></svg></button>
      <div class="bt"><h1 id="title">{{chats}}</h1><button id="headBtn" type="button" aria-haspopup="dialog" aria-controls="msheet"><span id="chatSub" class="sub"></span></button></div>
      <button id="amBtn" type="button" aria-haspopup="dialog" aria-controls="setsheet" hidden></button>
      <button id="moreBtn" class="icon-btn" type="button" aria-label="{{more}}" aria-haspopup="menu" aria-expanded="false" aria-controls="moremenu"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-more"></use></svg><span class="rdot" hidden></span></button>
    </header>
    <button id="acctbar" type="button" hidden></button>
    <div id="moremenu" role="menu" aria-label="{{chatMenu}}" hidden></div>
    <main id="msgs" tabindex="-1" aria-live="off"></main>
    <div id="movebar" role="status" hidden></div>
    <section id="bgbar" aria-label="{{activityBar}}" hidden></section>
    <div id="strip" class="none" role="status"></div>
    <div id="progbar" hidden></div>
    <span id="progsay" role="status"></span>
    <form id="composer" autocomplete="off">
      <button id="attachBtn" class="icon-btn round" type="button" aria-label="{{attachPhotosOrFiles}}"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-paperclip"></use></svg></button>
      <button id="modeChip" type="button" hidden></button>
      <button id="stop" class="icon-btn round stop" type="button" aria-label="{{stop}}" hidden><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-stop"></use></svg></button>
      <div class="inwrap"><textarea id="input" rows="1" placeholder="{{message}}" enterkeyhint="enter" aria-label="{{message2}}"></textarea><button id="bigBtn" class="icon-btn" type="button" aria-label="{{expandEditor}}" aria-pressed="false" hidden><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-expand"></use></svg></button></div>
      <button id="mic" class="icon-btn round" type="button" aria-label="{{dictate}}" aria-pressed="false"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-mic"></use></svg></button>
      <button id="talk" class="icon-btn round talk" type="button" aria-label="{{voiceChat}}" hidden><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-voice-wave"></use></svg></button>
      <button id="send" class="icon-btn round send" type="submit" aria-label="{{send}}" disabled hidden><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-send"></use></svg></button>
      <button id="talkTip" type="button" aria-label="{{tryTalkingInsteadDismissTip}}" hidden><span>{{tryTalkingInstead}}</span><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-x"></use></svg></button>
    </form>
  </div>

  <button id="permbar" class="permbar" type="button" hidden></button>
  <nav id="tabs" aria-label="{{navigation}}">
    <button id="tab-chats" class="tab" type="button" aria-current="page"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-chat"></use></svg><span>{{chats}}</span></button>
    <button id="tab-perms" class="tab" type="button"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-inbox"></use></svg><span>{{approvals}}</span></button>
    <button id="tab-settings" class="tab" type="button"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-settings"></use></svg><span>{{settings}}</span><i class="gdot" hidden></i></button>
  </nav>
  <div id="pickbar" hidden><button id="pickDel" class="btn danger lg" type="button" disabled><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><use href="#i-trash"></use></svg><span>{{delete0}}</span></button></div>
  <div id="toast" role="status" aria-live="polite"></div>
</section>
<div id="pushsheet" hidden></div>
<div id="newsheet" hidden></div>
<div id="rulesheet" hidden></div>
<div id="perms" hidden></div>
<div id="setsheet" hidden></div>
<div id="qsheet" hidden></div>
<div id="msheet" hidden></div>
<div id="confirmsheet" hidden></div>
<div id="secsheet" hidden></div>
<div id="lockview" role="dialog" aria-modal="true" aria-label="{{appLock}}" hidden></div>
<script src="/enter.js"></script>
<script src="/slash.js"></script>
<script src="/voice.js"></script>
<script src="/attach.js"></script>
<script src="/lock.js"></script>
<script src="/toolgroup.js"></script>
<script src="/copy.js"></script>
<script src="/msgsource.js"></script>
<script src="/snippets.js"></script>
<script src="/push.js"></script>
<script src="/mode.js"></script>
<script src="/resource.js"></script>
<script src="/rules.js"></script>
<script src="/viewer.js"></script>
<script src="/markdown.js"></script>
<script src="/artifact.js"></script>
<script src="/permsum.js"></script>
<script src="/secret.js"></script>
<script src="/pin.js"></script>
<script src="/show.js"></script>
<script src="/conversation.js"></script>
<script src="/app.js"></script>
</body>
</html>
`)

const CSS = String.raw`/* 디자인 토큰. 이 블록 밖에서는 색·글자 크기·둥글기·그림자 값을 직접 쓰지 않는다 */
:root{color-scheme:light dark;
/* 배경 4단: 바탕 < 묶음 머리(panel) < 면(카드·시트) < 올린 면(칩·입력 보조), 누름·선택은 hover */
--bg:#fbfbfc;--panel:#f4f5f7;--surface:#fff;--raise:#eff0f3;--hover:#e8e9ed;--code:#f4f5f7;
/* 글자 3단: 본문 / 보조 / 흐림(자리 표시·메타). 선: line(구분선) < line-2(카드 테두리) < line-strong(입력·내 메시지 경계, 3:1) */
--ink:#16171a;--ink-2:#4a4e56;--ink-3:#61656e;
--line:#e8e9ec;--line-2:#dcdee2;--line-strong:#868b94;
/* 강조: --acc는 채움(흰 글자), 글자·선택 표시는 --acc-text */
--acc:#5e6ad2;--acc-ink:#fff;--acc-text:#4652c2;--acc-soft:#ebedfa;
--ok:#23704a;--ok-soft:#e5f3ec;--warn:#9a4e08;--warn-soft:#fcf0e5;--bad:#c8323c;--bad-soft:#fbeaeb;--on-bad:#fff;--run:#856000;
--c-claude:#d97757;--c-codex:#16171a;--c-gemini:#3186ff;
/* 메시지: 내 메시지는 테두리 카드, 에이전트 답은 카드 없이 본문 */
--me:#f4f5f7;--me-ink:#16171a;--me-meta:#61656e;
--scrim:rgba(20,20,30,.32);--hold-fill:rgba(0,0,0,.24);
--glass:rgba(255,255,255,.82);--glass-line:rgba(0,0,0,.08);
--shadow-1:0 1px 2px rgba(20,20,40,.08);--shadow-2:0 12px 32px rgba(20,20,40,.18);--shadow-sheet:0 -8px 32px rgba(20,20,40,.16);--shadow:var(--shadow-2);
--photo-bg:#000;--photo-shade:rgba(0,0,0,.55);--on-photo:#fff;--on-photo-mute:rgba(255,255,255,.72);--photo-btn:rgba(255,255,255,.16);--photo-btn-on:rgba(255,255,255,.3);
/* 글자: Linear처럼 촘촘하게(본문 15, 목록 제목 15/500, 메타 12). 입력란은 iOS 확대를 막으려고 16px(--fs-input) */
--sans:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",system-ui,sans-serif;
--mono:ui-monospace,"SF Mono",Menlo,"D2Coding",Consolas,monospace;
--fs-title1:22px;--fs-title2:18px;--fs-title3:17px;--fs-head:15px;--fs-body:15px;--fs-callout:15px;--fs-sub:13px;--fs-foot:12px;--fs-cap:12px;--fs-code:12.5px;--fs-input:16px;
--lh-body:1.5;--lh-head:1.35;--lh-tight:1.2;
/* 간격 4/8 단위, 둥글기(Linear: 6~10, 시트 16), 터치 44 */
--s1:4px;--s2:8px;--s3:12px;--s4:16px;--s5:20px;--s6:24px;--s8:32px;
--r-xs:4px;--r-s:6px;--r-m:8px;--r-l:10px;--r-xl:16px;--pill:999px;--tap:44px;
--sat:env(safe-area-inset-top);--sab:env(safe-area-inset-bottom);--sal:env(safe-area-inset-left);--sar:env(safe-area-inset-right);
/* 글자가 시작해도 되는 맨 위: 상태 표시줄 + 그 아래 iOS 26+ 흐림 구역(약 105pt까지 내려온다). 안전 영역이 없으면(사파리 탭·가로) 0 */
--top:calc(var(--sat) + clamp(min(var(--sat) * 9,34px),var(--sat),44px))}
@media (prefers-color-scheme:dark){:root{
--bg:#0a0b0d;--panel:#111215;--surface:#16171a;--raise:#1d1e22;--hover:#232429;--code:#0d0e10;
--ink:#f2f3f5;--ink-2:#b4b8bf;--ink-3:#8d929b;
--line:#1f2023;--line-2:#2a2c31;--line-strong:#62666e;
--acc:#5e6ad2;--acc-ink:#fff;--acc-text:#9ea6ff;--acc-soft:#1c1f3a;
--ok:#4cb782;--ok-soft:#10261b;--warn:#f2994a;--warn-soft:#2a1d10;--bad:#f07178;--bad-soft:#2c1517;--on-bad:#0a0b0d;--run:#f0bf3c;
--c-codex:#f2f3f5;
--me:#16171a;--me-ink:#f2f3f5;--me-meta:#8d929b;
--scrim:rgba(0,0,0,.55);--hold-fill:rgba(255,255,255,.4);
--glass:rgba(24,25,29,.78);--glass-line:rgba(255,255,255,.10);
--shadow-1:0 1px 2px rgba(0,0,0,.4);--shadow-2:0 12px 32px rgba(0,0,0,.5);--shadow-sheet:0 -8px 32px rgba(0,0,0,.5)}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
html,body{margin:0;height:100%;background:var(--bg);color:var(--ink);font:400 var(--fs-callout)/var(--lh-body) var(--sans);letter-spacing:-.01em;-webkit-text-size-adjust:100%;overscroll-behavior:none;word-break:keep-all;overflow-wrap:anywhere}
[hidden]{display:none!important}
.sprite{position:absolute;width:0;height:0;overflow:hidden}
h1,h2,p{margin:0}
:focus-visible{outline:3px solid var(--acc);outline-offset:2px;border-radius:var(--r-s)}
.ic{width:22px;height:22px;flex:none;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.gx{fill:none;stroke:currentColor;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}
.icw{display:inline-flex;flex:none}.icw .ic{width:18px;height:18px}
.spin{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}

/* 버튼 */
button{font:inherit;color:inherit;margin:0;cursor:pointer;touch-action:manipulation}
button:disabled{cursor:default}
.btn{min-height:var(--tap);padding:0 var(--s4);border-radius:var(--r-m);border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);font-weight:600;font-size:var(--fs-callout);display:inline-flex;align-items:center;justify-content:center;gap:var(--s2)}
.btn.lg{min-height:52px;font-size:var(--fs-head)}
.btn.danger{background:var(--bad);border-color:var(--bad);color:var(--on-bad)}
.btn.quiet{border-color:transparent;background:var(--raise)}
.btn.primary{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.btn.primary:disabled{opacity:.55}
.btn.ghost{background:transparent}
.btn:active{transform:scale(.98)}
.icon-btn{width:var(--tap);height:var(--tap);flex:none;border:0;background:transparent;border-radius:50%;display:inline-grid;place-items:center;padding:0;color:var(--ink)}
.icon-btn.round{background:var(--surface);border:1px solid var(--line-strong);color:var(--ink-2)}
.icon-btn:active{background:var(--acc-soft)}
.text-btn{min-height:var(--tap);display:inline-flex;align-items:center;gap:var(--s1);padding:0 var(--s3);border:0;background:transparent;color:var(--ink-2);font-size:var(--fs-sub);font-weight:600;border-radius:var(--r-s)}
.text-btn .ic{width:18px;height:18px}

/* 로그인 */
#login{min-height:100%;display:flex;align-items:center;justify-content:center;padding:calc(var(--sat) + 24px) calc(var(--sar) + 24px) calc(var(--sab) + 24px) calc(var(--sal) + 24px)}
.login-box{width:100%;max-width:400px;display:flex;flex-direction:column;gap:10px}
.login-box .hero{width:112px;height:112px;color:var(--acc-text);margin:0 0 6px -6px}
.login-box h1{font-size:var(--fs-title1);line-height:1.2;font-weight:800;letter-spacing:-.03em}
.lead{color:var(--ink-2);font-size:var(--fs-sub);margin-bottom:14px}
.lbl{font-size:var(--fs-sub);font-weight:700;margin-top:4px}
.field{display:flex;align-items:center;gap:10px;background:var(--surface);border:1px solid var(--line-strong);border-radius:var(--r-m);padding:0 14px;min-height:54px;color:var(--ink-2)}
.field:focus-within{border-color:var(--acc);color:var(--acc-text)}
.field input{flex:1;min-width:0;border:0;background:transparent;outline:0;color:var(--ink);font:inherit;font-size:var(--fs-input);min-height:52px}
.err{color:var(--bad);font-size:var(--fs-sub);min-height:21px;font-weight:600}
.login-box .btn{margin-top:2px}

/* 앱 뼈대: 키보드가 올라오면 --vh가 줄어 입력창이 키보드 바로 위에 남는다.
   .full(홈 화면 앱 + 키보드 닫힘): iOS 26+가 뷰포트를 위 안전 영역만큼 짧게 알려 바닥에 틈이 생기는 버그(WebKit 301108·301994)를 메운다.
   뷰포트가 정상이면 100lvh = 100dvh라 그대로다. 고정(fixed) 시트는 짧은 뷰포트에서 잘린다는 보고가 있어 --vh를 그대로 쓴다 */
#app{position:relative;display:flex;flex-direction:column;height:var(--vh,100dvh);padding:0 var(--sar) 0 var(--sal);overflow:hidden}
.full #app{height:min(100lvh,calc(100dvh + var(--sat)))}
.view{flex:1;min-height:0;display:flex;flex-direction:column}
.bar{flex:none;display:flex;align-items:center;gap:var(--s1);padding:max(var(--top),14px) var(--s2) var(--s2) var(--s4);background:var(--bg)}
.bar .bt{flex:1;min-width:0}
.bar h1{font-size:var(--fs-title1);line-height:var(--lh-tight);font-weight:800;letter-spacing:-.03em}
.sub{font-size:var(--fs-sub);color:var(--ink-2);display:flex;align-items:center;gap:6px;min-height:22px}
.chat-bar{min-height:calc(var(--top) + 52px);padding:var(--top) var(--s1) 0;gap:0;border-bottom:1px solid var(--line);background:var(--surface)}
.chat-bar h1{font-size:var(--fs-head);line-height:var(--lh-head);font-weight:700;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.chat-bar .bt{padding:var(--s1) 0;position:relative}
/* 상태 줄(상태 · 에이전트 · 모델 · 추론)을 누르면 모델 시트. 제목 줄까지 눌리게 터치 영역을 .bt 전체로 넓힌다 */
#headBtn{display:flex;width:100%;min-width:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-align:left}
#headBtn::after{content:"";position:absolute;inset:0}
#headBtn .chev .ic{width:14px;height:14px}
#headBtn.flash .sub{color:var(--acc-text)}
/* 키보드가 올라오면 헤더를 제목 한 줄(44px)로 접는다 */
.kb .chat-bar{min-height:calc(var(--top) + 44px)}
.kb #headBtn{display:none}
.chat-bar .sub{font-size:var(--fs-foot);min-height:18px;white-space:nowrap;overflow:hidden;gap:var(--s1)}
.chat-bar .sub>*{flex:none}.chat-bar .sub>.agt{flex:0 9 auto;min-width:2.6em;overflow:hidden;text-overflow:ellipsis}.chat-bar .sub>.mdl{flex:0 1 auto;min-width:2.6em;overflow:hidden;text-overflow:ellipsis}.chat-bar .sub>.eff{flex:0 999 auto;min-width:0;overflow:hidden}.eff .dotsep{display:inline-block;vertical-align:middle;margin-right:var(--s1)}
/* 이 대화가 쓰는 Claude 계정 (계정이 둘 이상일 때만). 제목 아래 줄은 좁아 머리 밑에 한 줄을 따로 둔다. 길면 줄을 바꾸고 자르지 않는다 */
#acctbar{flex:none;position:relative;display:flex;align-items:center;gap:var(--s2);width:100%;min-height:34px;padding:5px var(--s4);border:0;border-bottom:1px solid var(--line);background:var(--bg);color:var(--ink-2);font:500 var(--fs-foot)/1.4 var(--sans);text-align:left}
#acctbar[hidden],.kb #acctbar,.low #acctbar{display:none}
#acctbar::after{content:"";position:absolute;inset:-2px 0 -8px;z-index:1}
#acctbar:active{background:var(--acc-soft)}
#acctbar .t{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:0 var(--s2);overflow-wrap:anywhere}
#acctbar .t>*{min-width:0}
#acctbar .w{color:var(--ink-3)}
#acctbar .go{color:var(--ink-3)}#acctbar .go .ic{width:14px;height:14px}
main{flex:1;min-height:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
main:focus{outline:0}
#ptr{position:absolute;left:50%;top:max(var(--top),8px);z-index:3;width:40px;height:40px;margin-left:-20px;border-radius:50%;background:var(--surface);border:1px solid var(--line);display:grid;place-items:center;color:var(--acc-text);opacity:0;transform:translateY(calc(var(--pull,0) * 1px - 56px));pointer-events:none}
#ptr.on{opacity:1}#ptr.busy .ic{animation:spin .9s linear infinite}

/* 연결 상태 띠 */
#net{flex:none;display:flex;align-items:center;gap:10px;padding:max(var(--top),8px) 14px 8px;font-size:var(--fs-sub);font-weight:600;background:var(--warn-soft);color:var(--warn);border-bottom:1px solid var(--line)}
#net.off{background:var(--bad-soft);color:var(--bad)}#net.ok{background:var(--ok-soft);color:var(--ok)}
#net span.t{flex:1;min-width:0}
#net .alts{display:flex;flex-wrap:wrap;gap:6px;width:100%}
#net{flex-wrap:wrap}
#net button{min-height:44px;padding:0 12px;border-radius:var(--pill);border:1px solid currentColor;background:transparent;color:inherit;font-size:var(--fs-foot);font-weight:700}
#net:not([hidden]) ~ .view .bar{padding-top:10px}
#net:not([hidden]) ~ .view .chat-bar{padding-top:0;min-height:52px}
/* sticky·fixed로는 이 흐림이 꺼지지 않는다: 홈 화면 앱이 black-translucent로 설치돼 있으면 불투명 고정 머리 줄이 있어도 흐림이 남는다(--top으로 비켜 간다) */

/* 채팅 목록 */
#usagePane,#chatsPane{padding:var(--s1) var(--s4) var(--s6);display:flex;flex-direction:column;gap:var(--s3)}
.group{display:flex;flex-direction:column;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);overflow:hidden}
/* 목록이 화면보다 길 때 그룹·행이 flex로 눌려 겹치지 않게 (overflow:hidden이면 flex 최소 높이가 0이 된다) */
.group,.group > *{flex-shrink:0}
.row{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:68px;padding:10px var(--s4) 10px var(--s3);border:0;background:transparent;color:var(--ink);text-align:left;position:relative}
.row:active{background:var(--acc-soft)}
.row + .row::before{content:"";position:absolute;top:0;left:68px;right:0;border-top:1px solid var(--line)}
.row.child{padding-left:40px}
/* 지난 지휘자 작업 */
.past{display:flex;flex-direction:column;flex-shrink:0;margin-top:var(--s4)}
.past-none{font-size:var(--fs-sub);color:var(--ink-2);padding:var(--s1) var(--s4) var(--s3)}
.past-more{width:100%;justify-content:center}
.past .row.off .t,.past .row.off .mark{opacity:.6}
.row.child .mark{width:36px;height:36px;border-radius:var(--r-s)}
.row.child .mark .ic{width:20px;height:20px}
.row.child::after{content:"";position:absolute;left:22px;top:0;bottom:50%;width:12px;border-left:2px solid var(--line-strong);border-bottom:2px solid var(--line-strong);border-bottom-left-radius:var(--r-s)}
.row.child + .row.child::before,.row.child::before{left:88px}
.mark{flex:none;width:44px;height:44px;border-radius:var(--r-m);background:var(--raise);border:1px solid var(--line);display:grid;place-items:center;color:var(--ink)}
.mark .ic{width:24px;height:24px}
.mark.run{background:var(--acc-soft);border-color:var(--acc);color:var(--acc-text)}
.row .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.row .t{font-size:var(--fs-head);font-weight:700;line-height:var(--lh-head);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;letter-spacing:-.02em}
.text-btn.acc{color:var(--acc-text);font-weight:700}
#newsheet{position:fixed;inset:0;z-index:19;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#rulesheet{position:fixed;inset:0;z-index:19;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
#newsheet .ags{display:flex;flex-direction:column;gap:10px}
.ag{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:72px;padding:10px var(--s3);border:1px solid var(--line);border-radius:var(--r-m);background:var(--bg);text-align:left;color:var(--ink)}
.ag:active{background:var(--acc-soft);border-color:var(--acc)}
.ag[aria-busy=true]{opacity:.6}
.ag .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ag .t{font-size:var(--fs-head);font-weight:700;letter-spacing:-.02em}
.ag .m{font-size:var(--fs-foot);color:var(--ink-2);line-height:1.4}
.ag .m.warn{color:var(--warn);font-weight:600}.ag .m.bad{color:var(--bad);font-weight:600}
.ag .go{color:var(--ink-3)}
.ag[aria-pressed=true]{background:var(--acc-soft);border-color:var(--acc)}.ag[aria-pressed=true] .go{color:var(--acc-text)}
/* 새로 만들기·프로젝트 고르기 (같은 시트 자리) */
.nform,.plist{display:flex;flex-direction:column;gap:var(--s2);flex-shrink:0}
.psec{font-size:var(--fs-sub);font-weight:700;color:var(--ink-2);margin:var(--s2) 0 0}
.prow,.pline{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:48px;padding:0 var(--s3);border:1px solid var(--line);border-radius:var(--r-m);background:var(--bg);color:var(--ink);text-align:left}
.prow .ic,.pline .ic{width:20px;height:20px}
.prow .t,.pline .t{flex:1;min-width:0;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.prow .n,.pline .n{flex:none;font-size:var(--fs-foot);color:var(--ink-2)}
.prow .go,.pline .go{color:var(--ink-3)}
.prow:active{background:var(--acc-soft)}.prow:disabled{opacity:.55}
.prow[aria-pressed=true]{background:var(--acc-soft);border-color:var(--acc)}.prow[aria-pressed=true] .go{color:var(--acc-text)}
.pline{flex-shrink:0;padding:0 var(--s4);border-width:0 0 1px;border-radius:0;background:transparent}.pline:active{background:var(--acc-soft)}
.pq,.pnew input{width:100%;min-width:0;min-height:var(--tap);padding:0 var(--s3);border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--bg);color:var(--ink);font:inherit;font-size:var(--fs-input);flex-shrink:0}
.pq::placeholder,.pnew input::placeholder{color:var(--ink-3)}
.pnew{display:flex;gap:var(--s2);flex-shrink:0}.pnew input{flex:1 1 0;width:auto}.pnew .btn{flex:none}
#newsheet .note.bad{color:var(--bad);font-weight:600}
#newsheet .kinds button{flex:1}
#newsheet .accts button{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#newsheet .start{width:100%;min-height:52px;font-size:var(--fs-head)}
.row .m .cut{max-width:9em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#newsheet .note,#rulesheet .note{font-size:var(--fs-foot);color:var(--ink-2);line-height:1.5}
#rulesheet textarea{width:100%;resize:none;border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--bg);color:var(--ink);font:inherit;font-size:var(--fs-input);line-height:var(--lh-body);padding:var(--s3)}
#rulesheet textarea::placeholder,.snp-f textarea::placeholder,.snp-f input::placeholder{color:var(--ink-3)}
#rulesheet .acts,.sheet .sticky{position:sticky;bottom:calc(-1 * var(--sab) - 18px);margin:0 calc(-1 * var(--s5)) calc(-1 * var(--sab) - 18px);padding:var(--s3) var(--s5) calc(var(--sab) + 18px);background:var(--surface);border-top:1px solid var(--line);z-index:1}
#rulesheet .acts{display:flex;gap:10px}
.kb .sheet .sticky,.kb #rulesheet .acts{bottom:-18px;margin-bottom:-18px;padding-bottom:var(--s3)}
#rulesheet .acts button{flex:1;min-height:48px;border-radius:var(--r-m);border:1px solid var(--line-strong);background:var(--surface);color:var(--ink);font-weight:700}
#rulesheet .acts .save{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
#rulesheet .acts button:disabled{opacity:.5}
#rulesheet .cntl{font-size:var(--fs-foot);color:var(--ink-2)}#rulesheet .cntl.bad{color:var(--bad);font-weight:700}
/* 기본 프롬프트: 새 대화 시트의 표시·이번만 빼기, 새 대화의 고르기 줄 */
.dprow{display:flex;align-items:center;gap:10px;min-height:var(--tap);font-size:var(--fs-sub);font-weight:600;color:var(--ink)}
.dprow input{width:22px;height:22px;flex:none;margin:0;accent-color:var(--acc)}
.dprow .t{flex:1}
.dpnote{display:flex;align-items:flex-start;gap:var(--s2);font-size:var(--fs-foot);color:var(--ink-2);line-height:1.45}
.dpnote.on{color:var(--acc-text);font-weight:600}
.dpseg{display:flex;gap:6px;flex-wrap:wrap}
.dpseg button{min-height:var(--tap);padding:0 var(--s3);border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--surface);color:var(--ink-2);font-weight:700;font-size:var(--fs-sub)}
.dpseg button[aria-pressed=true]{background:var(--acc-soft);border-color:var(--acc);color:var(--acc-text)}
.dpseg button .o{font-weight:600;font-size:var(--fs-foot);margin-left:4px}
.row .m{font-size:var(--fs-foot);color:var(--ink-2);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.row .go{color:var(--ink-3);width:18px;height:18px}
/* 채팅 탭: 지난 일반 채팅 */
.row.log{align-items:flex-start;padding-top:var(--s3);padding-bottom:var(--s3)}
.row.log .mark{margin-top:2px}
.row.log .go{align-self:center}
/* 목록 행 왼쪽 밀기: 행이 밀리면 오른쪽에 수정(중립)·삭제(빨강) 버튼이 드러난다 (버튼은 밀 때만 보인다). 삭제가 없는 행은 수정만 */
.sw{position:relative;overflow:hidden;flex-shrink:0}
.sw > .row{background:var(--surface);transition:transform .2s ease-out;touch-action:pan-y}
.sw > .row:active{background:var(--acc-soft)}
.sw.drag > .row{transition:none}
.sw + .sw > .row::before{content:"";position:absolute;top:0;left:68px;right:0;border-top:1px solid var(--line)}
.sw .del,.sw .edit{position:absolute;top:0;right:0;bottom:0;width:76px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border:0;font-size:var(--fs-foot);font-weight:700;visibility:hidden}
.sw .del{background:var(--bad);color:var(--on-bad)}
.sw .edit{background:var(--raise);color:var(--ink)}
.sw .edit.two{right:76px}
.sw.on .del,.sw.drag .del{visibility:visible}
.sw.on .edit,.sw.drag .edit{visibility:visible}
/* 즐겨찾기: 밀면 나오는 맨 왼쪽 버튼(오른쪽 버튼 수만큼 밀린다)과 줄의 별 */
.sw .favb{position:absolute;top:0;right:76px;bottom:0;width:76px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border:0;font-size:var(--fs-foot);font-weight:700;visibility:hidden;background:var(--acc);color:var(--acc-ink)}
.sw .favb.far{right:152px}
.sw.on .favb,.sw.drag .favb{visibility:visible}
.favmk{display:inline-flex;flex:none;color:var(--acc-text)}
.favmk .ic{width:14px;height:14px;fill:currentColor}
/* 한 묶음 안에서 접힌 작업자 줄 다음에 다른 대화가 오면 줄을 긋는다 */
.fold + .sw > .row:not(.child)::before{content:"";position:absolute;top:0;left:var(--s4);right:0;border-top:1px solid var(--line)}
/* 선택 삭제: 줄 앞 체크 원(줄 전체가 누르는 곳), 실행 중인 줄은 흐리게. 아래 탭 바 자리에 삭제 바 */
.row.log{-webkit-user-select:none;user-select:none}
.pick{flex:none;align-self:center;width:24px;height:24px;border-radius:50%;border:1.5px solid var(--line-strong);display:grid;place-items:center;color:transparent}
.pick .ic{width:16px;height:16px;stroke-width:2.5}
.pick.on{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.row.log.no-pick{opacity:.5}
#v-chats.picking #newBtn,#v-chats.picking .row .go{display:none}
#pickbar{flex:none;display:flex;padding:var(--s2) var(--s4) calc(var(--sab) + var(--s2));border-top:1px solid var(--line);background:var(--surface)}
#pickbar .btn{flex:1}
#pickbar .btn:disabled{opacity:.45}
.row.log .top{display:flex;align-items:baseline;gap:var(--s2);min-width:0}
.row.log .t{flex:1;min-width:0;display:block;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.row.log .tm{flex:none;font-size:var(--fs-foot);color:var(--ink-2);font-variant-numeric:tabular-nums}
.row .lt{font-size:var(--fs-sub);color:var(--ink-2);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
/* 채팅 상세: 시작·마지막 전체 시각 */
.loginfo{align-self:center;max-width:100%;font-size:var(--fs-foot);line-height:1.4;color:var(--ink-2);font-variant-numeric:tabular-nums;display:flex;flex-wrap:wrap;justify-content:center;gap:2px var(--s3);padding:var(--s1) var(--s3);background:var(--raise);border-radius:var(--r-s)}
.loginfo b{font-weight:600;color:var(--ink)}
#moremenu .info{display:flex;flex-direction:column;gap:2px;padding:var(--s2) var(--s3);font-size:var(--fs-foot);line-height:1.4;color:var(--ink-2);font-variant-numeric:tabular-nums}
#moremenu .info b{font-weight:600;color:var(--ink)}
.row .unr{display:inline-flex;align-items:center;gap:4px;font-weight:700;color:var(--acc-text)}
.row .unr i{width:8px;height:8px;border-radius:50%;background:var(--acc)}
.row .live{display:inline-flex;align-items:center;gap:4px;font-weight:700;color:var(--acc-text)}
.mt{font-size:var(--fs-foot);color:var(--ink-3);font-variant-numeric:tabular-nums;padding:0 var(--s1);align-self:center;display:inline-flex;align-items:center;gap:var(--s1)}
.mt .icw .ic{width:14px;height:14px}
.mwrap.user > .mt{align-self:flex-end}
.mwrap.assistant > .mt{align-self:flex-start}
.st{display:inline-flex;align-items:center;gap:4px;font-weight:700;color:var(--ink-2)}
.st.running,.st.background{color:var(--acc-text)}.st.done{color:var(--ok)}.st.failed{color:var(--bad)}.st.stopped{color:var(--warn)}
.dotsep{width:3px;height:3px;border-radius:50%;background:var(--ink-2);opacity:.6}
.empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:var(--s2);padding:48px var(--s6);color:var(--ink-2)}
.empty .gx{width:104px;height:104px;color:var(--ink-2);margin-bottom:8px}
.empty h2{font-size:var(--fs-title3);font-weight:700;color:var(--ink)}
.empty p{font-size:var(--fs-sub);max-width:26em}
.empty p.aside{font-size:var(--fs-foot);color:var(--ink-2);display:flex;gap:6px;align-items:flex-start;text-align:left;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-m);padding:10px var(--s3);margin-top:var(--s2)}
.empty .btn{margin-top:12px}

/* 한도 */
.ucard{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);padding:16px;display:flex;flex-direction:column;gap:14px}
.ucard .hd{display:flex;align-items:center;gap:12px}
.ucard .hd .n{flex:1;font-size:var(--fs-head);font-weight:700}
.tag{display:inline-flex;align-items:center;gap:4px;font-size:var(--fs-foot);font-weight:700;padding:3px 10px 3px 8px;border-radius:var(--pill);background:var(--raise);color:var(--ink-2)}
.tag.hit{background:var(--bad-soft);color:var(--bad)}.tag.warn{background:var(--warn-soft);color:var(--warn)}.tag.ok{background:var(--ok-soft);color:var(--ok)}
.win{display:flex;flex-direction:column;gap:6px}
.win .l{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:var(--fs-sub);font-weight:600}
.win .l b{font-size:var(--fs-sub);font-variant-numeric:tabular-nums}
.win .r{font-size:var(--fs-foot);color:var(--ink-2)}
progress{-webkit-appearance:none;appearance:none;width:100%;height:10px;border:0;border-radius:var(--pill);background:var(--raise);overflow:hidden;color:var(--acc-text)}
progress::-webkit-progress-bar{background:var(--line);border-radius:var(--pill)}
progress::-webkit-progress-value{background:var(--acc);border-radius:var(--pill)}
progress::-moz-progress-bar{background:var(--acc);border-radius:var(--pill)}
progress.warn::-webkit-progress-value{background:var(--warn)}progress.warn::-moz-progress-bar{background:var(--warn)}
progress.hit::-webkit-progress-value{background:var(--bad)}progress.hit::-moz-progress-bar{background:var(--bad)}
.note{font-size:var(--fs-sub);color:var(--ink-2);display:flex;gap:8px;align-items:flex-start}
.ucard .btn.retry{align-self:flex-start}
.ucard .hd .acct{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-sub);color:var(--ink-2)}
.ucard .acctat,.uothers .r{font-size:var(--fs-foot);color:var(--ink-2)}
.uothers{display:flex;flex-direction:column;gap:4px;border-top:1px solid var(--line);padding-top:10px}

/* 하단 탭 */
#tabs{flex:none;display:flex;background:var(--surface);border-top:1px solid var(--line);padding:0 8px var(--sab)}
.tab{flex:1;min-height:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;border:0;background:transparent;color:var(--ink-2);font-size:var(--fs-foot);font-weight:700;position:relative}
.tab[aria-current=page]{color:var(--acc-text)}
.tab[aria-current=page]::before{content:"";position:absolute;top:0;width:34px;height:3px;border-radius:0 0 3px 3px;background:var(--acc)}
.tab .badge{position:absolute;top:6px;left:calc(50% + 8px);min-width:18px;height:18px;border-radius:var(--pill);background:var(--bad);color:var(--on-bad);font-size:var(--fs-cap);line-height:18px;text-align:center;padding:0 5px}

/* 채팅 */
#v-chat{background:var(--bg)}
#msgs{padding:var(--s4) var(--s4) var(--s3);display:flex;flex-direction:column;gap:var(--s3)}
/* 대화가 화면보다 길어도 줄이지 않는다: overflow:hidden인 칸(도구 카드)은 높이가 0까지 눌린다 */
#msgs>*{flex-shrink:0}
.who{display:flex;align-items:center;gap:var(--s2);font-size:var(--fs-foot);font-weight:700;color:var(--ink-2);margin-top:var(--s2)}
.who .mark{width:24px;height:24px;border-radius:var(--r-xs)}.who .mark .ic{width:15px;height:15px}
.msg{white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font-size:var(--fs-body);line-height:var(--lh-body);max-width:100%}
.msg.user{align-self:flex-end;max-width:100%;background:var(--me);color:var(--me-ink);padding:10px var(--s4);border-radius:var(--r-l) var(--r-l) var(--r-xs) var(--r-l)}
.mwrap.queued .msg.user{background:transparent;color:var(--ink);border:1px dashed var(--line-strong)}
.msg.assistant{align-self:stretch;padding:0;white-space:normal}
.msg.error{align-self:stretch;display:flex;gap:10px;align-items:flex-start;background:var(--bad-soft);color:var(--bad);border:1px solid var(--bad);padding:10px var(--s3);border-radius:var(--r-m);font-size:var(--fs-sub);font-weight:600}
.msg.notice{align-self:center;color:var(--ink-2);font-size:var(--fs-foot);text-align:center;background:var(--surface);border:1px solid var(--line);border-radius:var(--pill);padding:3px var(--s3)}
.code{display:block;font:var(--fs-code)/1.5 var(--mono);white-space:pre;overflow-x:auto;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-s);padding:10px 12px;margin:6px 0;-webkit-overflow-scrolling:touch}
.tool{align-self:stretch;display:flex;align-items:center;gap:var(--s2);min-height:32px;padding:5px 10px;border-radius:var(--r-s);background:var(--raise);border:0;font:var(--fs-foot)/1.4 var(--mono);color:var(--ink-2)}
.tool b{color:var(--ink);font-weight:700;flex:none}
.tool .x{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tool.running .icw{color:var(--acc-text)}.tool.done .icw{color:var(--ok)}.tool.failed{border-color:var(--bad)}.tool.failed .icw{color:var(--bad)}
.genimg{align-self:stretch;margin:0;display:flex;flex-direction:column;gap:6px}
.genimg img{display:block;max-width:100%;height:auto;border-radius:var(--r-m);border:1px solid var(--line);background:var(--surface);-webkit-touch-callout:default;-webkit-user-select:auto;user-select:auto}
.genimg figcaption{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:var(--fs-foot);color:var(--ink-2)}
.genimg figcaption.miss{justify-content:flex-start;padding:8px 12px;border:1px dashed var(--line);border-radius:var(--r-s)}
.genimg .btn{display:inline-flex;align-items:center;gap:6px;min-height:var(--tap);padding:0 14px;text-decoration:none}
/* 진행 줄 (맥의 ProgressLine): 대화 맨 아래, 위로 올려 읽는 중이면 입력란 위(#progbar) */
/* 새로 시작·요약한 자리: 얇은 선 사이의 작은 글 */
.msg.divider{align-self:stretch;max-width:none;display:flex;align-items:center;gap:var(--s3);padding:var(--s1) 0;background:transparent;color:var(--ink-2);font-size:var(--fs-foot);line-height:1.4;text-align:center}
.msg.divider::before,.msg.divider::after{content:"";flex:1;min-width:var(--s4);height:1px;background:var(--line-strong)}
.prog{align-self:stretch;font-size:var(--fs-foot);color:var(--ink-2);font-variant-numeric:tabular-nums}
.prog .pl{display:flex;align-items:center;gap:var(--s2);min-height:28px}
.prog .icw{flex:none;color:var(--run)}.prog.off .icw{color:var(--bad)}
.prog .ic{width:16px;height:16px}
.prog b{flex:none;font-weight:600;color:var(--run)}.prog.off b{color:var(--bad)}
.prog .pd{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--mono)}
.prog.cmp b{flex:0 1 auto;min-width:0}
.prog .pt{flex:none}
.prog .pn{padding-left:calc(16px + var(--s2))}
#progsay{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#progbar{flex:none;padding:var(--s1) var(--s4) var(--s2)}
#progbar[hidden],.prog [hidden]{display:none}
.hint{align-self:center;color:var(--ink-2);font-size:var(--fs-sub);text-align:center;padding:40px 24px}
.hint .gx{width:88px;height:88px;display:block;margin:0 auto 8px}
.hint .btn{margin-top:14px}
.syncline{align-self:center;display:flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:var(--s2);color:var(--ink-2);font-size:var(--fs-sub);text-align:center;min-height:44px}
/* 답과 따로 도는 일: 한 줄 요약, 누르면 제목과 경과 시간 (맥의 ActivityBar) */
#movebar{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:var(--s1) var(--s3);margin:0 10px var(--s2);padding:var(--s2) var(--s3);border:1px solid var(--line);border-radius:var(--r-m);background:var(--surface);font-size:var(--fs-foot);color:var(--ink-2)}
#movebar[hidden],.kb #movebar{display:none}
#movebar .t{flex:1 1 12em;min-width:0;overflow-wrap:anywhere}
#movebar .btn{flex:none;min-height:var(--tap)}
#bgbar{flex:none;margin:0 10px var(--s2);border:1px solid var(--line);border-radius:var(--r-m);background:var(--surface);font-size:var(--fs-foot);color:var(--ink-2)}
#bgbar[hidden],.kb #bgbar{display:none}
#bgbar .bghead{width:100%;min-height:var(--tap);display:flex;align-items:center;gap:var(--s2);padding:0 var(--s3);border:0;background:none;color:inherit;font:inherit;font-weight:600;text-align:left}
#bgbar .bghead .bgsum{flex:1;min-width:0;padding:var(--s1) 0;font-variant-numeric:tabular-nums}
#bgbar .bghead>.icw:first-child{color:var(--acc-text)}
#bgbar .bghead .ic{width:16px;height:16px}
#bgbar .bghead[aria-expanded=true] .bgchev{transform:rotate(90deg)}
#bgbar ul{list-style:none;margin:0;padding:var(--s1) var(--s3) var(--s2);border-top:1px solid var(--line);max-height:30vh;overflow-y:auto}
#bgbar li{display:flex;align-items:baseline;gap:var(--s3);padding:var(--s1) 0}
#bgbar .bgname{flex:1;min-width:0;color:var(--ink);overflow-wrap:anywhere}
#bgbar .bgtime{flex:none;font-variant-numeric:tabular-nums}
#strip{flex:none;display:flex;align-items:center;gap:var(--s2);padding:0 var(--s4);font-size:var(--fs-foot);font-weight:600;color:var(--ink-2);min-height:0}
#strip:not(.none){min-height:44px}
#strip .qbtn[hidden]{display:none}
#strip .rec{color:var(--bad)}
#strip .qbtn{margin-left:auto;flex:none;min-height:36px;display:inline-flex;align-items:center;gap:6px;padding:0 var(--s3);border-radius:var(--pill);border:1px solid var(--warn);background:var(--warn-soft);color:var(--warn);font-size:var(--fs-foot);font-weight:700;position:relative}
#strip .qbtn::after{content:"";position:absolute;inset:-4px 0}
#composer{flex:none;display:flex;align-items:flex-end;gap:var(--s2);padding:var(--s2) 10px calc(var(--s2) + var(--sab));background:var(--bg)}
#composer .inwrap{flex:1;min-width:0;display:flex}
.kb #composer{padding-bottom:8px}
#input{flex:1;min-width:0;resize:none;max-height:min(170px,calc(var(--vh,100dvh) * .3));min-height:var(--tap);font:inherit;font-size:var(--fs-input);line-height:1.4;color:var(--ink);background:var(--surface);border:1px solid var(--line-strong);border-radius:22px;padding:9px var(--s4);outline:0;overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}
#input:focus{border-color:var(--acc)}
#input::placeholder{color:var(--ink-3)}
#composer .send{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
#composer .send:disabled{background:var(--surface);border-color:var(--line-strong);color:var(--ink-3)}
#composer .send.queue{background:var(--warn-soft);border-color:var(--warn);color:var(--warn)}
#composer .stop{background:var(--bad);border-color:var(--bad);color:var(--on-bad)}
#composer .stop .ic{fill:currentColor}
#composer .talk{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
/* 처음 한 번 보이는 안내. 다른 안내가 떠 있거나 글을 쓰는 동안에는 가리지 않게 숨긴다 */
#composer{position:relative}
#talkTip{position:absolute;right:0;bottom:calc(100% + var(--s2));z-index:3;min-height:var(--tap);display:flex;align-items:center;gap:var(--s2);padding:0 var(--s3);border:0;border-radius:var(--r-m);background:var(--ink);color:var(--bg);font-size:var(--fs-sub);font-weight:600;white-space:nowrap;box-shadow:var(--shadow-2)}
#talkTip::after{content:"";position:absolute;right:20px;top:100%;border:6px solid transparent;border-top-color:var(--ink);border-bottom:0}
#talkTip .ic{width:16px;height:16px}
.kb #talkTip,#bgbar:not([hidden]) ~ #composer #talkTip,#strip:not(.none) ~ #composer #talkTip,#progbar:not([hidden]) ~ #composer #talkTip,#voiceStatus:not([hidden]) ~ #composer #talkTip,#attachBtn[aria-expanded=true] ~ #talkTip{display:none}
#msgs:has(.prog) ~ #composer #talkTip{display:none}
/* 켜 둔 일(이미지 만들기): 누르면 꺼진다 */
#modeChip{flex:none;min-height:var(--tap);display:inline-flex;align-items:center;gap:6px;padding:0 var(--s3);border:0;border-radius:var(--r-m);background:var(--acc-soft);color:var(--acc-text);font-size:var(--fs-sub);font-weight:600;white-space:nowrap}
#modeChip .ic{width:18px;height:18px}
#mic[aria-pressed=true]{background:var(--bad-soft);border-color:var(--bad);color:var(--bad);animation:pulse 1.4s infinite}
@keyframes pulse{50%{box-shadow:0 0 0 7px var(--bad-soft)}}

/* 토스트 */
#toast{position:absolute;left:14px;right:14px;bottom:calc(var(--sab) + 76px);transition:none;display:flex;flex-direction:column;gap:8px;pointer-events:none;z-index:5;align-items:center}
.toast{display:flex;gap:10px;align-items:center;max-width:420px;background:var(--ink);color:var(--bg);padding:var(--s3) 14px;border-radius:var(--r-m);font-size:var(--fs-sub);font-weight:600;box-shadow:var(--shadow-2);pointer-events:auto}
.toast .undo{flex:none;margin:-8px -6px -8px 4px;min-height:var(--tap);padding:0 var(--s3);border:0;border-radius:var(--r-s);background:transparent;color:var(--acc-soft);font-weight:800;text-decoration:underline;text-underline-offset:3px}
.toast.bad{background:var(--bad);color:var(--on-bad)}

/* 승인 카드가 떠 있거나 잠겨 있을 때의 안내는 카드에 가리지 않게 맨 위에 */
#app[inert] #toast{z-index:26;bottom:auto!important;top:calc(var(--top) + 8px)}

/* 승인 대기 바: 대기 중 승인이 있으면 하단 탭 바로 위에 고정 */
.permbar{flex:none;display:flex;align-items:center;gap:10px;width:100%;min-height:56px;padding:0 16px;border:0;background:var(--warn);color:var(--warn-soft);font-size:var(--fs-callout);font-weight:800;text-align:left}
.permbar .t{flex:1;min-width:0}
.permbar .n{min-width:30px;height:30px;padding:0 8px;border-radius:var(--pill);background:var(--warn-soft);color:var(--warn);display:grid;place-items:center;font-size:var(--fs-sub);font-weight:800}
.permbar.gone{background:var(--bad-soft);color:var(--bad);border-top:2px solid var(--bad)}
.permbar.gone .n{background:var(--bad);color:var(--on-bad)}
#app.has-permbar #toast{bottom:calc(var(--sab) + 136px)}
.sheet .hd .close{margin-left:auto;flex:none}
/* 승인 탭: 대기 중 카드(경고색)와 최근 처리 내역 */
#permsPane{padding:var(--s1) var(--s4) var(--s8);display:flex;flex-direction:column;gap:10px}
.sec{display:flex;align-items:center;gap:8px;margin:10px 2px 0;font-size:var(--fs-sub);font-weight:800;color:var(--ink-2);letter-spacing:-.01em}
.sec:first-child{margin-top:2px}
.sec .cnt2{min-width:22px;height:22px;padding:0 7px;border-radius:var(--pill);background:var(--bad);color:var(--on-bad);display:grid;place-items:center;font-size:var(--fs-cap);font-weight:800}
.pcard{background:var(--surface);border:1px solid var(--line-2);border-radius:var(--r-l);padding:14px;display:flex;flex-direction:column;gap:12px}
.pcard.hl,.hitem.hl{box-shadow:0 0 0 3px var(--acc)}
.pcard .hd{display:flex;align-items:center;gap:12px}
.pcard h3{font-size:var(--fs-head);font-weight:800;letter-spacing:-.02em;line-height:1.3;margin:0}
.pcard .who2{font-size:var(--fs-sub);color:var(--ink-2)}
.pcard .tool-name{display:inline-flex;align-self:flex-start;align-items:center;gap:6px;font:700 var(--fs-code) var(--mono);background:var(--raise);border:1px solid var(--line);border-radius:var(--r-s);padding:4px 10px}
.pcard pre{margin:0;font:var(--fs-code)/1.5 var(--mono);white-space:pre-wrap;word-break:break-all;background:var(--bg);border:1px solid var(--line);border-radius:var(--r-m);padding:12px 14px;max-height:30dvh;overflow:auto}
.pnone{display:flex;align-items:center;gap:10px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-l);padding:14px 16px;font-size:var(--fs-sub);font-weight:600;color:var(--ink-2)}
.pnone .ic{color:var(--ok)}
.pnote{display:flex;gap:10px;align-items:flex-start;background:var(--acc-soft);border:1px solid var(--acc);border-radius:var(--r-m);padding:10px 12px;font-size:var(--fs-sub);font-weight:600}
.pnote .ic{color:var(--acc-text)}
.pnote.bad{background:var(--bad-soft);border-color:var(--bad);color:var(--bad)}.pnote.bad .ic{color:var(--bad)}
.pnote button{margin-left:auto;flex:none;min-height:var(--tap);padding:0 12px;border:1px solid currentColor;border-radius:var(--pill);background:transparent;font-weight:700;font-size:var(--fs-foot)}
.hitem + .hitem{border-top:1px solid var(--line)}
.hitem .row{min-height:72px}
.hitem .row .tg{font-size:var(--fs-sub);color:var(--ink);line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;word-break:break-word}
.hitem .row[aria-expanded=true] .go{transform:rotate(90deg)}
.hdet{padding:0 14px 14px;display:flex;flex-direction:column;gap:10px}
.hdet .sysrows{max-height:none}
.hdet .note{font-size:var(--fs-sub);color:var(--warn);font-weight:600}
/* 권한 승인 시트: 위쪽 대화를 흐리게 두고 아래에서 올라온다. 선택지는 이번만 허용과 거부 둘뿐이다 */
#perms{position:fixed;inset:0;z-index:24;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
.sheet{background:var(--surface);border-radius:var(--r-xl) var(--r-xl) 0 0;box-shadow:var(--shadow-sheet);padding:10px var(--s5) calc(var(--sab) + 18px);padding-left:max(var(--s5),var(--sal));padding-right:max(var(--s5),var(--sar));max-height:min(92dvh,calc(var(--vh,100dvh) - var(--sat) - 8px));overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;display:flex;flex-direction:column;gap:var(--s3);animation:rise .22s ease-out}
.kb .sheet{padding-bottom:18px}
/* 바텀 시트 공통: 오버레이를 보이는 높이(--vh = visualViewport)에 맞춰 키보드가 올라오면 시트가 키보드 위로 올라온다.
   넘치면 시트 본문이 스크롤되고, 긴 글 입력란은 높이를 정해 안에서 스크롤된다 (iOS에서 페이지가 대신 끌려가지 않게 contain) */
#newsheet,#rulesheet,#perms,#snipsheet,#setsheet,#qsheet,#msheet,#confirmsheet{bottom:auto;height:var(--vh,100dvh)}
.sheet>*{flex-shrink:0}
#rulesheet textarea,.sheet textarea{flex:none;min-height:0;height:clamp(120px,30dvh,calc(var(--vh,100dvh) * .4));overflow-y:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y}
@keyframes rise{from{transform:translateY(40px);opacity:0}}
.sheet .grab{width:40px;height:4px;border-radius:2px;background:var(--line);align-self:center}
.sheet .hd{display:flex;align-items:center;gap:12px}
.sheet .hd .mark,.pcard .hd .mark{background:var(--acc-soft);border-color:transparent;color:var(--acc-text)}
.sheet.danger .hd .mark,.pcard.danger .hd .mark{background:var(--bad-soft);color:var(--bad)}
.sheet:focus{outline:0}
.sheet h2{font-size:var(--fs-title2);font-weight:800;letter-spacing:-.03em;line-height:1.3}
.sheet .who2{font-size:var(--fs-sub);color:var(--ink-2)}
.sheet .cnt{margin-left:auto;font-size:var(--fs-foot);font-weight:700;background:var(--raise);border-radius:var(--pill);padding:2px 10px;color:var(--ink-2);flex:none}
.sheet .tool-name{display:inline-flex;align-self:flex-start;align-items:center;gap:6px;font:700 var(--fs-code) var(--mono);background:var(--raise);border:1px solid var(--line);border-radius:var(--r-s);padding:4px 10px}
.sheet pre{margin:0;font:var(--fs-code)/1.5 var(--mono);white-space:pre-wrap;word-break:break-all;background:var(--bg);border:1px solid var(--line);border-radius:var(--r-m);padding:12px 14px;max-height:28dvh;overflow:auto}
.warnbox{display:flex;gap:10px;align-items:flex-start;font-size:var(--fs-sub);font-weight:600;padding:10px var(--s3);border-radius:var(--r-m);background:var(--bad-soft);color:var(--bad)}
/* 승인 버튼: 거부는 보조 버튼, 허용은 채운 버튼(위험하면 .danger). 추가 선택지는 아래 한 줄 전체. 시트에서는 .sticky로 바닥에 붙어 긴 내용에 밀리지 않는다 */
.acts{display:grid;grid-template-columns:1fr 1.25fr;gap:10px;margin-top:4px}
.acts .btn{min-height:52px;font-size:var(--fs-head)}
.acts .ext{grid-column:1/-1}
.tbody{display:flex;flex-direction:column;gap:var(--s2)}
.tbody .anote{margin:0;font-size:var(--fs-sub);color:var(--ink-2);overflow-wrap:anywhere}
.tbody details.raw pre+pre,.tbody details.raw .btn{margin-top:var(--s2)}
.tbody details.raw .btn{width:100%}
.glist{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s2);max-height:40dvh;overflow:auto}
.glist li{overflow-wrap:anywhere}
.glist small{display:block;color:var(--ink-2)}
.pfoot{display:flex;flex-direction:column;gap:var(--s2)}
.pfoot .acts{margin-top:0}
/* 채팅 헤더 더보기 메뉴: 헤더 오른쪽 아래에 뜬다. 채팅 닫기·삭제는 구분선 아래 빨간 글자 */
#moreBtn{position:relative}
#moreBtn .rdot,.tab .gdot{position:absolute;top:9px;right:8px;width:9px;height:9px;border-radius:50%;background:var(--acc);border:2px solid var(--surface)}
.tab .gdot{top:5px;right:auto;left:calc(50% + 6px);background:var(--bad)}
#moremenu{position:absolute;right:calc(var(--sar) + var(--s2));top:calc(var(--top) + 52px);z-index:8;min-width:240px;display:flex;flex-direction:column;padding:6px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-m);box-shadow:var(--shadow-2);animation:pop .14s ease-out}
@keyframes pop{from{transform:scale(.96);opacity:0}}
#moremenu .mi{display:flex;align-items:center;gap:var(--s3);min-height:48px;padding:0 var(--s3);border:0;border-radius:var(--r-s);background:transparent;color:var(--ink);font-size:var(--fs-callout);font-weight:600;text-align:left}
#moremenu .mi:active,#moremenu .mi:focus-visible{background:var(--acc-soft)}
#moremenu .mi .t{flex:1}
#moremenu .mi .meta{font-size:var(--fs-foot);font-weight:600;color:var(--ink-2)}
#moremenu .mi.mvmi .meta{max-width:110px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#moremenu .mi.rules .meta{color:var(--acc-text)}
#moremenu .mi.end{color:var(--bad)}
#moremenu .sep{height:1px;background:var(--line);margin:4px 6px}
/* 앱 확인 시트 */
#confirmsheet{position:fixed;inset:0;z-index:25;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
.sheet.confirm{gap:var(--s4);padding-top:10px}
.sheet.confirm h2{font-size:var(--fs-title3);line-height:1.35;overflow-wrap:anywhere}
.cf-b{display:flex;gap:var(--s2);align-items:flex-start;font-size:var(--fs-sub);color:var(--ink-2);margin-top:calc(-1 * var(--s2))}
.cf-b .icw{margin-top:2px}
.cf-name{font-size:var(--fs-callout);font-weight:600;color:var(--ink);background:var(--bg);border:1px solid var(--line);border-radius:var(--r-m);padding:10px var(--s3);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:calc(-1 * var(--s2))}
/* 끊기는 작업 이름 */
.cf-list{margin:calc(-1 * var(--s2)) 0 0;padding:10px var(--s3) 10px var(--s6);font-size:var(--fs-sub);line-height:1.5;background:var(--bg);border:1px solid var(--line);border-radius:var(--r-m)}
.cf-list li{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
/* 이름 바꾸기 시트 */
.rn-in{width:100%;min-height:48px;border:1px solid var(--line-strong);border-radius:var(--r-m);background:var(--bg);color:var(--ink);font:inherit;font-size:var(--fs-input);padding:0 var(--s3)}
.rn-m{display:flex;gap:var(--s2);justify-content:space-between;min-height:18px;margin-top:calc(-1 * var(--s2));font-size:var(--fs-foot);color:var(--ink-3)}
.rn-m .bad{color:var(--bad);font-weight:600}
.rn-mv .n{max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cf-acts .btn:disabled{opacity:.5}
.cf-acts{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:var(--s1)}
/* 대기열 시트·대기 중 메시지 */
#qsheet,#setsheet,#msheet{position:fixed;inset:0;z-index:19;display:flex;flex-direction:column;justify-content:flex-end;background:var(--scrim)}
.sheet .note{font-size:var(--fs-sub);color:var(--ink-2)}
.q-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s2);counter-reset:q}
.q-item{display:flex;flex-wrap:wrap;align-items:flex-start;gap:var(--s3);padding:var(--s3);border:1px solid var(--line);border-radius:var(--r-m);background:var(--bg);counter-increment:q}
.q-item::before{content:counter(q);flex:none;width:24px;height:24px;border-radius:50%;background:var(--warn-soft);color:var(--warn);display:grid;place-items:center;font-size:var(--fs-foot);font-weight:800;margin-top:2px}
.q-t{flex:1;min-width:0;font-size:var(--fs-callout);line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.q-acts{flex:1 0 100%;display:flex;justify-content:space-between;gap:var(--s6)}
.q-now{flex:none;min-height:var(--tap);display:inline-flex;align-items:center;gap:6px;padding:0 var(--s4);border:0;border-radius:var(--r-m);background:var(--acc-soft);color:var(--acc-text);font-size:var(--fs-sub);font-weight:700}
.q-now:active{filter:brightness(.92)}
.q-now:disabled{background:var(--raise);color:var(--ink-2)}
.q-now .ic{width:18px;height:18px}
.q-del:disabled,.qx:disabled{opacity:.45}
.q-err{flex:1 0 100%;display:flex;gap:6px;font-size:var(--fs-foot);line-height:1.45;color:var(--bad)}
.q-err>span:last-child{flex:1;min-width:0;overflow-wrap:anywhere}
.q-err .ic{width:16px;height:16px}
.q-del,.qx{flex:none;min-height:var(--tap);display:inline-flex;align-items:center;gap:4px;padding:0 var(--s3);border:0;border-radius:var(--r-s);background:transparent;color:var(--bad);font-size:var(--fs-foot);font-weight:700}
.q-del:active,.qx:active{background:var(--bad-soft)}
.mwrap.queued .mt{color:var(--warn)}
.mwrap .mact .q-open{min-width:0;justify-content:flex-start;padding:0 8px;color:var(--warn);font-size:var(--fs-foot);text-align:left}
.mwrap .mact .q-open .ic{width:14px;height:14px}
.mwrap .mact .mt+.qx{margin-left:auto}
/* 새 채팅 안내, 접힌 자세히 */
details.more>summary{display:list-item;padding:11px 0;font-size:var(--fs-sub);font-weight:600;color:var(--ink-2);cursor:pointer}
details.more>p{font-size:var(--fs-sub);line-height:1.5;color:var(--ink-2)}
.sheet .notes{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--s2)}
.sheet .notes li{display:flex;gap:var(--s2);align-items:flex-start;font-size:var(--fs-foot);color:var(--ink-2);line-height:1.45}
.sheet .notes .icw{margin-top:1px}
/* 설정 */
.ucard.flat{gap:var(--s3)}
.ucard.flat .btn{align-self:flex-start}
/* 승인 내용의 원문 접기·더 보기 */
details.raw summary{min-height:var(--tap);display:flex;align-items:center;font-size:var(--fs-sub);font-weight:700;color:var(--acc-text);cursor:pointer}
details.raw pre{margin:0;font:var(--fs-code)/1.5 var(--mono);white-space:pre-wrap;word-break:break-all;background:var(--bg);border:1px solid var(--line);border-radius:var(--r-m);padding:var(--s3);max-height:40dvh;overflow:auto}
#permsPane .btn.more{align-self:stretch}
/* 모델 시트: 선택지는 라디오 행(52px), 현재 값은 강조색 + 체크 */
.mgh{font-size:var(--fs-sub);font-weight:800;color:var(--ink-2);margin:var(--s1) 2px calc(-1 * var(--s1))}
.mgrp{display:flex;flex-direction:column;border:1px solid var(--line);border-radius:var(--r-l);background:var(--bg);overflow:hidden}
.mgrp>*{flex-shrink:0}
.mopt{display:flex;align-items:center;gap:var(--s3);width:100%;min-height:52px;padding:0 var(--s4);border:0;background:transparent;color:var(--ink);font-size:var(--fs-callout);font-weight:600;text-align:left}
.mopt + .mopt{border-top:1px solid var(--line)}
.mopt .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mopt .ck{color:var(--acc-text);visibility:hidden}
.mopt[aria-checked=true]{color:var(--acc-text);font-weight:700}
.mopt[aria-checked=true] .ck{visibility:visible}
.mopt:active{background:var(--acc-soft)}
.mopt:disabled{color:var(--ink-3)}
.mopt:disabled:active{background:transparent}
.btn.elsewhere{align-self:flex-start}
/* 설정 › Claude 계정: 한 줄에 이름과 남은 한도. 길면 줄을 바꾼다 */
.acct-card{display:flex;flex-direction:column;gap:var(--s3)}
.mopt.acct-row{padding-top:8px;padding-bottom:8px}
.acct-row .b{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;overflow-wrap:anywhere}
.acct-hd{display:flex;align-items:center;gap:var(--s2)}.acct-hd h3{margin:0;font-size:var(--fs-body);font-weight:600}
.acct-row .go{flex:none;color:var(--ink-3)}
.acct-row .n{display:flex;flex-wrap:wrap;align-items:center;gap:2px var(--s2)}
.acct-row .use{flex:none;padding:1px 6px;border-radius:var(--r-s);background:var(--acc-soft);color:var(--acc-text);font-size:var(--fs-cap);font-weight:600}
.acct-row .u{display:flex;flex-wrap:wrap;gap:0 var(--s3);font-size:var(--fs-foot);font-weight:400;color:var(--ink-2);font-variant-numeric:tabular-nums}
.acct-row .hit{color:var(--bad)}
.acct-row .ck{flex:none}
.acct-row[aria-pressed=true]{background:var(--hover)}
.acct-row[aria-pressed=true] .ck{visibility:visible}
.sheet .note.left{color:var(--warn)}
.hend{text-align:center;font-size:var(--fs-foot);color:var(--ink-2);padding:var(--s1) 0 var(--s2)}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`+VOICE_CSS+CONVERSATION_CSS+ATTACH_CSS+TOOLGROUP_CSS+COPY_CSS+MSGSOURCE_CSS+SNIPPETS_CSS+LOCK_CSS+PUSH_CSS+MODE_CSS+SLASH_CSS+RESOURCE_CSS+RULES_CSS+VIEWER_CSS+MARKDOWN_CSS+ARTIFACT_CSS+SECRET_CSS+PIN_CSS+SHOW_CSS+LINEAR_CSS

const JS = phoneText(String.raw`(function () {
  'use strict'
  var $ = function (s) { return document.querySelector(s) }
  var st = { chats: [], sel: null, items: [], perms: [], queue: [], now: {}, usage: null, ws: null, seq: 0, pend: {}, retry: 0, timer: null, conn: 'connecting', wasOff: false, tab: 'chats', mode: '', gone: [], histErr: false, histLoaded: false, ph: [], phLoaded: false, phErr: false, wins: [], modes: null, expanded: {}, hl: null, permNote: '', permSig: '', vanished: [], agents: null, models: null, newOpener: null, logs: [], projects: null, projLast: null, projErr: false, proj: '', profiles: null, pick: null, logsLoaded: false, logsErr: false, delivery: 'hidden', imgFb: null, lastRx: 0, lastSync: 0, probe: 0 }
  var STATUS = {
    idle: { t: T('ready'), i: 'circle-dot' }, running: { t: T('running'), i: 'spinner' }, background: { t: T('inBackground'), i: 'background' }, done: { t: T('done'), i: 'check-circle' },
    failed: { t: T('failed'), i: 'x-circle' }, stopped: { t: T('stopped'), i: 'pause-circle' }
  }
  var AG = { claude: { n: 'Claude', i: 'agent-claude' }, codex: { n: 'GPT', i: 'agent-codex' }, gemini: { n: 'Gemini', i: 'agent-gemini' } }
  // 다른 회사 AI (shared/acp-agents.ts). 새로 만들기에는 맥에서 켠 것만 나온다
  var ACP = __ACP__
  Object.keys(ACP).forEach(function (k) { AG[k] = { n: ACP[k].name, i: 'agent-' + k, co: ACP[k].company } })
  var ROLE = { orchestrator: T('orchestrator'), worker: T('worker') }

  function el(tag, cls, text) {
    var e = document.createElement(tag)
    if (cls) e.className = cls
    if (text !== undefined) e.textContent = text
    return e
  }
  // 아이콘 이름은 icons.ts에 있는 고정 이름만 온다 (사용자 텍스트가 들어가지 않는다)
  function ic(n, cls) {
    var s = el('span', 'icw' + (cls ? ' ' + cls : ''))
    s.setAttribute('aria-hidden', 'true')
    s.innerHTML = '<svg class="ic' + (n === 'spinner' ? ' spin' : '') + '" viewBox="0 0 24 24"><use href="#i-' + String(n).replace(/[^a-z-]/g, '') + '"></use></svg>'
    return s
  }
  function gx(n, cls) {
    var s = el('span')
    s.setAttribute('aria-hidden', 'true')
    s.innerHTML = '<svg class="gx ' + (cls || '') + '" viewBox="0 0 96 96"><use href="#g-' + String(n).replace(/[^a-z-]/g, '') + '"></use></svg>'
    return s.firstChild
  }
  function agentInfo(a) { return AG[a] || { n: String(a || T('agent')), i: 'worker' } }
  function mark(agent, running) {
    var m = el('span', 'mark' + (AG[agent] ? ' av ag-' + (AG[agent].co ? 'acp' : agent) : '') + (running ? ' run' : ''))
    m.appendChild(ic(agentInfo(agent).i))
    return m
  }
  var toastTimer = 0
  function toast(msg, bad, ms, undo) {
    var box = $('#toast')
    box.textContent = ''
    placeToast()
    var t = el('div', 'toast' + (bad ? ' bad' : ''))
    t.appendChild(ic(bad ? 'alert' : 'info'))
    t.appendChild(el('span', '', msg))
    if (undo) { var u = el('button', 'undo', undo.label || T('undo')); u.type = 'button'; u.onclick = function () { box.textContent = ''; undo.fn() }; t.appendChild(u) }
    box.appendChild(t)
    clearTimeout(toastTimer)
    toastTimer = setTimeout(function () { box.textContent = '' }, ms || 4500)
  }

  // 채팅 화면에서는 탭 바가 없으므로 토스트를 입력창(모델 바·작업 줄 포함) 바로 위에 띄운다
  function placeToast() {
    var box = $('#toast'), app = $('#app')
    if (!st.sel || $('#v-chat').hidden) { box.style.bottom = ''; return }
    var top = ($('#movebar').offsetHeight ? $('#movebar') : $('#bgbar').offsetHeight ? $('#bgbar') : $('#strip')).getBoundingClientRect().top
    box.style.bottom = Math.max(8, app.getBoundingClientRect().bottom - top + 8) + 'px'
  }
  // ── 앱 확인 시트: 네이티브 confirm() 대신. o = { title, name, list, body, ok, danger, onOk } (취소는 앞, 동작은 뒤) ──
  function confirmSheet(o) {
    var b = $('#confirmsheet'), opener = document.activeElement
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet confirm')
    sh.setAttribute('role', 'alertdialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'cfT')
    sh.appendChild(el('div', 'grab'))
    var h = el('h2', '', o.title); h.id = 'cfT'
    sh.appendChild(h)
    if (o.name) sh.appendChild(el('p', 'cf-name', o.name))
    if (o.list) { var ul = el('ul', 'cf-list'); o.list.forEach(function (t) { ul.appendChild(el('li', '', t)) }); sh.appendChild(ul) }
    ;(o.body || []).forEach(function (t) { var p = el('p', 'cf-b'); p.appendChild(ic('info')); p.appendChild(el('span', '', t)); sh.appendChild(p) })
    var row = el('div', 'cf-acts')
    var no = el('button', 'btn lg cancel', T('cancel')); no.type = 'button'
    var yes = el('button', 'btn lg ' + (o.danger ? 'danger' : 'primary'), o.ok); yes.type = 'button'
    function close() { b.hidden = true; b.textContent = ''; document.removeEventListener('keydown', esc, true); if (opener && opener.focus) opener.focus() }
    function esc(e) { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    no.onclick = close
    yes.onclick = function () { close(); o.onOk() }
    b.onclick = function (e) { if (e.target === b) close() }
    document.addEventListener('keydown', esc, true)
    row.appendChild(no); row.appendChild(yes)
    sh.appendChild(row)
    b.appendChild(sh)
    no.focus()
  }
  window.RideConfirm = confirmSheet

  // ── 이름 바꾸기 시트. o = { name, save(이름) → Promise }. 정리 규칙은 shared/chat-title.ts와 같고, 맥이 한 번 더 검사한다 ──
  var TITLE_MAX = __TITLE_MAX__
  function cleanTitle(v) { return String(v).replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim() }
  function renameSheet(o) {
    var b = $('#confirmsheet'), opener = document.activeElement, busy = false
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet confirm rename')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'cfT')
    sh.appendChild(el('div', 'grab'))
    var h = el('h2', '', T('rename')); h.id = 'cfT'
    sh.appendChild(h)
    var i = el('input', 'rn-in')
    i.type = 'text'; i.value = o.name; i.autocomplete = 'off'
    i.setAttribute('aria-labelledby', 'cfT'); i.setAttribute('aria-describedby', 'rnM'); i.setAttribute('enterkeyhint', 'done')
    sh.appendChild(i)
    var m = el('div', 'rn-m'), note = el('span'), cnt = el('span')
    m.id = 'rnM'; note.setAttribute('role', 'status')
    m.appendChild(note); m.appendChild(cnt); sh.appendChild(m)
    // 목록의 줄에서 열었을 때: 밀기 버튼을 늘리지 않고 여기서 프로젝트로 옮기기로 간다
    if (o.move && canMove()) {
      var mv = el('button', 'prow rn-mv'); mv.type = 'button'
      mv.appendChild(ic('folder')); mv.appendChild(el('span', 't', T('moveToProject'))); mv.appendChild(el('span', 'n', projName(o.move.projectId))); mv.appendChild(ic('chevron-right', 'go'))
      mv.onclick = function () { if (busy) return; close(); askMove(o.move) }
      sh.appendChild(mv)
    }
    var row = el('div', 'cf-acts')
    var no = el('button', 'btn lg cancel', T('cancel')); no.type = 'button'
    var yes = el('button', 'btn lg primary', T('save')); yes.type = 'button'
    function open() { return b.contains(sh) }
    function say(t) { note.textContent = t; note.className = t ? 'bad' : '' }
    function sync() {
      var n = cleanTitle(i.value).length
      cnt.textContent = n + '/' + TITLE_MAX
      cnt.className = n > TITLE_MAX ? 'bad' : ''
      say(!n ? T('enterAName') : n > TITLE_MAX ? T('upToCharacters', { TITLEMAX: TITLE_MAX }) : '')
      yes.disabled = busy || !n || n > TITLE_MAX
    }
    function close() {
      document.removeEventListener('keydown', esc, true)
      if (!open()) return
      b.hidden = true; b.textContent = ''
      if (opener && opener.isConnected && opener.focus) opener.focus()
    }
    // 글자를 조합하는 중의 Esc는 입력기 것이다
    function esc(e) { if (e.key === 'Escape' && open() && !e.isComposing) { e.preventDefault(); e.stopPropagation(); close() } }
    function save() {
      if (busy || !open()) return
      sync()
      if (yes.disabled) return
      busy = true
      sync()
      o.save(cleanTitle(i.value)).then(function () { close(); toast(T('renamed')) }, function (err) {
        busy = false
        if (!open()) { toast(T('couldntRename', { message: err.message }), true); return }
        sync(); say(T('couldntChangeIt', { message: err.message }))
      })
    }
    no.onclick = close
    yes.onclick = save
    i.oninput = sync
    b.onclick = function (e) { if (e.target === b) close() }
    document.addEventListener('keydown', esc, true)
    if (window.RideEnter) window.RideEnter.bind(i, save, true)
    row.appendChild(no); row.appendChild(yes)
    sh.appendChild(row)
    b.appendChild(sh)
    sync()
    // 누른 그 순간에 초점을 줘야 iOS가 키보드를 올린다
    i.focus()
    i.setSelectionRange(0, i.value.length)
  }

  // ── 키보드: 보이는 화면 높이에 맞춰 입력창이 키보드 바로 위에 남게 한다 ──
  var fullH = {}, focusAt = 0, blurAt = 0, staleH = 0
  function textField() { var a = document.activeElement; return !!a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && !/^(checkbox|radio|range|file|button)$/.test(a.type))) }
  // 화면 키보드는 올라오는 데 시간이 걸린다. 그 사이에 막대 자리를 비우면 입력창이 두 번 움직이므로 잠깐 기다렸다가 본다
  document.addEventListener('focusin', function () { focusAt = Date.now(); if (textField()) setTimeout(fit, staleH ? 950 : 500) })
  document.addEventListener('focusout', function () { blurAt = Date.now(); setTimeout(fit, 0) })
  // 글 칸에 초점이 없으면 화면 키보드도 없다. iOS가 키보드가 닫힌 뒤에도 줄어든 높이를 계속 알릴 때가 있어 그 값을 믿지 않는다.
  // 보통은 iOS가 곧 새 높이를 알리므로 0.3초는 기다린다. iframe 안의 글 칸은 여기서 보이지 않으니 알려 준 높이를 따른다.
  // 그 상태에서 다시 글 칸을 누르면 새 높이가 올 때까지(최대 0.9초) 옛 높이로 옮기지 않는다 (입력창이 두 번 움직인다)
  function noKeyboard(h) {
    var a = document.activeElement
    if (textField()) return h === staleH && Date.now() - focusAt < 900
    return !(a && a.tagName === 'IFRAME') && Date.now() - blurAt > 300
  }
  // 옛 높이에 머문 동안에는 dvh와 터치를 받는 범위도 줄어 있다(iOS 27.3 실측). 키보드가 레이아웃을 줄이지 않는 방식으로 바꾸면 둘 다 돌아온다
  function keyboardResizes(what) {
    var m = $('meta[name=viewport]'), c = m.content.replace(/resizes-[a-z]+/, 'resizes-' + what)
    if (c !== m.content) m.content = c
  }
  function fit() {
    var vv = window.visualViewport
    var h = vv ? vv.height : window.innerHeight
    // 키보드: 같은 폭에서 본 가장 큰 높이보다 20% 넘게 줄면 키보드가 올라온 것으로 본다 (키보드가 열리면 대기 칩·상태 줄을 접는다).
    // 방향을 폭 > 높이로 고르면 작은 폰(375x667)은 키보드가 올라올 때 287 < 375라 가로로 잘못 본다. 키보드는 폭을 바꾸지 않으므로 폭으로 묶는다
    var wk = 'w' + Math.round(window.innerWidth)
    fullH[wk] = Math.max(fullH[wk] || 0, h, document.activeElement && /TEXTAREA|INPUT/.test(document.activeElement.tagName) ? 0 : window.innerHeight)
    var kb = h < fullH[wk] * 0.8
    var stale = kb && noKeyboard(h)
    staleH = stale ? h : 0
    // 손가락으로 확대해도 높이가 준다. 그때 viewport를 바꾸면 확대가 풀릴 수 있어 건드리지 않는다
    if (stale) { kb = false; h = fullH[wk]; if (!(vv.scale > 1.01)) keyboardResizes('visual') }
    else if (!kb && !textField()) keyboardResizes('content')
    document.documentElement.style.setProperty('--vh', stale ? '100dvh' : Math.round(h) + 'px')
    // 홈 화면 앱에서 키보드가 닫혀 있으면 --vh 대신 화면 바닥까지 채운다(.full). 외장 키보드의 입력 보조 막대처럼 조금만 줄 때는 --vh를 따른다
    var typing = !!document.activeElement && /TEXTAREA|INPUT/.test(document.activeElement.tagName)
    document.documentElement.classList.toggle('full', navigator.standalone === true && !kb && (!typing || h >= fullH[wk] - 1))
    // 외부 키보드의 입력 보조 막대는 화면 높이에 반영되지 않고 바닥을 덮는다(iOS 27.2 실측). 입력 중인데 화면이 그대로면 그만큼 비운다(.hw)
    var hw = navigator.standalone === true && textField() && !kb && !stale && h >= fullH[wk] - 1 && Date.now() - focusAt > 450
    document.documentElement.classList.toggle('hw', hw)
    // 작은 폰을 눕히고 키보드를 띄우면 100px 남짓만 남는다. 제목 줄을 접어 쓰는 글이 보이게 한다(.low)
    document.documentElement.classList.toggle('low', kb && h < 190)
    if (kb !== document.documentElement.classList.contains('kb')) { document.documentElement.classList.toggle('kb', kb); syncStrip() }
    if (vv && vv.offsetTop) window.scrollTo(0, 0)
    keepFocusVisible()
  }
  // 시트 안 입력란에 포커스가 있으면 키보드가 올라온 뒤에도 보이게 시트 본문을 스크롤한다 (페이지는 위 scrollTo로 고정)
  function keepFocusVisible() {
    var a = document.activeElement
    var sh = a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT') && a.closest ? a.closest('.sheet') : null
    if (!sh) return
    requestAnimationFrame(function () {
      var r = a.getBoundingClientRect(), b = sh.getBoundingClientRect()
      if (r.bottom > b.bottom) sh.scrollTop += Math.min(r.bottom - b.bottom + 8, r.top - b.top - 8)
      else if (r.top < b.top) sh.scrollTop -= b.top - r.top + 8
    })
  }
  document.addEventListener('focusin', function () { setTimeout(keepFocusVisible, 350) })
  if (window.visualViewport) { window.visualViewport.addEventListener('resize', fit); window.visualViewport.addEventListener('scroll', fit) }
  window.addEventListener('resize', fit)
  // 닫힌 뒤나 앱으로 돌아온 뒤에는 높이가 늦게 바뀌거나 resize가 오지 않을 수 있어 몇 번 더 잰다
  var settleT = []
  function settle() { settleT.forEach(clearTimeout); settleT = [350, 800, 1600].map(function (ms) { return setTimeout(fit, ms) }) }
  document.addEventListener('focusout', settle)
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { fit(); settle() } })
  window.addEventListener('pageshow', function () { fit(); settle() })
  document.addEventListener('touchstart', function () { if (document.documentElement.classList.contains('kb')) setTimeout(fit, 0) }, { passive: true, capture: true })
  fit()

  // ── 화면 치수: 앱을 연 뒤 첫 연결에서 한 번만 맥 로컬 로그(logs/phone-metrics.jsonl)로 보낸다. 숫자와 iOS 버전뿐이다 ──
  var metricsSent = false
  function edge(sel, k) { var e = $(sel); return e && e.offsetHeight ? e.getBoundingClientRect()[k] : null }
  function inset(name) {
    var p = document.createElement('div')
    p.style.cssText = 'position:absolute;visibility:hidden;width:0;height:env(safe-area-inset-' + name + ')'
    document.body.appendChild(p)
    var h = p.getBoundingClientRect().height
    p.remove()
    return h
  }
  function sendMetrics() {
    if (metricsSent || document.hidden || $('#app').hidden || document.documentElement.classList.contains('kb') || !st.ws || st.ws.readyState !== 1) return
    metricsSent = true
    var vv = window.visualViewport, ua = navigator.userAgent
    var os = /OS (\d+(?:_\d+){0,2}) like Mac/.exec(ua), sf = /Version\/(\d+(?:\.\d+){0,2})/.exec(ua)
    rpc('ui.metrics', [{
      standalone: navigator.standalone === true, os: os ? os[1] : '', safari: sf ? sf[1] : '',
      innerHeight: window.innerHeight, vvHeight: vv ? vv.height : null, vvTop: vv ? vv.offsetTop : null, screenHeight: screen.height,
      sat: inset('top'), sab: inset('bottom'),
      appTop: edge('#app', 'top'), appBottom: edge('#app', 'bottom'), tabsTop: edge('#tabs', 'top'), tabsBottom: edge('#tabs', 'bottom')
    }]).catch(function () {})
  }

  // ── 로그인 ──
  function showLogin(msg, more) {
    $('#loginMore').hidden = !more
    $('#app').hidden = true
    $('#login').hidden = false
    $('#loginErr').textContent = msg || ''
    $('#loginBtn').disabled = false
    $('#loginBtn').textContent = T('connect')
  }
  function login(token) {
    return fetch('/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: token }), credentials: 'same-origin' }).then(function (r) {
      if (r.ok) return true
      throw new Error(r.status === 429 ? T('tooManyAttemptsTryAgain') : T('thatTokenIsntRightCheck'))
    })
  }
  // 짝 맺은 기기 토큰: 쿠키(HttpOnly)가 주 인증이고, 주소가 바뀔 때(.local ↔ IP) 넘겨주려고 이 출처의 저장소에도 둔다
  var DEV_KEY = 'maero-dev', URLS_KEY = 'maero-urls'
  function savedDev() { try { var v = localStorage.getItem(DEV_KEY); return v && /^d1\.[0-9a-f]{16}\.[0-9a-f]{64}$/.test(v) ? v : '' } catch (_) { return '' } }
  function saveDev(t) { try { t ? localStorage.setItem(DEV_KEY, t) : localStorage.removeItem(DEV_KEY) } catch (_) {} }
  function devName() {
    var u = navigator.userAgent
    return /iPad/.test(u) ? 'iPad' : /iPhone/.test(u) ? 'iPhone' : /Android/.test(u) ? T('androidPhone') : T('browser')
  }
  function pairCode(v) {
    var c = String(v).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
    return /^[0-9A-HJKMNP-TV-Z]{12}$/.test(c) ? c : ''
  }
  function pair(code) {
    return fetch('/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code, name: devName() }), credentials: 'same-origin' }).then(function (r) {
      return r.json().catch(function () { return {} }).then(function (j) {
        if (r.ok && j.token) { saveDev(j.token); return true }
        throw new Error(r.status === 429 ? T('lockedForAWhileAfter') : r.status === 403 ? (j.message || T('pairingOnlyWorksOnYour')) : T('thePairingCodeIsWrong'))
      })
    })
  }
  function authDev(t) {
    return fetch('/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ device: t }), credentials: 'same-origin' }).then(function (r) {
      if (r.ok) { saveDev(t); return true }
      if (r.status === 401) saveDev('')
      throw new Error(r.status === 429 ? T('tooManyAttemptsTryAgain') : T('thisDeviceWasDisconnectedPair'))
    })
  }
  $('#loginForm').onsubmit = function (e) {
    e.preventDefault()
    var v = $('#tok').value.trim()
    if (!v) { $('#loginErr').textContent = T('enterAPairingCodeOr'); $('#tok').focus(); return }
    $('#loginBtn').disabled = true
    $('#loginBtn').textContent = T('connecting')
    var code = pairCode(v)
    var p = code ? pair(code) : /^d1\./.test(v) ? authDev(v) : login(v)
    p.then(boot, function (err) { showLogin(err.message); $('#tok').focus() })
  }
  /** 다른 주소 목록(이 출처에 저장). 끊겼을 때 버튼으로 보여 준다 */
  function altUrls() {
    try {
      var a = JSON.parse(localStorage.getItem(URLS_KEY) || '[]')
      return Array.isArray(a) ? a.filter(function (u) { return typeof u === 'string' && /^https?:\/\/[^/#?]+$/.test(u) && u !== location.origin }).slice(0, 4) : []
    } catch (_) { return [] }
  }
  function goAlt(u) {
    var t = savedDev()
    location.href = u + '/' + (t ? '#d=' + t : '')
  }

  // ── 연결 상태 ──
  // 띠는 끊긴 상태가 NET_DELAY 넘게 이어질 때만 보인다(앱 복귀 뒤 짧은 재연결은 조용히). 보내기 버튼은 st.conn을 바로 따른다
  var NET_DELAY = 2000
  function setConn(s) {
    st.conn = s
    var n = $('#net')
    if (st.rs) {
      // 다시 시작을 기다리는 동안에는 끊겼다 붙어도 그 안내를 둔다. 붙을 때마다 다시 켜진 것인지 묻는다
      clearTimeout(st.netTimer)
      st.down = s !== 'on'
      drawNet()
      if (s === 'on') askBoot()
    } else if (s === 'on') {
      clearTimeout(st.netTimer)
      st.down = st.netShown = false
      n.textContent = ''
      n.className = ''
      n.hidden = true
      if (st.wasOff) {
        n.className = 'ok'
        n.appendChild(ic('check-circle'))
        n.appendChild(el('span', 't', T('reconnected')))
        n.hidden = false
        st.wasOff = false
        st.netTimer = setTimeout(function () { n.hidden = true }, 1800)
      }
    } else {
      if (!st.down) { st.down = true; n.hidden = true; waitNet() }
      if (st.netShown) drawNet()
    }
    updateSend()
    drawProg()
  }
  function waitNet() {
    clearTimeout(st.netTimer)
    // 숨어 있는 동안 흐른 시간은 세지 않는다. 돌아오면 wake가 다시 잰다
    st.netTimer = setTimeout(function () { if (st.conn !== 'on' && !document.hidden) drawNet() }, NET_DELAY)
  }
  // ── 맥의 마에로 다시 시작: 앱 번호(boot)가 바뀌면 다시 켜진 것이다. 새로고침해도 이어서 기다리게 적어 둔다 ──
  var RS_KEY = 'maero-restart', RS_LIMIT = 90000, RS_KEEP = 600000
  // 숨어 있다 막 돌아왔으면 붙을 틈을 준다
  function rsLate() { return Date.now() >= Math.max(st.rs.at + RS_LIMIT, (st.backAt || 0) + 10000) }
  /** unsure: 답을 받기 전에 끊겨 맥이 받았는지 모른다 */
  function waitRestart(boot, at, unsure) {
    st.rs = { boot: boot, at: at || Date.now(), unsure: !!unsure }
    try { localStorage.setItem(RS_KEY, JSON.stringify(st.rs)) } catch (_) {}
    drawNet()
    watchRestart()
  }
  function watchRestart() {
    clearTimeout(st.rsTimer)
    st.rsTimer = setTimeout(function () {
      if (!st.rs) return
      if (rsLate()) drawNet()
      if (st.conn === 'on') askBoot()
      watchRestart()
    }, 2000)
  }
  function askBoot() {
    rpc('app.boot').then(function (b) {
      if (!st.rs) return
      if (b !== st.rs.boot) endRestart(true)
      else if (st.rs.unsure || rsLate()) endRestart(false)
    }).catch(function () {})
  }
  function endRestart(ok) {
    clearTimeout(st.rsTimer)
    clearTimeout(st.netTimer)
    st.rs = null
    st.netShown = st.wasOff = false
    try { localStorage.removeItem(RS_KEY) } catch (_) {}
    var n = $('#net')
    n.textContent = ''
    n.hidden = !ok
    if (!ok) { n.className = ''; toast(T('restartNot', { message: T('restartPressAgain') }), true); return }
    n.className = 'ok'
    n.appendChild(ic('check-circle'))
    n.appendChild(el('span', 't', T('restartBack')))
    st.netTimer = setTimeout(function () { n.hidden = true }, 5000)
  }
  function resumeRestart() {
    var r = null
    try { r = JSON.parse(localStorage.getItem(RS_KEY)) } catch (_) {}
    if (!r || typeof r.boot !== 'string' || !(Date.now() - r.at < RS_KEEP)) return
    st.rs = { boot: r.boot, at: r.at, unsure: !!r.unsure }
    watchRestart()
  }
  resumeRestart()
  function drawRestart(n) {
    var late = rsLate()
    clearTimeout(st.netTimer)
    st.netShown = true
    n.textContent = ''
    n.hidden = false
    n.className = late ? 'off' : ''
    n.appendChild(ic(late ? 'wifi-off' : 'spinner'))
    n.appendChild(el('span', 't', late ? T('restartLate') : T('restartWait')))
    if (!late || st.conn === 'on') return
    var b = el('button', '', T('connectNow'))
    b.type = 'button'
    b.onclick = function () { st.retry = 0; connect() }
    n.appendChild(b)
  }
  function drawNet() {
    var s = st.conn, n = $('#net')
    if (st.rs) { drawRestart(n); drawProg(); return }
    clearTimeout(st.netTimer)
    st.netShown = true
    drawProg()
    if (s === 'off') st.wasOff = true
    n.textContent = ''
    n.hidden = false
    n.className = s === 'off' ? 'off' : ''
    n.appendChild(ic(s === 'off' ? 'wifi-off' : 'spinner'))
    n.appendChild(el('span', 't', s === 'off' ? T('connectionLostReconnecting') : T('connectingToTheMac2')))
    if (s === 'off') {
      var b = el('button', '', T('connectNow'))
      b.type = 'button'
      b.onclick = function () { st.retry = 0; connect() }
      n.appendChild(b)
      // 몇 번 실패하면 다른 주소(.local·IP)로 옮겨 가는 버튼. 기기 토큰은 #조각으로 넘겨 서버 로그에 남지 않는다
      var alts = st.retry >= 3 ? altUrls() : []
      if (alts.length) {
        var box = el('div', 'alts')
        alts.forEach(function (u) {
          var ab = el('button', '', T('connectTo', { replace: u.replace(/^https?:\/\//, '') }))
          ab.type = 'button'
          ab.onclick = function () { goAlt(u) }
          box.appendChild(ab)
        })
        n.appendChild(box)
      }
    }
  }

  // ── RPC / 연결 ──
  var LK = window.RideLock
  var MODE = window.RideMode
  function rpc(m, a) {
    return new Promise(function (res, rej) {
      if (!st.ws || st.ws.readyState !== 1) return rej(netErr())
      var id = ++st.seq
      st.pend[id] = { res: res, rej: rej, at: Date.now() }
      st.ws.send(JSON.stringify({ id: id, m: m, a: a || [] }))
    })
  }

  // 답을 받기 전에 연결이 끊겼다: 다시 붙으면 새로 읽으므로 화면에 실패로 적지 않는다
  function netErr() { var e = new Error(T('connectionLost')); e.code = 'net'; return e }
  // code: 'locked'(앱이 잠김) | 'proof'(Face ID 확인이 필요한 승인)
  function rpcErr(d) {
    var e = new Error(d.err)
    if (d.code) e.code = d.code
    if (d.code === 'locked' && !LK.locked()) LK.refresh().catch(function () {})
    return e
  }

  // st.ws: 지금 쓰는(또는 처음 여는) 연결. st.alt: 답이 늦을 때 나란히 여는 연결. 먼저 열린 쪽을 st.ws로 쓰고 다른 쪽은 버린다.
  // 이벤트와 답은 st.ws에서 온 것만 받으므로 연결이 둘인 동안에도 두 번 그려지지 않는다
  var OPEN_MS = 8000, HEDGE_OPEN_MS = 2500, RETRY_MS = [0, 500, 1000, 2000, 4000]
  function talking() { return !!(window.RideConversation && RideConversation.active && RideConversation.active()) }
  function dial(limit) {
    var ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws')
    ws.binaryType = 'arraybuffer'
    ws.since = Date.now()
    ws.limit = setTimeout(function () { if (ws.readyState === 0) stalled(ws) }, limit)
    ws.onopen = function () {
      clearTimeout(ws.limit)
      if (ws === st.alt) take(ws)
      if (ws === st.ws) opened(ws)
    }
    ws.onmessage = function (m) { if (ws === st.ws) heard(m) }
    ws.onclose = function (e) { gone(ws, 'closed', e && e.code) }
    st.tries = (st.tries || 0) + 1
    return ws
  }
  // 늦게 오는 이벤트를 떼고 닫는다
  function drop(ws) {
    clearTimeout(ws.limit)
    ws.onopen = ws.onmessage = ws.onclose = null
    if (ws.readyState <= 1) { try { ws.close() } catch (e) {} }
  }
  function dropAlt() { if (st.alt) { drop(st.alt); st.alt = null } }
  // 새 연결 하나로 다시 시작한다
  function connect() {
    clearTimeout(st.timer)
    if (st.openAt) { noteLink('silent'); st.openAt = 0 }
    dropAlt()
    if (st.ws) retire(st.ws)
    if (st.conn !== 'off') setConn('connecting')
    // 연결 시도 제한: 잃은 첫 패킷(SYN)은 1초·3초·7초에 다시 가므로 8초면 세 번의 재전송을 기다린다.
    // 그래도 안 붙으면 새로 시도하되, 느린 회선에서 되풀이해 끊지 않게 16초·30초로 늘린다 (붙으면 처음으로)
    st.ws = dial(Math.min(OPEN_MS * Math.pow(2, st.slow || 0), 30000))
    hedgeSoon()
  }
  // 첫 연결이 잠깐 안에 안 열리면 하나를 더 연다 (첫 패킷을 잃었을 때 재전송을 기다리지 않는다)
  function hedgeSoon() {
    clearTimeout(st.hedgeTimer)
    var ws = st.ws
    st.hedgeTimer = setTimeout(function () { if (st.ws === ws && ws.readyState === 0) hedge() }, HEDGE_OPEN_MS)
  }
  function hedge() {
    if (st.alt) return
    st.altAt = Date.now()
    st.alt = dial(Math.min(2 * OPEN_MS * Math.pow(2, st.slow || 0), 30000))
  }
  // 나란히 연 쪽이 먼저 열렸다: 그쪽으로 옮긴다
  function take(ws) {
    var old = st.ws
    st.alt = null
    st.ws = ws
    if (!old) return
    if (old.readyState === 1) {
      st.quickCut = true
      noteLink('slow')
    }
    retire(old)
  }
  function opened(ws) {
    clearTimeout(st.timer)
    clearTimeout(st.hedgeTimer)
    dropAlt()
    st.check = (st.check || 0) + 1
    st.authing = false
    st.slow = 0
    st.stuck = 0
    st.openAt = Date.now()
    healed()
    setConn('on')
    // 잠금 상태를 먼저 묻고 그 답에 맞춰 읽는다: 잠겨 있으면 승인 요청만
    LK.refresh().then(refreshAll, refreshAll)
    linkBack()
    sendTaps()
    setTimeout(sendMetrics, 1500)
    if (window.RideArtifacts) RideArtifacts.revive()
  }
  function heard(m) {
    st.lastRx = Date.now()
    var d
    if (typeof m.data !== 'string') return
    try { d = JSON.parse(m.data) } catch (e) { return }
    if (d.id && st.pend[d.id]) {
      var p = st.pend[d.id]
      delete st.pend[d.id]
      // 이 회선은 제때 답한다: 다음 복귀 때 짧은 확인을 다시 써도 된다
      if (st.quickCut && st.lastRx - p.at < WAKE_MS) st.quickCut = false
      d.err ? p.rej(rpcErr(d)) : p.res(d.r)
    } else if (d.e) onEvent(d.e, d.a || [])
  }
  // 연결 시도가 제한 안에 열리지도 닫히지도 않았다
  function stalled(ws) {
    if (ws === st.ws) { st.slow = (st.slow || 0) + 1; st.stuck = (st.stuck || 0) + 1; heal() }
    gone(ws, 'timeout')
  }
  // 연결 하나가 끊겼거나 열리지 못했다. 버린 연결은 drop이 콜백을 떼어 여기까지 오지 않는다
  function gone(ws, why, code) {
    if (ws === st.alt) { drop(ws); st.alt = null; return }
    if (ws !== st.ws) return
    endProbe()
    if (st.openAt) noteLink(why, code)
    // 이미 나란히 열고 있던 연결이 있으면 그것이 이어받는다
    if (st.alt) {
      var live = !!st.openAt
      retire(ws)
      st.ws = st.alt
      st.alt = null
      if (live) setConn('connecting')
      st.openAt = 0
      hedgeSoon()
      return
    }
    // 붙자마자 끊기기를 되풀이할 때만 기다리는 시간을 이어서 늘린다
    if (st.openAt && Date.now() - st.openAt > 5000) st.retry = 0
    st.openAt = 0
    retire(ws)
    setConn('off')
    // 다시 로그인하는 중이다. 그 답이 끝내 안 와도 멈춰 있지 않는다
    if (st.authing) { clearTimeout(st.timer); st.timer = setTimeout(connect, 8000); return }
    // 첫 번째는 기다리지 않고 바로 다시 붙는다. 인증이 풀렸는지는 그동안 나란히 확인한다
    var n = st.retry++
    if (st.retry === 3) setConn('off')
    clearTimeout(st.timer)
    st.timer = setTimeout(connect, n < RETRY_MS.length ? RETRY_MS[n] : 8000)
    checkAuth()
  }
  // 로그인이 풀렸으면(토큰 재발급) 다시 로그인하거나 로그인 화면으로 간다. 그 사이 붙었으면(st.check) 늦은 답은 버린다
  function checkAuth() {
    var my = st.check = (st.check || 0) + 1
    fetch('/api/status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      if (my !== st.check || (r.status !== 401 && r.status !== 403)) return
      st.authing = true
      clearTimeout(st.timer)
      st.timer = setTimeout(connect, 8000)
      var out = function (msg) {
        if (my !== st.check) return
        st.authing = false
        clearTimeout(st.timer)
        clearTimeout(st.hedgeTimer)
        dropAlt()
        if (st.ws) retire(st.ws)
        showLogin(msg)
      }
      var t = savedDev()
      if (!t) return out(T('yourSignInDetailsChanged'))
      return authDev(t).then(function () { if (my === st.check) { st.authing = false; st.retry = 0; connect() } }, function (e) { out(e.message) })
    }).catch(function () {})
  }
  // 연결 하나를 버린다. 답을 기다리던 요청은 실패로 돌려준다: 읽던 것은 다시 붙어 새로 읽고, 보내던 글은 st.out에 남아 같은 열쇠로 다시 간다
  function retire(ws) {
    drop(ws)
    var pend = st.pend
    st.pend = {}
    Object.keys(pend).forEach(function (k) { pend[k].rej(netErr()) })
  }

  // ── 새 연결이 거듭 멈출 때 ──
  // iOS에서 앱으로 돌아온 뒤 새 WebSocket이 열리지도 닫히지도 않고 fetch만 되는 일이 신고돼 있다(WebKit 308073). 새로고침만 듣는다고 하므로,
  // 둘 넘게 멈췄고 HTTP는 되는 것을 확인했을 때 쓰던 글을 저장하고 한 번만 새로고침한다. 다시 붙은 적이 없거나 10분이 안 지났으면 되풀이하지 않는다
  var HEAL_KEY = 'maero-heal', HEAL_GAP = 600000
  function heal() {
    if (document.hidden || (st.stuck < 2 && !(st.alt && Date.now() - st.alt.since > 4000))) return
    var at = Date.now(), was = st.openAt
    fetch('/api/status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      // 느린 회선이면 HTTP도 느리다: 바로 답할 때만 멈춘 것으로 본다
      if (!r.ok || document.hidden || Date.now() - at > 3000 || st.conn === 'on' || st.openAt !== was) return
      reloadOnce()
    }).catch(function () {})
  }
  function reloadOnce() {
    var now = Date.now(), v = ''
    try { v = sessionStorage.getItem(HEAL_KEY) || '' } catch (_) { return }
    if (v && (v.slice(-1) !== '+' || now - parseInt(v, 10) < HEAL_GAP)) return
    // 올리던 첨부나 고치던 시트는 저장할 곳이 없다: 새로고침하지 않고 계속 시도한다
    if ((att && att.count()) || document.querySelector('.sheet.edited')) return
    saveDrafts()
    // 적어 두지 못하면 되풀이를 막을 수 없으므로 하지 않는다
    try { sessionStorage.setItem(HEAL_KEY, String(now)); if (sessionStorage.getItem(HEAL_KEY) !== String(now)) return } catch (_) { return }
    // 앞서 끊긴 이유와 새로고침한 일을 따로 적는다
    if (st.cut) linkBack(true)
    noteLink('reload')
    linkBack(true)
    location.reload()
  }
  function healed() {
    try { var v = sessionStorage.getItem(HEAL_KEY); if (v && v.slice(-1) !== '+') sessionStorage.setItem(HEAL_KEY, v + '+') } catch (_) {}
  }

  // ── 끊긴 기록: 폰만 아는 이유를 모았다가 다시 붙으면 맥에 보낸다 (link-log.ts). 숫자와 정해 둔 낱말뿐이다 ──
  var LINK_KEY = 'maero-links'
  function noteLink(why, code) {
    if (st.cut) return
    var now = Date.now(), back = !document.hidden && !!st.backAt && now - st.backAt < 60000 && !(st.openAt > st.backAt)
    // 다시 붙는 데 걸린 시간은 사용자가 기다린 때부터 잰다: 돌아온 뒤에 안 것이면 돌아온 때부터
    st.cut = { why: why, code: typeof code === 'number' ? code : null, visible: !document.hidden, back: back, at: back ? st.backAt : now, tries: st.tries || 0 }
    if (why !== 'slow') st.tries = 0
  }
  /** keep: 새로고침 전에 적어만 둔다 */
  function linkBack(keep) {
    var l = []
    try { l = JSON.parse(localStorage.getItem(LINK_KEY)) || [] } catch (_) {}
    if (!Array.isArray(l)) l = []
    var c = st.cut, now = Date.now()
    if (c) {
      // 숨은 동안 끊겨 돌아와서야 붙었으면 돌아온 때부터 잰다
      var from = st.backAt > c.at ? st.backAt : c.at
      l.push({ why: c.why, code: c.code, visible: c.visible, back: c.back || from !== c.at, ms: keep ? null : now - from, tries: c.why === 'slow' ? 1 : st.tries || 0, at: c.at })
    }
    st.cut = null
    st.tries = 0
    l = l.slice(-20)
    if (keep) { try { localStorage.setItem(LINK_KEY, JSON.stringify(l)) } catch (_) {} return }
    if (!l.length) return
    try { localStorage.setItem(LINK_KEY, JSON.stringify(l)) } catch (_) {}
    rpc('ui.link', [l.map(function (x) { return { why: x.why, code: x.code, visible: x.visible, back: x.back, ms: x.ms, tries: x.tries, ago: Math.max(0, now - x.at) } })]).then(function () {
      try { localStorage.removeItem(LINK_KEY) } catch (_) {}
    }, function () {})
  }
  // 알림을 누른 뒤 무슨 일이 있었는지도 맥에 남긴다 (link-log.ts). 종류와 결과를 나타내는 정해 둔 낱말과 숫자뿐이다
  var TAP_KEY = 'maero-taps'
  function noteTap(kind, via, result, from) {
    var l = taps(), now = Date.now()
    l.push({ kind: kind, via: via, result: result, ms: Math.max(0, now - from), at: now })
    try { localStorage.setItem(TAP_KEY, JSON.stringify(l.slice(-20))) } catch (_) {}
    sendTaps()
  }
  function taps() { try { var l = JSON.parse(localStorage.getItem(TAP_KEY)); return Array.isArray(l) ? l : [] } catch (_) { return [] } }
  function sendTaps() {
    var l = taps(), now = Date.now()
    if (!l.length || !st.ws || st.ws.readyState !== 1) return
    rpc('ui.tap', [l.map(function (x) { return { kind: x.kind, via: x.via, result: x.result, ms: x.ms, ago: Math.max(0, now - x.at) } })]).then(function () {
      // 보내는 사이 새로 적힌 것은 남긴다
      var rest = taps().filter(function (x) { return !l.some(function (y) { return y.at === x.at && y.via === x.via }) })
      try { if (rest.length) localStorage.setItem(TAP_KEY, JSON.stringify(rest)); else localStorage.removeItem(TAP_KEY) } catch (_) {}
    }, function () {})
  }
  // 대기 목록 다시 읽기: 앱 열기·포그라운드 복귀·30초마다. 응답이 없으면 연결이 죽은 것이라 새로 붙는다
  var BUILD = '__BUILD__'
  function checkBuild() {
    fetch('/api/status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null }).then(function (j) {
      if (!j || !j.v || j.v === BUILD) return
      var k = 'maero-reload'
      if (sessionStorage.getItem(k) === j.v) return
      // 쓰던 글·첨부가 있으면 새로고침으로 잃지 않게 다음 확인 때로 미룬다
      if ($('#input').value.trim() || (att && att.count())) return
      try { sessionStorage.setItem(k, j.v) } catch (_) {}
      location.reload()
    }).catch(function () {})
  }
  // 응답이 늦다고 바로 끊지 않는다: Tailscale DERP 릴레이처럼 한 줄로 오는 회선에서는 큰 파일(결과물 뷰어 그림 등) 뒤에
  // WebSocket 응답이 줄 서 수십 초 늦을 수 있다. 보낸 뒤 SILENT_MS 동안 아무 메시지도 오지 않거나 DEAD_MS가 지나야 새로 붙는다.
  // 앱으로 막 돌아왔을 때(st.away)는 iOS가 이미 끊어 둔 연결일 때가 많다: 옛 연결을 그대로 둔 채 HEDGE_MS 뒤에 새 연결을 나란히 열고, 먼저 답한 쪽을 쓴다.
  // WAKE_MS 동안 어느 쪽도 답이 없으면 연결 중으로 보인다. 이 짧은 확인으로 한 번 옮겼으면(st.quickCut) 새 연결이 WAKE_MS 안에
  // 답한 적이 있을 때까지는 다시 쓰지 않는다: 느린 회선에서 옮기기를 되풀이하지 않는다
  var SILENT_MS = 20000, DEAD_MS = 45000, WAKE_MS = 3000, HEDGE_MS = 300, REHEDGE_MS = 2000
  // 지금 화면에 열어 둔 대화를 맥에 알린다: 그 대화가 끝난 것은 이미 보고 있으니 알림을 보내지 않는다 (맥은 45초 뒤 스스로 잊는다)
  function sendVisible(v) {
    if (st.ws && st.ws.readyState === 1) rpc('ui.visible', [v, v ? st.sel : null]).catch(function () {})
  }
  function leave() { sendVisible(false); saveDrafts(); st.away = true; endProbe() }
  document.addEventListener('visibilitychange', function () { if (document.hidden) leave() })
  window.addEventListener('pagehide', leave)
  function syncPerms() {
    if (document.hidden || $('#app').hidden) return
    var back = st.away
    st.away = false
    if (back) st.backAt = Date.now()
    sendVisible(true)
    if (!st.ws || st.ws.readyState > 1) { if (back) st.retry = 0; connect(); return }
    if (st.ws.readyState !== 1) {
      // 나가기 전에 시작한 연결 시도는 멈춰 있을 때가 많다: 기다리지 않고 나란히 하나 더 연다
      if (back && Date.now() - st.ws.since > 1000) { dropAlt(); hedge() }
      return
    }
    var quick = back && !st.quickCut && !talking()
    if (st.probe && !quick) return
    endProbe()
    var ws = st.ws, sent = Date.now()
    st.lastSync = sent
    var id = st.probe = setInterval(function () {
      if (st.ws !== ws) return endProbe(id)
      var now = Date.now(), silent = now - Math.max(sent, st.lastRx || 0)
      if (silent >= SILENT_MS || now - sent >= DEAD_MS) {
        endProbe(id)
        st.retry = 0
        connect()
      } else if (quick) {
        if (silent >= HEDGE_MS && !st.alt && now - (st.altAt || 0) >= REHEDGE_MS) hedge()
        if (silent >= WAKE_MS && st.conn === 'on') setConn('connecting')
      }
    }, quick ? HEDGE_MS : 2000)
    rpc('perm.pending').then(function (l) { if (st.ws === ws) proven(id); setPerms(l); if (!LK.locked() && (st.tab === 'perms' || st.vanished.length)) loadHistory() }).catch(function () { endProbe(id) })
    rpc('secret.pending').then(function (l) { if (window.RideSecret) RideSecret.set(l) }).catch(function () {})
    rpc('pin.pending').then(function (l) { RidePin.set(l) }).catch(function () {})
    rpc('show.pending').then(function (l) { RideShow.set(l) }).catch(function () {})
  }
  // id를 주면 그 확인일 때만 끝낸다 (앞선 확인의 늦은 답이 새 확인을 끄지 않게)
  // 옛 연결이 답했다: 살아 있으므로 그대로 쓴다
  function proven(id) { endProbe(id); dropAlt(); if (st.conn !== 'on') setConn('on') }
  function endProbe(id) { if (id && st.probe !== id) return; clearInterval(st.probe); st.probe = 0 }
  function wake() { if (st.away && !document.hidden && st.conn !== 'on' && !st.netShown) waitNet(); checkBuild(); syncPerms(); if (window.RideArtifacts) RideArtifacts.revive() }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wake() })
  window.addEventListener('pageshow', wake)
  // focus는 결과물 뷰어 iframe을 만진 뒤 앱 버튼(PC 크기·확대)을 누를 때도 온다. 앱 전환이 아니므로 15초에 한 번만 확인한다
  window.addEventListener('focus', function () { if (Date.now() - (st.lastSync || 0) > 15000) wake() })
  // 망이 바뀌면 옛 연결은 대개 죽어 있다: 앱 복귀처럼 짧게 확인한다
  window.addEventListener('online', function () { st.away = true; wake() })
  setInterval(function () { if (!document.hidden) syncPerms() }, 30000)
  checkBuild()

  // 목록 갱신. 사라진 요청이 시간 초과였으면 이유를 잠깐 남긴다
  // 시간 초과 여부는 시계로 추측하지 않는다: 서버가 perm:resolved에 실어 보내거나, 놓쳤으면 내역(result)에서 읽는다
  function setPerms(next, handled) {
    var prev = st.perms
    st.perms = next
    if (next.some(function (n) { return !prev.some(function (p) { return p.id === n.id }) })) st.permHidden = false
    if (!handled) prev.forEach(function (p) { if (!next.some(function (n) { return n.id === p.id }) && !(st.answered && st.answered[p.id])) st.vanished.push(p) })
    renderPerms()
  }
  // 승인 모드 (코드는 mode-client.ts의 /mode.js). 채팅 머리의 단추, 설정 줄, 승인 탭에 보인다
  function setModes(s) { st.permSig = ''; MODE.set(s); updateHead(); renderPermTab(); renderSettings() }
  function loadModes() { return rpc('perm.modes').then(setModes).catch(function () {}) }
  // 거의 동시에 온 같은 묶음의 CLI 요청은 카드 한 장에 모은다. Face ID가 필요한 요청은 따로 답한다
  function permGroup(p) {
    if (!p.groupId || p.proof) return [p]
    return st.perms.filter(function (q) { return q.groupId === p.groupId && !q.proof })
  }
  function permLeads() { return st.perms.filter(function (p) { return permGroup(p)[0] === p }) }
  // 답은 이 카드에 보인 요청에만 간다
  function answerGroup(ps, btns, v) { ps.forEach(function (q) { answerPerm(q, btns, v) }) }
  function checkVanished() {
    var v = st.vanished
    st.vanished = []
    v.forEach(function (p) { if (st.ph.some(function (e) { return e.id === p.id && e.result === 'timeout' })) noteGone(p) })
  }
  function loadHistory() {
    if (LK.locked()) return Promise.resolve()
    return fetch('/api/perms/history', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { if (!r.ok) throw new Error('x'); return r.json() }).then(function (j) {
      st.ph = Array.isArray(j.items) ? j.items : []
      st.phLoaded = true
      st.phErr = false
      checkVanished()
      renderPermTab()
    }).catch(function () { st.phErr = true; renderPermTab() })
  }
  function noteGone(p) {
    if (st.gone.some(function (g) { return g.id === p.id })) return
    st.gone = st.gone.filter(function (g) { return g.id !== p.id }).concat([{ id: p.id, title: p.chatTitle, at: Date.now() }])
    setTimeout(function () { st.gone = st.gone.filter(function (g) { return g.id !== p.id }); renderPerms() }, 30000)
    renderPerms()
  }

  function pendingNow() {
    return [
      rpc('perm.pending').then(function (l) { setPerms(l) }),
      // 맥이 연 비밀값 입력 요청 (토큰은 요청마다 1회용)
      rpc('secret.pending').then(function (l) { if (window.RideSecret) RideSecret.set(l) }),
      rpc('pin.pending').then(function (l) { RidePin.set(l) }),
      rpc('show.pending').then(function (l) { RideShow.set(l) })
    ].map(function (j) { return j.catch(function () {}) })
  }
  function refreshAll() {
    // 잠겨 있으면 승인 요청과 비밀값 입력 요청만 받는다 (나머지는 맥이 거부한다). 풀리면 onChange가 다시 부른다
    if (LK.locked()) return Promise.all(pendingNow()).then(function () {
      // 승인을 부른 대화는 풀린 뒤에 연다
      if (st.pushOpen && st.perms.length && LK.locked()) { st.pushOpen = false; if (st.permFrom && st.permFrom.id) st.chatReq = st.permFrom; st.permFrom = null; showPermSheet() }
    })
    if (!st.usage) { st.usageErr = false; renderUsage() }
    flushOut()
    RideRules.changed()
    var jobs = [
      // 보던 대화는 목록을 받은 뒤에 이어 간다: 맥이 다시 켜졌으면 같은 대화의 id가 바뀌어 있다
      resume(),
      loadPast(),
      loadChats(),
      loadProjects(),
      loadProfiles(),
      loadModes(),
      loadModels(),
      loadHistory(),
      rpc('usage.get').then(function (u) { st.usage = u; st.usageErr = !u; renderUsage(); renderAccounts() }, function (e) { if (e.code !== 'net') { st.usageErr = true; renderUsage() } }),
      loadAgents(),
      syncTalk(),
      // 작업자 완료 자동 전달 표시 방식 (맥 설정: 숨김 기본 / 접힌 줄)
      rpc('session.unread').then(setUnread),
      rpc('ui.prefs').then(function (p) { var d = p && p.autoDeliveryDisplay === 'collapsed' ? 'collapsed' : 'hidden'; if (d !== st.delivery) { st.delivery = d; if (st.sel) renderMsgs() } })
    ]
    if (!document.hidden) sendVisible(true)
    jobs = jobs.map(function (j) { return j.catch(function () {}) })
    // 알림이 가리킨 대화는 목록만 있으면 연다: 한도 조회처럼 느린 것을 기다리지 않는다
    Promise.all(jobs.slice(0, 2)).then(takeNotice)
    return Promise.all(jobs.concat(pendingNow())).then(function () {
      if (LK.locked()) return
      if (st.pushOpen) { st.pushOpen = false; pushOpenNow() }
      takeNotice()
      if (st.missed) offerMissed(st.missed)
      if (st.openReq) { var oq = st.openReq; st.openReq = null; openPeer(oq) }
    })
  }

  // ── 이벤트 ──
  function onEvent(ch, a) {
    if (ch === 'chat:info') {
      var info = a[0], i = st.chats.findIndex(function (c) { return c.id === info.id })
      var renamed = i >= 0 && info.named && st.chats[i].title !== info.title
      if (i >= 0) st.chats[i] = info; else st.chats.push(info)
      if (renamed) applyName(info.id, info.title)
      renderAccounts()
      renderList(); if (st.sel === info.id) { updateHead(); syncProg(); noteView(); drawQueueNote() }
      else if (st.sel && info.parentId === st.sel) updateHead()
      if (info.role === 'chat') { mergeLogStatus(info); renderList() }
    } else if (ch === 'chat:activity') {
      // 지금 하는 일만 바뀌었다: 목록과 대화는 다시 그리지 않는다
      var on = st.chats.filter(function (c) { return c.id === a[0] })[0]
      if (on) { if (a[1]) on.activity = a[1]; else delete on.activity }
      if (a[0] === st.sel) syncProg()
    } else if (ch === 'chat:closed') {
      var gone = a[0].ids
      st.chats = st.chats.filter(function (c) { return gone.indexOf(c.id) < 0 })
      // 이 폰에서 닫은 것(selfClosed)은 요청 응답 쪽이 화면을 옮긴다
      renderAccounts()
      updateHead(); renderList(); if (st.sel && gone.indexOf(st.sel) >= 0 && !selfClosed[st.sel]) { leaveChat(); toast(T('theChatYouWereViewing')) }
      st.logs.forEach(function (g) { if (g.openChatId && gone.indexOf(g.openChatId) >= 0) { delete g.openChatId; delete g.status } })
      renderList(); chatsSoon()
    } else if (ch === 'chat:event') {
      if (a[0] === st.sel) {
        applyEvent(st.items, a[1])
        if (st.load && st.load.items) applyEvent(st.load.items, a[1])
        if (stuck) st.win = WIN
        renderMsgs(); renderStrip()
        // 오래 켜 둔 대화: 맨 아래를 보고 있을 때 최근 쪽만 다시 받아 가볍게 한다
        if (st.items.length > 1500 && stuck && !st.load) loadMsgs(st.sel, 'keep', 1)
      }
    } else if (ch === 'chats:changed') {
      chatsSoon()
    } else if (ch === 'projects:changed') {
      // 프로젝트를 추가하거나 빼면 대화가 속한 곳도 바뀐다
      loadProjects().catch(function () {}); chatsSoon(); pastSoon()
      rpc('chat.list').then(function (l) { st.chats = l; renderList() }, function () {})
    } else if (ch === 'history:changed') {
      pastSoon()
    } else if (ch === 'chat:queue') {
      takeQueue(a[0], a[1])
    } else if (ch === 'ui:see') {
      // 맥이 알림을 보내기 직전에 묻는다: 지금 화면에 보이는 대화만 답한다. 답하지 못하면 알림이 온다
      if (!document.hidden && st.sel && Array.isArray(a[1]) && a[1].indexOf(st.sel) >= 0) rpc('ui.visible', [true, st.sel, a[0]]).catch(function () {})
    } else if (ch === 'session:unread') {
      setUnread(a[0])
    } else if (ch === 'usage:update') {
      st.usage = a[0]; renderUsage(); renderAccounts()
    } else if (ch === 'app:restarting') {
      // 다른 폰이나 맥에서 눌렀어도 끊긴 까닭을 보여 준다. 내가 누른 것이면 맥이 받은 것이 확실해졌다
      if (typeof a[0] === 'string') waitRestart(a[0], st.rs && st.rs.at)
    } else if (ch === 'lock:changed') {
      LK.refresh().catch(function () {})
    } else if (ch === 'snippets:changed') {
      if (window.RideSnippets) RideSnippets.changed()
    } else if (ch === 'models:changed') {
      st.models = a[0]; updateHead()
    } else if (ch === 'perm:request') {
      if (!st.perms.some(function (p) { return p.id === a[0].id })) st.perms.push(a[0])
      st.permHidden = false
      renderPerms()
      if (navigator.vibrate) navigator.vibrate(120)
    } else if (ch === 'secret:request') {
      if (window.RideSecret) RideSecret.add(a[0])
    } else if (ch === 'secret:resolved') {
      if (window.RideSecret) RideSecret.resolved(a[0], a[1])
    } else if (ch.indexOf('pin:') === 0) {
      RidePin.event(ch, a)
    } else if (ch.indexOf('show:') === 0) {
      RideShow.event(ch, a)
    } else if (ch === 'perm:modes') {
      setModes(a[0])
      if (st.tab === 'perms' && !st.sel) loadHistory()
    } else if (ch === 'profiles:changed') {
      loadProfiles().catch(function () {})
    } else if (ch === 'rules:changed') {
      RideRules.changed()
      if (st.defBox && st.defBox.isConnected) loadDefaults()
      if (!$('#newsheet').hidden) loadDp()
      if (st.tab === 'perms' && !st.sel) loadHistory()
    } else if (ch === 'perm:resolved') {
      var gp = st.perms.filter(function (p) { return p.id === a[0] })[0]
      setPerms(st.perms.filter(function (p) { return p.id !== a[0] }), true)
      if (gp && a[1] === 'timeout' && !(st.answered && st.answered[gp.id])) noteGone(gp)
      loadHistory()
    }
  }

  // 한도로 답하지 못한 자리 (shared/provider-switch.ts limitAt과 같은 규칙)
  var LIMIT = new RegExp(__LIMIT_TEXT__, 'i'), SWITCHED = /^AI (?:변경됨|changed): (.+) → (.+)$/
  function limitAt(items, c) {
    if (!c || LEADS.indexOf(c.agent) < 0) return -1
    for (var i = items.length - 1; i >= 0; i--) {
      var x = items[i], t = x.text || ''
      if (x.kind === 'user' || (x.kind === 'notice' && SWITCHED.test(t))) return -1
      if ((x.kind === 'error' || (c.status === 'failed' && x.kind === 'assistant' && t.length < 300)) && LIMIT.test(t)) return i
    }
    return -1
  }
  // 누르면 고르는 화면이 열릴 뿐, 저절로 바뀌지 않는다
  function elsewhere() { var b = el('button', 'btn elsewhere', T('ui.aiContinueElsewhere')); b.type = 'button'; b.onclick = openModelSheet; return b }
  // 줄마다 그때 답한 AI: 바뀐 자리의 앞은 바꾸기 전 AI다
  function answered(items, agent) {
    var out = [], cur = agent
    for (var i = items.length - 1; i >= 0; i--) {
      out[i] = cur
      var m = items[i].kind === 'notice' && SWITCHED.exec(items[i].text || '')
      if (m) cur = LEADS.filter(function (k) { return AG[k].n === m[1] })[0] || cur
    }
    return out
  }
  // 데스크톱 chatModel.applyEvent와 같은 접기 규칙
  function applyEvent(items, ev) {
    var i
    switch (ev.type) {
      case 'user':
        // 자동 전달은 말풍선이 아니라 숨기거나 접은 줄로, 음성 대화 전달은 사용자 원문 문장만 (판별은 /msgsource.js)
        var MS = window.RideMsgSource
        var src = MS ? MS.source(ev) : ev.source
        if (src === 'auto-delivery') items.push({ kind: 'delivery', text: ev.text, at: ev.at || 0 })
        else items.push({ kind: 'user', text: MS ? MS.display(ev) : ev.text, voice: src === 'voice-handoff', mac: src === 'mac-work', ai: src === 'ai-typed', steered: !!ev.steered, atts: ev.attachments || [], at: ev.at || 0 })
        break
      case 'text-delta':
        i = items.findIndex(function (x) { return x.kind === 'assistant' && x.key === ev.key })
        if (i >= 0) items[i].text += ev.text
        else items.push({ kind: 'assistant', key: ev.key, msgId: ev.msgId, text: ev.text, streaming: true })
        break
      case 'text':
        i = items.findIndex(function (x) { return x.kind === 'assistant' && (x.key === ev.key || (x.msgId === ev.msgId && x.streaming)) })
        var it = { kind: 'assistant', key: ev.key, msgId: ev.msgId, text: ev.text, streaming: false, at: ev.at || 0 }
        if (i >= 0) items[i] = it; else items.push(it)
        break
      case 'tool':
        i = items.findIndex(function (x) { return x.kind === 'tool' && x.toolId === ev.toolId })
        if (i >= 0) { items[i].status = ev.status; if (ev.name) items[i].name = ev.name; if (ev.input) items[i].input = ev.input }
        else items.push({ kind: 'tool', toolId: ev.toolId, name: ev.name, input: ev.input, status: ev.status })
        break
      case 'image': items.push({ kind: 'image', id: ev.id, name: ev.name, url: ev.url || '' }); break
      case 'error': items.push({ kind: 'error', text: ev.message }); break
      case 'notice': items.push({ kind: 'notice', text: ev.text, mark: ev.mark || '' }); break
      case 'turn-done': items.forEach(function (x) { if (x.kind === 'assistant') x.streaming = false }); break
    }
  }

  // ── 탭 ──
  // 화면은 채팅·승인·설정 셋. 한도(usage)는 채팅 목록에서 한 단계 들어간 화면이라 채팅 탭이 켜진 채로 있다
  function showTab(t) {
    if (picking && (t !== 'chats' || st.sel)) setPicking(false)
    if (t !== 'usage' && !st.sel && history.state && history.state.usage) history.replaceState(null, '')
    st.tab = t
    closeMore(false)
    $('#v-chats').hidden = t !== 'chats' || !!st.sel
    ;['usage', 'perms', 'settings'].forEach(function (k) { $('#v-' + k).hidden = t !== k || !!st.sel })
    ;['chats', 'perms', 'settings'].forEach(function (k) { $('#tab-' + k).setAttribute('aria-current', k === t || (k === 'chats' && t === 'usage') ? 'page' : 'false') })
    $('#v-chat').hidden = !st.sel
    $('#tabs').hidden = !!st.sel
    if (t === 'settings' && !st.sel) renderSettings()
    renderPerms()
    if (st.viewed !== st.sel) { st.viewed = st.sel; if (!document.hidden) sendVisible(true) }
  }
  function openUsage() {
    showTab('usage')
    if (!(history.state && history.state.usage)) history.pushState({ usage: 1 }, '')
  }
  $('#usageBack').onclick = function () { if (history.state && history.state.usage) history.back(); else showTab('chats') }
  $('#tab-chats').onclick = function () { showTab('chats'); loadChats().catch(function () {}) }
  $('#tab-perms').onclick = function () { showTab('perms'); st.permNote = ''; loadHistory(); syncPerms() }
  $('#tab-settings').onclick = function () { showTab('settings') }

  // ── 새 대화: 에이전트만 고른다 (폴더·권한 모드는 맥이 정한 기본값. 폰에서 바꿀 수 없다) ──
  var GEN_AGENTS = { claude: false, codex: true, gemini: true }
  function genOn() { return st.mode === 'image' }
  function canGen(agent) { var a = (st.agents || []).filter(function (x) { return x.agent === agent })[0]; return a && typeof a.gen === 'boolean' ? a.gen : !!GEN_AGENTS[agent] }
  // 첨부 메뉴에서 켜는 다음 메시지의 일: 켜져 있으면 입력란 아래에 이름과 끄기가 보인다
  var MODES = { image: { n: T('createImage2'), i: 'imageplus' } }
  function updateGen() {
    var c = chatInfo()
    if (genOn() && !(c && canGen(c.agent))) st.mode = ''
    var b = $('#modeChip'), m = MODES[st.mode]
    b.hidden = !m
    b.textContent = ''
    if (m) { b.appendChild(ic(m.i)); b.appendChild(el('span', '', m.n)); b.appendChild(ic('x')); b.setAttribute('aria-label', T('turnOff', { n: m.n })) }
  }
  function setMode(k) {
    st.mode = st.mode === k ? '' : k
    updateHead()
    growInput()
    if (st.mode) $('#input').focus()
  }
  $('#modeChip').onclick = function () { setMode(st.mode) }
  var IMG_DEFAULT = { claude: 'direct', codex: 'direct', gemini: 'direct' }
  function loadAgents() { return rpc('agents.list').then(function (l) { st.agents = Array.isArray(l) ? l : []; if (!$('#newsheet').hidden) renderAgents() }) }
  function agentRow(k) {
    var a = (st.agents || []).filter(function (x) { return x.agent === k })[0]
    var u = st.usage && st.usage[k]
    var lines = []
    if (a && !a.installed) lines.push([T('notInstalledOnTheMac2'), 'bad'])
    else if (a && a.login === 'login-required') lines.push([T('signInNeededOnThe'), 'warn'])
    else if (a && a.login === 'payment-required') lines.push([T('paymentNeeded', { company: AG[k].co || '' }), 'warn'])
    if (AG[k].co) lines.push([T('contentGoesTo', { company: AG[k].co }), ''])
    if (a && a.untested) lines.push([T('untestedAgent'), 'warn'])
    if (u && u.limitReached) lines.push([T('limitReached'), 'bad'])
    else if (u && u.state === 'ok' && worst(u) != null) lines.push([T('left', { v: 100 - Math.round(worst(u)) }), ''])
    // 사진 첨부는 대부분 되므로, 안 되는 에이전트만 알린다
    if ((a ? a.image : IMG_DEFAULT[k]) === 'path') lines.push([T('imagesArePassedAsFile'), ''])
    if (!st.agents) lines.push([T('checkingInstallAndSignIn'), ''])
    if (!lines.length) lines.push([canGen(k) ? T('canCreateImages') : T('chatAndCode'), ''])
    var dp = dpFor(k)
    if (dp) lines.push([st.dpSkip ? T('startWithoutTheDefaultPrompt') : T('defaultPromptOn', { n: dp.length }), ''])
    var b = el('button', 'ag')
    b.type = 'button'
    if (!st.agents) b.setAttribute('aria-busy', 'true')
    b.appendChild(mark(k, false))
    var tx = el('span', 'tx')
    tx.appendChild(el('span', 't', AG[k].n))
    lines.forEach(function (l) { tx.appendChild(el('span', 'm' + (l[1] ? ' ' + l[1] : ''), l[0])) })
    b.appendChild(tx)
    var on = !!st.pick && st.pick.agent === k
    b.setAttribute('aria-pressed', on ? 'true' : 'false')
    b.appendChild(ic(on ? 'check-circle' : 'circle', 'go'))
    b.onclick = function () { st.pick.touched = true; st.pick.agent = k; renderNew() }
    return b
  }
  function renderAgents() {
    var box = $('#newsheet .ags')
    if (!box) return
    box.textContent = ''
    if (st.agents && !canPick(st.pick.agent)) st.pick.agent = 'claude'
    newAgents().forEach(function (k) { if (!(st.pick.kind === 'orchestrator' && !canLead(k))) box.appendChild(agentRow(k)) })
    renderDpSkip()
  }
  // 새 대화의 기본 프롬프트: 에이전트별 글이 공통보다 우선 (shared/default-prompt.ts resolveDefaultPrompt와 같은 규칙)
  function dpFor(k) { var d = st.dp; return d && !(st.pick && st.pick.kind === 'orchestrator' && !d.applyToOrchestrator) ? ((d.agents && d.agents[k]) || d.text || '') : '' }
  function loadDp() { return rpc('ui.defaultPrompt').then(function (d) { st.dp = d || null; if (!$('#newsheet').hidden) renderAgents() }, function () { st.dp = null }) }
  function renderDpSkip() {
    var box = $('#newsheet .dpbox')
    if (!box) return
    box.textContent = ''
    var any = !!st.pick && !!dpFor(st.pick.agent)
    box.hidden = !any
    if (!any) return
    var l = el('label', 'dprow')
    var cb = el('input'); cb.type = 'checkbox'; cb.checked = !!st.dpSkip
    cb.onchange = function () { st.dpSkip = cb.checked; renderAgents() }
    l.appendChild(cb); l.appendChild(el('span', 't', T('skipTheDefaultPromptThis')))
    box.appendChild(l)
  }
  function closeNew() { st.pick = null; var b = $('#newsheet'); b.hidden = true; b.textContent = ''; var o = st.newOpener; st.newOpener = null; if (o && o.focus) o.focus() }
  function newAgents() { return ['claude', 'codex', 'gemini'].concat((st.agents || []).map(function (a) { return a.agent }).filter(function (k) { return ACP[k] })) }
  function canPick(k) { return newAgents().indexOf(k) >= 0 }
  function canLead(k) { return k !== 'gemini' && !ACP[k] }
  var KINDS = [['chat', T('chatWord')], ['orchestrator', T('orchestration')]]
  // ── 프로젝트: 이름·id만 받는다 (폴더 경로는 폰에 오지 않는다). 폴더 추가·이름 바꾸기·고정은 PC에서 한다 ──
  function setProjects(r) {
    st.projects = r && Array.isArray(r.projects) ? r.projects : []; st.projLast = r && r.last || null; st.projErr = false
    if (st.proj && st.proj !== 'general' && !projById(st.proj)) st.proj = ''
  }
  function loadProjects() {
    if (LK.locked()) return Promise.resolve()
    return rpc('projects.list').then(function (r) { if (LK.locked()) return; setProjects(r); renderList(); fillPick(); renderNew() }, function (e) { if (e.code !== 'net') { st.projErr = true; renderNew() } throw e })
  }
  function loadProfiles() { return rpc('profiles.list').then(function (r) { if (LK.locked()) return; setProfiles(r) }) }
  function setProfiles(r) { st.profiles = r || {}; renderNew(); updateHead(); renderAccounts(); renderSettings() }
  function projById(id) { return (st.projects || []).filter(function (p) { return p.id === id })[0] }
  // 목록에 없는 프로젝트의 대화는 "일반"으로 본다
  function projIn(x) { return !st.proj || (projById(x.projectId) ? x.projectId : 'general') === st.proj }
  function projName(id) { var p = projById(id); return p ? p.name : T('generalProject') }
  function acctName(id) { return !id || id === 'default' ? T('defaultAccount') : id }
  function sheetHead(title, back) {
    var hd = el('div', 'hd')
    if (back) { var bk = el('button', 'icon-btn'); bk.type = 'button'; bk.setAttribute('aria-label', T('back')); bk.appendChild(ic('chevron-left')); bk.onclick = back; hd.appendChild(bk) }
    hd.appendChild(el('h2', '', title))
    var x = el('button', 'icon-btn close'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeNew
    hd.appendChild(x)
    return hd
  }
  function newSheet(title, back) {
    var b = $('#newsheet')
    if (b.hidden) st.newOpener = document.activeElement
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', title)
    sh.appendChild(el('div', 'grab'))
    sh.appendChild(sheetHead(title, back))
    b.appendChild(sh)
    b.onclick = function (e) { if (e.target === b) closeNew() }
    return sh
  }
  // 프로젝트 고르기: 새로 만들기·목록 거르기·옮기기가 같이 쓴다. o = { title, cur, all, move, back, onPick(id) } (id: 프로젝트 | 'general' | '' 모두)
  // move: 옮기기 { placed }. 안내를 보이고, 직접 옮긴 대화면 되돌리기(onPick(null))를 더한다. 새 프로젝트 만들기는 없다
  function openProjects(o) {
    var sh = newSheet(o.title, o.back)
    var q = el('input', 'pq'); q.type = 'search'; q.placeholder = T('findAProject'); q.setAttribute('aria-label', T('findAProject')); q.autocomplete = 'off'
    if (o.move) sh.appendChild(el('p', 'note', T('moveKeepsFolder')))
    if ((st.projects || []).length > 5) sh.appendChild(q)
    var box = el('div', 'plist')
    sh.appendChild(box)
    function row(id, name, icon, note) {
      var b = el('button', 'prow'); b.type = 'button'
      b.setAttribute('aria-pressed', o.cur === id ? 'true' : 'false')
      b.appendChild(ic(icon)); b.appendChild(el('span', 't', name))
      if (note) b.appendChild(el('span', 'n', note))
      if (o.cur === id) b.appendChild(ic('check', 'go'))
      b.onclick = function () { o.onPick(id) }
      return b
    }
    function draw() {
      var k = q.value.normalize('NFC').trim().toLowerCase()
      var hit = (st.projects || []).filter(function (p) { return p.name.normalize('NFC').toLowerCase().indexOf(k) >= 0 })
      box.textContent = ''
      if (o.all && !k) box.appendChild(row('', T('allChats'), 'list'))
      ;[[T('pinned'), true], [T('recent'), false]].forEach(function (g) {
        var l = hit.filter(function (p) { return !!p.pinned === g[1] })
        if (!l.length) return
        box.appendChild(el('h3', 'psec', g[0]))
        l.forEach(function (p) {
          var b = row(p.id, p.name, p.missing ? 'folder-x' : 'folder', p.missing ? T('folderMissing') : '')
          // 폴더가 없어진 프로젝트에서는 새로 만들 수 없다. 지난 대화는 볼 수 있다
          if (p.missing && !o.all && !o.move) b.disabled = true
          box.appendChild(b)
        })
      })
      if (!k) { box.appendChild(el('h3', 'psec', T('noProject'))); box.appendChild(row('general', T('generalProject'), 'chat')) }
      else if (!hit.length) box.appendChild(el('p', 'note', T('noMatchingProjects')))
      if (!st.projects && st.projErr) box.appendChild(el('p', 'note', T('couldntLoadProjectsCloseThis')))
    }
    q.oninput = draw
    draw()
    var c = sh.querySelector('.close')
    if (o.move) {
      if (o.move.placed) {
        var un = el('button', 'btn lg mv-back', T('moveBackToFolder')); un.type = 'button'
        un.onclick = function () { o.onPick(null) }
        sh.appendChild(un)
      }
      if (c) c.focus()
      return
    }
    var f = el('form', 'pnew'), nm = el('input'), go = el('button', 'btn', T('create')), er = el('p', 'note bad')
    nm.type = 'text'; nm.maxLength = 60; nm.placeholder = T('newProjectName'); nm.setAttribute('aria-label', T('newProjectName')); nm.autocomplete = 'off'
    go.type = 'submit'; go.disabled = true
    er.setAttribute('role', 'alert'); er.hidden = true
    nm.oninput = function () { go.disabled = !nm.value.trim(); er.hidden = true }
    f.onsubmit = function (e) {
      e.preventDefault()
      if (go.disabled) return
      go.disabled = true
      rpc('projects.create', [nm.value]).then(function (r) { setProjects(r); renderList(); if (sh.isConnected) o.onPick(r.id); toast(T('projectCreated')) }, function (err) { go.disabled = false; er.textContent = err.message; er.hidden = false })
    }
    f.appendChild(nm); f.appendChild(go)
    sh.appendChild(el('h3', 'psec', T('newProject')))
    sh.appendChild(f); sh.appendChild(er)
    sh.appendChild(el('p', 'note', T('createsAFolderWithThis')))
    if (c) c.focus()
  }
  // 처음 고른 값: 보고 있던 프로젝트 > 마지막에 쓴 프로젝트 > 일반. 직접 고른 뒤에는 덮어쓰지 않는다
  function fillPick() {
    var p = st.pick, l = st.projLast
    if (!p) return
    if (!p.touched) {
      var want = st.proj || (l && l.projectId) || 'general', w = projById(want)
      p.proj = w && !w.missing ? want : 'general'
      if (l) { p.kind = l.kind; p.agent = l.agent }
    } else if (p.proj !== 'general' && (!projById(p.proj) || projById(p.proj).missing)) p.proj = 'general'
    if (p.kind === 'orchestrator' && !canLead(p.agent)) p.agent = 'claude'
  }
  // 쓸 계정은 AI마다 앱 전체에 하나다 (설정 › 계정에서 바꾼다). 한도가 차도 저절로 바꾸지 않는다
  function acctFor(k) {
    var x = st.profiles && st.profiles[k]
    if (!x) return null
    return x.active
  }
  function renderNew() {
    var box = $('#newsheet .nform'), p = st.pick
    if (!box || !p) return
    renderAgents()
    var pr = projById(p.proj), pb = box.querySelector('.pcur')
    pb.textContent = ''
    pb.appendChild(ic(pr ? 'folder' : 'chat')); pb.appendChild(el('span', 't', pr ? pr.name : T('generalProject')))
    if (!pr) pb.appendChild(el('span', 'n', T('noProject')))
    pb.appendChild(ic('chevron-right', 'go'))
    pb.setAttribute('aria-label', T('projectChange', { v: pr ? pr.name : T('generalProject') }))
    var ks = box.querySelector('.kinds')
    ks.textContent = ''
    KINDS.forEach(function (k) {
      var b = el('button', '', k[1]); b.type = 'button'; b.setAttribute('aria-pressed', p.kind === k[0] ? 'true' : 'false')
      b.onclick = function () { p.touched = true; p.kind = k[0]; if (p.kind === 'orchestrator' && !canLead(p.agent)) p.agent = 'claude'; renderNew() }
      ks.appendChild(b)
    })
    box.querySelector('.kindnote').textContent = p.kind === 'orchestrator' ? T('theOrchestratorCreatesWorkersAnd') : ''
    box.querySelector('.kindnote').hidden = p.kind !== 'orchestrator'
    var as = box.querySelector('.accts'), cur = acctFor(p.agent)
    as.textContent = ''
    as.appendChild(el('span', 'note', cur ? acctName(cur) : T('loadingAccounts')))
    var go = box.querySelector('.start')
    go.disabled = !!p.busy || !cur || !st.projects
    go.textContent = p.busy ? T('opening') : p.kind === 'orchestrator' ? T('startOrchestration') : T('startChat')
  }
  function openNew() {
    st.dpSkip = false
    st.pick = { proj: 'general', kind: 'chat', agent: 'claude', touched: false, busy: false }
    fillPick()
    drawNew()
    loadAgents().catch(function () {})
    loadDp()
    loadProjects().catch(function () {})
    loadProfiles().catch(function (err) { toast(T('couldntLoadAccounts', { message: err.message }), true) })
  }
  function drawNew() {
    var sh = newSheet(T('newWord'))
    var form = el('div', 'nform')
    function part(title, cls) { form.appendChild(el('h3', 'psec', title)); var d = el('div', cls); if (cls !== 'ags') { d.setAttribute('role', 'group'); d.setAttribute('aria-label', title) } form.appendChild(d); return d }
    form.appendChild(el('h3', 'psec', T('project')))
    var pb = el('button', 'pcur prow'); pb.type = 'button'
    pb.onclick = function () { openProjects({ title: T('chooseAProject'), cur: st.pick.proj, back: drawNew, onPick: function (id) { st.pick.touched = true; st.pick.proj = id; drawNew() } }) }
    form.appendChild(pb)
    part(T('type'), 'kinds dpseg')
    form.appendChild(el('p', 'note kindnote'))
    part('AI', 'ags')
    part(T('account'), 'accts dpseg')
    var dpb = el('div', 'dpbox'); dpb.hidden = true
    form.appendChild(dpb)
    var more = el('details', 'more'), nt = el('ul', 'notes')
    more.appendChild(el('summary', '', T('details')))
    ;[['file', T('workHappensInTheChosen')], ['info', T('addAccountsAndSignIn')], ['shield-check', T('onlyClaudesToolRequestsCome')], ['settings', T('toChooseAModelOpen')]].forEach(function (n) { var li = el('li'); li.appendChild(ic(n[0])); li.appendChild(el('span', '', n[1])); nt.appendChild(li) })
    more.appendChild(nt)
    form.appendChild(more)
    var bar = el('div', 'sticky'), go = el('button', 'btn primary start'); go.type = 'button'
    go.onclick = startChat
    bar.appendChild(go); form.appendChild(bar)
    sh.appendChild(form)
    renderNew()
    pb.focus()
  }
  function startChat() {
    var p = st.pick, a = p && acctFor(p.agent)
    if (!p || p.busy || !a) return
    p.busy = true
    renderNew()
    rpc('chat.new', [{ projectId: p.proj === 'general' ? null : p.proj, kind: p.kind, agent: p.agent, profile: a, useDefaultPrompt: !st.dpSkip }]).then(function (info) {
      if (!st.chats.some(function (c) { return c.id === info.id })) st.chats.push(info)
      // 다른 프로젝트만 보던 중이면 새 대화가 목록에서 보이게 한다
      if (!projIn(info)) st.proj = ''
      closeNew()
      renderList()
      if (st.tab !== 'chats') showTab('chats')
      openChat(info.id)
      chatsSoon()
      // 새 대화: 헤더 상태 줄(모델)을 잠깐 강조해 여기를 눌러 바꿀 수 있음을 알린다
      var hb = $('#headBtn'); hb.classList.add('flash'); setTimeout(function () { hb.classList.remove('flash') }, 2600)
    }, function (err) {
      p.busy = false
      renderNew()
      toast(T('couldntCreate', { message: err.message }), true)
    })
  }
  // 채팅 탭 맨 위: 어느 프로젝트의 대화를 보는지. 누르면 고른다
  function projLine() {
    if (!st.projects || (!st.projects.length && !st.proj)) return null
    var p = projById(st.proj), name = !st.proj ? T('allChats') : projName(st.proj), b = el('button', 'pline')
    b.type = 'button'
    b.setAttribute('aria-haspopup', 'dialog')
    b.appendChild(ic(!st.proj ? 'list' : p ? p.missing ? 'folder-x' : 'folder' : 'chat')); b.appendChild(el('span', 't', name))
    if (p && p.missing) b.appendChild(el('span', 'n', T('folderMissing')))
    b.appendChild(ic('chevron-down', 'go'))
    b.setAttribute('aria-label', T('showingProjectChange', { name: name }))
    b.onclick = function () { openProjects({ title: T('viewByProject'), cur: st.proj, all: true, onPick: function (id) { st.proj = id; closeNew(); $('#chatsPane').scrollTop = 0; renderChats() } }) }
    return b
  }
  $('#newBtn').onclick = openNew
  // ── 규칙: 맥의 설정 › 규칙과 같은 화면 (코드는 rules-client.ts의 /rules.js). 채팅 규칙과 같은 시트 자리를 쓴다 ──
  function openAbsRules() {
    var b = $('#rulesheet'), sh = el('div', 'sheet'), hd = el('div', 'hd'), x = el('button', 'icon-btn close')
    st.rulesOpener = document.activeElement
    b.textContent = ''
    b.hidden = false
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', T('ui.setTabRules'))
    x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeRules
    hd.appendChild(el('h2', '', T('ui.setTabRules'))); hd.appendChild(x)
    sh.appendChild(el('div', 'grab')); sh.appendChild(hd)
    b.appendChild(sh)
    b.onclick = function (e) { if (e.target === b) closeRules() }
    RideRules.open(sh)
    x.focus()
  }

  // ── 채팅 규칙: 이 채팅에만 적용되는 지시문 (다음 메시지부터). 저장·비우기는 chat.setSessionRules ──
  var RULES_MAX = 10000
  function closeRules() { var b = $('#rulesheet'); RideRules.closed(); b.hidden = true; b.textContent = ''; var o = st.rulesOpener; st.rulesOpener = null; if (o && o.focus) o.focus() }
  function openRules() {
    var c = chatInfo()
    if (!c) return
    var id = c.id, saved = c.sessionRules || '', b = $('#rulesheet')
    st.rulesOpener = document.activeElement
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', T('chatRules'))
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd')
    hd.appendChild(el('h2', '', T('chatRules')))
    var x = el('button', 'icon-btn close'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeRules
    hd.appendChild(x)
    sh.appendChild(hd)
    var ta = el('textarea'); ta.value = saved; ta.setAttribute('aria-label', T('chatRules')); ta.placeholder = T('rulesForThisChatOnly')
    sh.appendChild(ta)
    var cnt = el('div', 'cntl')
    sh.appendChild(cnt)
    // 저장소는 시트를 겹치지 않고 이 시트를 잠시 숨긴 채 같은 자리에서 연다 (닫으면 돌아온다)
    var store = window.RideSnippets ? RideSnippets.rulesBar(function () { return ta.value }, function (v) { ta.value = v; refresh() }, { hide: function () { b.hidden = true }, show: function () { b.hidden = false } }) : null
    if (store) sh.appendChild(store)
    sh.appendChild(el('p', 'note', T('appliesFromTheNextMessage')))
    var acts = el('div', 'acts sticky')
    var clr = el('button', '', T('clear')); clr.type = 'button'
    var sv = el('button', 'save', T('save')); sv.type = 'button'
    acts.appendChild(clr); acts.appendChild(sv)
    sh.appendChild(acts)
    b.appendChild(sh)
    function refresh() {
      var n = ta.value.trim().length, over = n > RULES_MAX
      cnt.textContent = T('nRULESMAXText', { n: n, RULESMAX: RULES_MAX })
      cnt.className = 'cntl' + (over ? ' bad' : '')
      sv.disabled = over || ta.value.trim() === saved
      clr.disabled = !saved
      if (store) store.update()
    }
    function save(v) {
      sv.disabled = true; clr.disabled = true
      var before = saved
      rpc('chat.setSessionRules', [id, v]).then(function (r) {
        var msg = (v ? T('chatRulesSaved') : T('chatRulesCleared')) + (r && r.pending ? T('theyApplyOnceTheCurrent') : '')
        // 비우기는 확인 대신 되돌리기를 준다
        toast(msg, false, v ? 4500 : 8000, v ? null : { fn: function () { rpc('chat.setSessionRules', [id, before]).then(function () { toast(T('chatRulesRestored')) }, function (err) { toast(T('couldntUndo', { message: err.message }), true) }) } })
        closeRules()
      }, function (err) { toast(T('couldntSaveChatRules', { message: err.message }), true); refresh() })
    }
    ta.oninput = refresh
    sv.onclick = function () { save(ta.value.trim()) }
    clr.onclick = function () { save('') }
    b.onclick = function (e) { if (e.target === b) closeRules() }
    refresh()
    // 규칙이 비었을 때만 바로 입력하게 한다 (있으면 키보드 없이 내용부터 보여 준다)
    if (!saved) ta.focus(); else { ta.scrollTop = 0; x.focus() }
  }

  // 비밀값 입력 시트 (맥이 연 요청에만 답한다, 코드는 secret-client.ts의 /secret.js)
  if (window.RideSecret) RideSecret.init({ rpc: rpc, toast: toast })
  RidePin.init({ rpc: rpc, toast: toast })
  RideShow.init({ rpc: rpc, toast: toast })

  // ── 앱 잠금 (코드는 lock-client.ts의 /lock.js, 막는 일은 맥 서버). 잠기면 화면과 메모리에 남은 내용을 지우고, 풀리면 다시 읽는다 ──
  function showPermSheet() { st.permHidden = false; renderPerms() }
  // 잠긴 동안 쓸 수 있는 것: 승인·비밀값·확인 시트와 잠금 화면. 나머지는 초점도 받지 않게 한다 (#app은 renderPerms가 정한다)
  function lockRest(on) {
    [].forEach.call(document.body.children, function (e) { if (['app', 'login', 'perms', 'confirmsheet', 'secsheet', 'lockview'].indexOf(e.id) < 0 && e.tagName !== 'SCRIPT') e.inert = on })
  }
  LK.init({
    rpc: rpc, toast: toast,
    alt: function (host) { return altUrls().filter(function (u) { return new URL(u).hostname === host })[0] || '' },
    go: goAlt,
    waiting: function () { return st.perms.length },
    showPerms: showPermSheet,
    onChange: function (locked) {
      lockRest(locked)
      if (!locked) { showTab(st.tab); refreshAll(); return }
      saveDrafts()
      if (RideRules.isOpen()) closeRules()
      RideShow.lock()
      $('#toast').textContent = ''
      setBig(false)
      $('#input').value = ''
      st.draftOf = null
      growInput()
      var no = $('#confirmsheet .cancel'); if (no) no.click()
      clearOverlays()
      var sn = $('#snipsheet'); if (sn && !sn.hidden && !sn.querySelector('.edited')) RideSnippets.close()
      if (picking) setPicking(false)
      st.chats = []; st.logs = []; st.items = []; st.queue = []; st.ph = []; st.unread = []; st.projects = st.projLast = st.profiles = st.pick = null; st.proj = ''; past.list = []; st.expanded = {}; st.load = st.cursor = null; st.older = ''; st.loadSlow = st.histErr = false
      st.listOk = st.logsLoaded = st.logsErr = st.phLoaded = st.histLoaded = past.loaded = false
      st.permSig = ''
      MODE.set(null)
      MODE.button($('#amBtn'), '')
      $('#title').textContent = $('#chatSub').textContent = $('#acctbar').textContent = $('#permsPane').textContent = ''
      $('#acctbar').hidden = true; $('#acctbar').removeAttribute('aria-label')
      if (st.sel) { renderMsgs(true); renderStrip() }
      showTab(st.tab)
      renderChats()
    }
  })
  RideResource.init({ rpc: rpc })
  MODE.init({ rpc: rpc, toast: toast, confirm: confirmSheet, prove: LK.prove, changed: setModes })
  RideRules.init({ rpc: rpc, toast: toast, prove: LK.prove, lockOn: LK.on, drafted: function () { renderSettings() }, prompt: function (d) { st.dp = d } })
  // ── 저장소: 프롬프트는 눌러서 복사·입력창에 넣기, 규칙은 채팅 규칙 시트에서 가져오기 (코드는 snippets-client.ts의 /snippets.js) ──
  var storeOpen = null
  if (window.RideSnippets) {
    RideSnippets.init({ rpc: rpc, toast: toast })
    storeOpen = function () {
      RideSnippets.open({ kind: 'prompt', onInsert: function (t) {
        var inp = $('#input')
        inp.value = inp.value.trim() ? inp.value.replace(/\s+$/, '') + '\n' + t : t
        inp.dispatchEvent(new Event('input'))
        inp.focus()
      } })
    }
  }
  function openStore() { if (storeOpen) storeOpen() }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#rulesheet').hidden) closeRules() })
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#newsheet').hidden) closeNew() })

  // ── 승인 알림: 설정 탭과 첫 접속 안내 배너 (코드는 push-client.ts의 /push.js) ──
  var BANNER_KEY = 'maero.pushBannerDismissed'
  var pushState = 'unknown'
  function bannerHidden() { try { return localStorage.getItem(BANNER_KEY) === '1' } catch (_) { return false } }
  // 아이폰 앱 안에서는 맥이 앱 알림을 보낼 수 있을 때만(애플 푸시 키가 있을 때만) 알림 화면이 있다
  function hasPush() { return !!window.RidePush && !(window.MaeroApp && (pushState === 'unknown' || pushState === 'mac')) }
  function refreshPush() {
    if (!window.RidePush) return
    RidePush.state().then(function (s) { if (s !== pushState) { pushState = s; renderList(); paintPush() } })
  }
  // ── 설정 탭: 줄을 누르면 그 항목 하나만 시트로 연다. ──
  var PUSH_WORD = { on: T('on'), off: T('off'), denied: T('offInIphoneSettings'), home: T('homeScreenAppOnly'), unsupported: T('unavailable') }
  function closeSettings() { var b = $('#setsheet'); b.hidden = true; b.textContent = ''; var o = st.setOpener; st.setOpener = null; renderSettings(); if (o && o.focus) { if (o.isConnected) o.focus(); else { var again = o.id && document.getElementById(o.id); if (again) again.focus() } } }
  function setRow(id, icon, title, value, fn) {
    var b = el('button', 'row set-row'); b.type = 'button'; b.id = id
    b.appendChild(ic(icon)); b.appendChild(el('span', 't', title))
    if (value) b.appendChild(el('span', 'v', value))
    b.appendChild(ic('chevron-right', 'go'))
    b.onclick = fn
    return b
  }
  function renderSettings() {
    var box = $('#setPane')
    if (st.tab !== 'settings' || st.sel) return
    box.textContent = ''
    var g = el('div', 'set-list')
    if (hasPush()) g.appendChild(setRow('set-push', 'bell', T('notifications'), PUSH_WORD[pushState] || '', function () { openSettings('push') }))
    var am = setRow('set-mode', MODE.of(null) === 'bypass' ? 'shield-alert' : 'shield-check', T('approvals'), MODE.name(null), function () { openSettings('mode') })
    if (MODE.of(null) === 'bypass') am.classList.add('apm-on')
    g.appendChild(am)
    g.appendChild(setRow('set-rules', 'list', T('ui.setTabRules'), RideRules.unsaved() ? T('ui.setUnsaved') : '', openAbsRules))
    g.appendChild(setRow('set-account', 'user', T('ui.accounts'), '', function () { openSettings('account') }))
    g.appendChild(setRow('set-models', 'sliders', T('ui.newChatDefaults'), '', function () { openSettings('models') }))
    g.appendChild(setRow('set-lock', 'lock', T('appLock'), LK.status(), function () { openSettings('lock') }))
    if (window.RideVoice && RideVoice.card) g.appendChild(setRow('set-voice', 'mic', T('voiceInput'), RideVoice.autoSend() ? T('sendRightAway') : T('sendManually'), function () { openSettings('voice') }))
    g.appendChild(setRow('set-resource', 'gauge', T('ui.resTitle'), '', function () { openSettings('resource') }))
    g.appendChild(setRow('set-lang', 'globe', T('language'), st.lang ? langName(st.lang) : '', function () { openSettings('lang') }))
    box.appendChild(g)
    var gr = el('div', 'set-list')
    gr.appendChild(setRow('set-restart', 'power', T('restartTheMac'), '', askRestart))
    box.appendChild(gr)
    // 아이폰 앱 안에서만: 위젯과 맥 연결은 앱의 설정에 있다
    if (window.MaeroApp) {
      var g2 = el('div', 'set-list')
      g2.appendChild(setRow('set-app', 'phone', T('widgetsAndConnection'), '', function () { MaeroApp.settings() }))
      box.appendChild(g2)
    }
  }
  // ── 맥의 마에로 다시 시작: 한 번 묻고, 끊기는 것의 이름을 보여 준다. 앱 잠금을 켠 폰은 Face ID로 확인한다 ──
  var RS_ANSWER = 12000
  // 연결은 남아 있는데 맥의 마에로가 멈춰 답하지 않는 경우
  function rsReply(p) {
    return Promise.race([p, new Promise(function (_, no) { setTimeout(function () { no(new Error(T('restartNoAnswer'))) }, RS_ANSWER) })])
  }
  function askRestart() {
    if (st.rs || st.rsAsk) return
    if (st.conn !== 'on') { toast(T('restartNoLink'), true); return }
    st.rsAsk = true
    rsReply(rpc('app.restartPlan')).then(function (p) {
      st.rsAsk = false
      var l = p.items.map(function (i) { return !i.title ? T('ui.worker') : i.kind === 'worker' ? T('ui.restartWorker', { title: i.title }) : i.kind === 'terminal' ? T('ui.restartTerminal', { title: i.title }) : i.title })
      if (l.length > 6) l = l.slice(0, 6).concat(T('ui.restartMore', { n: l.length - 6 }))
      var body = [T('ui.restartKeeps')]
      if (p.waiting) body.push(T('ui.restartWaiting', { n: p.waiting }))
      if (p.update) body.push(p.update === 'staged' ? T('ui.restartUpdateStaged') : T('ui.restartUpdateReady'))
      confirmSheet({ title: l.length ? T('ui.restartAskCut', { n: p.items.length }) : T('ui.restartAsk'), list: l.length ? l : null, body: body, ok: T('ui.updateRestart'), danger: true, onOk: function () { runRestart(p.boot) } })
    }).catch(function (err) { st.rsAsk = false; toast(err.code === 'net' ? T('restartNoLink') : err.message, true) })
  }
  function runRestart(boot) {
    if (st.rs || st.rsAsk) return
    st.rsAsk = true
    LK.prove('restart:' + boot, true, function (proof) { return rsReply(rpc('app.restart', proof ? [proof] : [])) }).then(function (r) {
      st.rsAsk = false
      if (r && r.boot) waitRestart(r.boot, st.rs && st.rs.at)
    }).catch(function (err) {
      st.rsAsk = false
      // 답을 받기 전에 끊겼다: 맥이 받았는지는 다시 붙으면 안다
      if (err.code === 'net') { if (!st.rs) waitRestart(boot, 0, true) } else toast(T('restartNot', { message: err.message }), true)
    })
  }
  // ── 화면 언어: 맥이 이 폰의 쿠키에 적고, 화면과 알림 코드를 그 언어로 다시 받는다 ──
  var LANGS = [['system', T('matchPhone')], ['ko', '한국어'], ['en', 'English']]
  function langName(v) { return LANGS.filter(function (l) { return l[0] === v })[0][1] }
  function setLang(v) {
    saveDrafts()
    return fetch('/api/lang', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lang: v }), credentials: 'same-origin' }).then(function (r) {
      return r.json().then(function (j) { if (!r.ok) throw new Error(j.message || j.error || String(r.status)) })
    }).then(function () {
      // 잠금 화면 알림은 서비스 워커가 쓴다: 새 언어의 코드로 바꾼 뒤 화면을 다시 연다
      var sw = navigator.serviceWorker
      var up = sw ? sw.getRegistration().then(function (g) { return g && g.update() }).catch(function () {}) : Promise.resolve()
      return Promise.race([up, new Promise(function (ok) { setTimeout(ok, 3000) })])
    }).then(function () { location.reload() })
  }
  function langCard() {
    var box = el('div', 'lk-card'), p = el('p', '', window.MaeroApp ? T('usedForThisPhonesScreensInApp') : T('usedForThisPhonesScreens')), g = el('div', 'lk-gap')
    g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', T('language'))
    var bs = LANGS.map(function (l) {
      var b = el('button', '', l[1]); b.type = 'button'
      b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(l[0] === st.lang))
      b.onclick = function () {
        if (l[0] === st.lang) return
        bs.forEach(function (x) { x.disabled = true })
        setLang(l[0]).catch(function (e) { bs.forEach(function (x) { x.disabled = false }); toast(T('couldntChangeTheLanguage', { message: e.message }), true) })
      }
      g.appendChild(b)
      return b
    })
    box.appendChild(p); box.appendChild(g)
    return box
  }
  // ── 계정: 세 AI와 지금 쓰는 계정 → 누르면 그 AI의 계정 목록. 앱 전체의 계정을 바꾸는 하나뿐인 자리로, 맥의 설정 › 계정·AI(AccountsSection.tsx)와 같은 말, 같은 순서다. 추가와 로그인만 맥에서 한다 ──
  var ACCT = ['claude', 'codex', 'gemini']
  function acctsOf(agent) { var x = ACCT.indexOf(agent) >= 0 && st.profiles && st.profiles[agent]; return { active: x ? x.active : '', items: x && x.items || [], one: !!(x && x.one) } }
  // 메시지를 보내도 옮겨 가지 않는 열린 대화 (shared/account.ts accountLeft와 같은 규칙)
  function acctLeft(agent, active) { return st.chats.filter(function (c) { return c.agent === agent && c.profile !== active && !c.nextAccount }) }
  // 계정 줄에 보일 창의 종류 (shared/usage-format.ts accountWindows와 같은 규칙)
  function acctWindows(agent, l) {
    var main = agent === 'codex' ? l.filter(function (w) { return w.id.indexOf('codex:') === 0 }) : []
    return (main.length ? main : l).filter(function (w) { return !w.aside && (agent !== 'claude' || w.id === 'five_hour' || w.id === 'seven_day') })
  }
  // 이미 있는 값에서 고르기만 한다 (shared/usage-format.ts accountUsage와 같은 규칙)
  function acctUsage(agent, name, active) {
    var a = st.usage && st.usage[agent], mine = !!a && name === active && (!a.account || a.account === name)
    var v = mine ? a : a && (a.others || []).filter(function (o) { return o.account === name })[0]
    var checking = !!(mine && a.checking)
    var past = v && v.expired || [], all = acctWindows(agent, (v ? v.windows : []).concat(past))
    var gone = function (w) { return past.indexOf(w) >= 0 }, full = function (w) { return w.usedPercent == null || w.usedPercent >= 100 }
    var live = all.filter(function (w) { return w.usedPercent != null && !gone(w) }), expired = all.filter(gone)
    return { hit: !!(v && v.limitReached) && (live.some(full) || !expired.some(full)), windows: live, expired: expired, at: v && v.fetchedAt || null, checking: checking, note: mine && !checking && a.state !== 'pending' && !(a.state === 'unavailable' && expired.length) && a.note || '' }
  }
  function acctUsageLine(x) {
    var u = el('span', 'u')
    if (x.hit) u.appendChild(el('span', 'hit', T('ui.limitReached')))
    x.windows.forEach(function (w) { u.appendChild(el('span', '', w.label + ' ' + T('ui.percentLeft', { n: Math.round(100 - w.usedPercent) }))) })
    // 초기화된 창은 남은 양을 모른다. 모두 초기화됐으면 이름 없이 한 번만 (AccountDetail.tsx와 같다)
    if (x.expired.length > 1 && !x.windows.length) u.appendChild(el('span', '', T('ui.limitWasReset')))
    else x.expired.forEach(function (w) { u.appendChild(el('span', '', T('ui.windowWasReset', { label: w.label }))) })
    u.appendChild(el('span', '', x.checking ? T('ui.checking') : x.at ? T('ui.checked', { formatAge: msgTime(x.at) }) : T('ui.notCheckedYet')))
    return u
  }
  // 로그인한 사람. 메일은 맥이 가려서 보낸다 (AccountDetail.tsx whoText와 같다)
  function acctWho(agent, name) { return st.acctNames ? st.acctNames[agent] && st.acctNames[agent][name] || { state: 'unknown' } : null }
  function whoText(w) { return !w ? T('ui.accountWhoChecking') : w.login ? w.login : w.state === 'login-required' ? T('ui.signInNeeded') : w.state === 'ok' ? T('ui.accountWhoHidden') : T('ui.accountWhoUnknown') }
  function loadNames() {
    return rpc('account.names').then(function (r) { st.acctNames = r || {} }, function () { st.acctNames = st.acctNames || {} }).then(renderAccounts)
  }
  function acctCard(agent) {
    st.acctBox = el('div', 'acct-card')
    st.acctAgent = agent || null
    fillAccounts()
    loadProfiles().catch(function (err) { toast(T('couldntLoadAccounts', { message: err.message }), true) })
    loadNames()
    return st.acctBox
  }
  function renderAccounts() {
    var box = st.acctBox
    if (!box) return
    if (!box.isConnected) { st.acctBox = null; return }
    var f = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-acct') : null
    fillAccounts()
    if (f !== null) focusAcct(f)
  }
  function focusAcct(f) { [].forEach.call(st.acctBox.querySelectorAll('[data-acct]'), function (b) { if (b.getAttribute('data-acct') === f) b.focus({ preventScroll: true }) }) }
  function fillAccounts() {
    var box = st.acctBox
    box.textContent = ''
    if (!acctsOf('claude').items.length) { box.appendChild(el('p', 'note', T('loadingAccounts'))); return }
    if (st.acctAgent) fillAcctDetail(box, st.acctAgent)
    else fillAcctList(box)
    box.appendChild(el('p', 'note', T('accountAddOnMac')))
  }
  function fillAcctList(box) {
    var g = el('div', 'mgrp acct-list')
    ACCT.forEach(function (a) {
      var x = acctsOf(a), u = acctUsage(a, x.active, x.active), r = el('button', 'mopt acct-row'), b = el('span', 'b'), l = el('span', 'u')
      r.type = 'button'; r.setAttribute('data-acct', 'ai:' + a)
      r.appendChild(mark(a, false))
      b.appendChild(el('span', 'n', agentInfo(a).n))
      l.appendChild(el('span', '', acctName(x.active))); l.appendChild(el('span', '', whoText(acctWho(a, x.active))))
      var left = u.windows.length ? Math.round(100 - Math.max.apply(null, u.windows.map(function (w) { return w.usedPercent }))) : null
      l.appendChild(u.hit ? el('span', 'hit', T('ui.limitReached')) : el('span', '', left !== null ? T('ui.percentLeft', { n: left }) : u.checking ? T('ui.checking') : u.expired.length ? T('ui.limitWasReset') : T('ui.accountNoLimit')))
      b.appendChild(l); r.appendChild(b); r.appendChild(ic('chevron-right', 'go'))
      r.onclick = function () { st.acctAgent = a; fillAccounts(); focusAcct('back') }
      g.appendChild(r)
    })
    box.appendChild(g)
  }
  function fillAcctDetail(box, agent) {
    var x = acctsOf(agent), many = x.items.length > 1 && !x.one, name = agentInfo(agent).n
    var hd = el('div', 'acct-hd'), bk = el('button', 'icon-btn'); bk.type = 'button'; bk.setAttribute('aria-label', T('back')); bk.setAttribute('data-acct', 'back'); bk.appendChild(ic('chevron-left'))
    bk.onclick = function () { st.acctAgent = null; fillAccounts(); focusAcct('ai:' + agent) }
    hd.appendChild(bk); hd.appendChild(mark(agent, false)); hd.appendChild(el('h3', '', name))
    box.appendChild(hd)
    var g = el('div', 'mgrp acct-list'); g.setAttribute('role', 'group'); g.setAttribute('aria-label', T('ui.accountsOf', { name: name }))
    x.items.forEach(function (p) {
      var on = p.id === x.active, r = el(many ? 'button' : 'div', 'mopt acct-row'), b = el('span', 'b'), n = el('span', 'n', acctName(p.id)), u = acctUsage(agent, p.id, x.active), w = acctWho(agent, p.id), wl = el('span', 'u')
      if (on) n.appendChild(el('span', 'use', T('ui.accountInUse')))
      wl.appendChild(el('span', '', whoText(w)))
      if (w && w.plan) wl.appendChild(el('span', '', T('ui.accountPlan', { plan: w.plan })))
      b.appendChild(n); b.appendChild(wl); b.appendChild(acctUsageLine(u))
      if (u.note) b.appendChild(el('span', 'u', u.note))
      r.appendChild(b)
      if (many) {
        r.type = 'button'; r.setAttribute('aria-pressed', String(on)); r.setAttribute('data-acct', p.id)
        r.appendChild(ic('check', 'ck'))
        // 쓰던 계정을 다시 눌러도 보낸다: 옮기지 못했거나 옛 계정에 남은 대화가 다시 옮겨진다
        r.onclick = function () { switchAccount(agent, p.id) }
      }
      g.appendChild(r)
    })
    box.appendChild(g)
    var left = many ? acctLeft(agent, x.active) : []
    if (left.length) {
      var names = left.map(function (c) { return acctName(c.profile) }).filter(function (v, i, l) { return l.indexOf(v) === i }).join(', ')
      box.appendChild(el('p', 'note left', T('ui.accountLeft', { n: left.length, names: names })))
    }
    if (many) box.appendChild(el('p', 'note', T('ui.accountNotice', { name: name })))
    if (many && agent !== 'claude') box.appendChild(el('p', 'note', T('ui.accountHandoff', { name: name })))
    if (x.one) box.appendChild(el('p', 'note', T('ui.accountOnlyOne')))
  }
  // 앱 잠금을 켠 폰은 바꿀 때마다 Face ID로 확인한다
  function switchAccount(agent, name) {
    if (st.acctBusy) return
    st.acctBusy = true
    LK.prove('account:' + agent + ':' + name, true, function (proof) { return rpc('account.switch', proof ? [agent, name, proof] : [agent, name]) }).then(function (r) {
      st.acctBusy = false
      if (!LK.locked()) setProfiles(r)
    }).catch(function (err) { st.acctBusy = false; toast(T('couldntChangeTheAccount', { message: err.message }), true) })
  }
  // ── 새 대화 기본값: 세 AI와 지금 값 → 누르면 그 AI의 모델과 추론 수준. 맥의 설정 › 계정·AI(AiSection.tsx)와 같은 말이다 ──
  function defCard() {
    st.defBox = el('div', 'acct-card')
    st.defAgent = null
    fillDefaults()
    loadDefaults()
    return st.defBox
  }
  function loadDefaults() {
    return Promise.all([rpc('ui.modelDefaults'), rpc('models.list')]).then(function (r) { st.defs = r[0] || {}; st.models = r[1]; renderDefaults() }).catch(function (err) { toast(T('couldntLoadModels') + '. ' + err.message, true) })
  }
  // 다시 그려도 초점은 같은 자리에 둔다
  function renderDefaults(to) {
    var box = st.defBox, a = document.activeElement
    if (!box || !box.isConnected) return
    var f = to || (box.contains(a) ? a.getAttribute('data-def') : null)
    fillDefaults()
    if (f) [].forEach.call(box.querySelectorAll('[data-def]'), function (b) { if (b.getAttribute('data-def') === f) b.focus({ preventScroll: true }) })
  }
  // 목록에서 사라진 값이 있으면 쓰이지 않는다 (shared/models.ts modelDefaultOf와 같은 규칙)
  function defOf(k, cat) {
    var d = st.defs[k] || {}
    function has(l, v) { return !v || (l || []).some(function (o) { return o.value === v }) }
    return has(cat.models.concat(cat.legacy || []), d.model) && has(cat.efforts, d.effort) ? { model: d.model || '', effort: d.effort || '' } : { model: '', effort: '' }
  }
  function defName(cat, v) { return (cat.models.concat(cat.legacy || []).filter(function (o) { return o.value === v })[0] || { label: v }).label }
  function defNone(cat) { return cat.defaultModel ? T('ui.builtinDefaultIs', { v: defName(cat, cat.defaultModel) }) : T('ui.defaultWord2') }
  function fillDefaults() {
    var box = st.defBox
    box.textContent = ''
    if (!st.defs || !st.models) { box.appendChild(el('p', 'note', T('loadingModels'))); return }
    var k = st.defAgent, g
    if (k) {
      var cat = st.models[k], d = defOf(k, cat), hd = el('div', 'acct-hd'), bk = el('button', 'icon-btn')
      bk.type = 'button'; bk.setAttribute('aria-label', T('back')); bk.setAttribute('data-def', 'back'); bk.appendChild(ic('chevron-left'))
      bk.onclick = function () { st.defAgent = null; renderDefaults('ai:' + k) }
      hd.appendChild(bk); hd.appendChild(mark(k, false)); hd.appendChild(el('h3', '', agentInfo(k).n))
      box.appendChild(hd)
      var real = function (o) { return o.value }
      defGroup(box, 'm:', T('model2'), withCur([{ value: '', label: defNone(cat) }].concat(cat.models.filter(real)), d.model, defName(cat, d.model)), d.model, function (v) { saveDefault(k, v, d.effort) })
      if (cat.efforts.length) defGroup(box, 'e:', T('reasoningEffort'), [{ value: '', label: T('ui.defaultEffort') }].concat(cat.efforts.filter(real)), d.effort, function (v) { saveDefault(k, d.model, v) })
    } else {
      g = el('div', 'mgrp acct-list')
      LEADS.forEach(function (a) {
        var cat = st.models[a], d = defOf(a, cat), r = el('button', 'mopt acct-row'), b = el('span', 'b'), l = el('span', 'u')
        r.type = 'button'; r.setAttribute('data-def', 'ai:' + a)
        r.appendChild(mark(a, false))
        b.appendChild(el('span', 'n', agentInfo(a).n))
        l.appendChild(el('span', '', d.model ? defName(cat, d.model) : defNone(cat)))
        if (d.effort) l.appendChild(el('span', '', T('effort', { v: d.effort })))
        b.appendChild(l); r.appendChild(b); r.appendChild(ic('chevron-right', 'go'))
        r.onclick = function () { st.defAgent = a; renderDefaults('back') }
        g.appendChild(r)
      })
      box.appendChild(g)
    }
    box.appendChild(el('p', 'note', T('ui.newChatDefaultsNote')))
  }
  function defGroup(box, key, title, opts, cur, pick) {
    optGroup(box, title, opts, cur, pick)
    ;[].forEach.call(box.lastChild.children, function (r, i) { r.setAttribute('data-def', key + opts[i].value) })
  }
  function saveDefault(agent, model, effort) {
    if (st.defBusy) return
    st.defBusy = true
    rpc('ui.setModelDefault', [agent, model, effort]).then(function (r) { st.defBusy = false; st.defs = r || {}; renderDefaults() }).catch(function (err) { st.defBusy = false; toast(T('couldntChangeTheModel', { message: err.message }), true) })
  }
  // 고른 AI가 아직 바뀌지 않은 까닭 (shared/provider-switch.ts aiWait와 같다)
  function aiWaitText(c) { return !c.nextAgent ? '' : c.status === 'running' ? T('ui.accountAfterTurn') : c.background && c.background.length ? T('ui.accountAfterBackground') : T('ui.aiSoon') }
  // 채팅 머리 밑의 한 줄: 이 대화가 지금 쓰는 계정, 바뀔 예정이면 A → B. 여기서는 바꾸지 않고 누르면 설정의 계정 화면이 열린다
  function acctLine(c) {
    var b = $('#acctbar')
    b.hidden = !c.nextAgent && acctsOf(c.agent).items.length < 2
    b.textContent = ''
    b.onclick = c.nextAgent ? openModelSheet : function () { openSettings('account', c.agent) }
    if (b.hidden) return
    // AI가 바뀌기를 기다리는 동안은 그것을 먼저 보인다. 누르면 고르는 화면이 열린다
    if (c.nextAgent) {
      var at = el('span', 't'), an = T('ui.aiFromTo', { from: agentInfo(c.agent).n, to: agentInfo(c.nextAgent).n })
      at.appendChild(el('span', '', an)); at.appendChild(el('span', 'w', aiWaitText(c)))
      b.appendChild(at); b.appendChild(ic('chevron-right', 'go'))
      b.setAttribute('aria-label', an + ', ' + aiWaitText(c))
      return
    }
    var name = acctName(c.profile) + (c.nextAccount ? ' → ' + acctName(c.nextAccount) : ''), t = el('span', 't')
    var wait = !c.nextAccount ? '' : c.status === 'running' ? T('ui.accountAfterTurn') : c.background && c.background.length ? T('ui.accountAfterBackground') : T('ui.accountAtNextMessage')
    t.appendChild(el('span', '', name))
    if (wait) t.appendChild(el('span', 'w', wait))
    b.appendChild(t); b.appendChild(ic('chevron-right', 'go'))
    b.setAttribute('aria-label', T('ui.accountOpenSettings', { agent: agentInfo(c.agent).n, name: name + (wait ? ', ' + wait : '') }))
  }
  // /status: 이 대화의 AI·모델·계정·승인 등급·자리. 맥의 폴더 경로는 폰에 오지 않으므로 프로젝트 이름을 보인다
  function statusCard() {
    var c = chatInfo()
    if (!c) return null
    var cat = st.models && st.models[c.agent]
    return RideSlash.statusCard([
      [T('ui.statusState'), statusEl(shown(c))],
      [T('ui.statusAi'), agentInfo(c.agent).n],
      [T('ui.statusModel'), cat ? modelLabel(c, cat) + (cat.efforts.length && c.effort ? ', ' + effortLabel(cat, c.effort) : '') : c.model || c.cliModel || T('defaultModel')],
      [T('account'), acctName(c.profile)],
      [T('ui.statusApproval'), MODE.name(c.id) || '…'],
      [T('project'), projName(c.projectId)]
    ])
  }
  function openSettings(what, agent) {
    var CARD = { push: [T('notifications'), function () { return hasPush() && RidePush.card() }], lock: [T('appLock'), LK.card], mode: [T('approvals'), MODE.settingsCard], resource: [T('ui.resTitle'), RideResource.card], chatMode: [T('approvalModeOfChat'), function () { var c = chatInfo(); return c && MODE.chatCard(c.id, !!c.parentId, closeSettings) }], status: [T('ui.statusTitle'), statusCard], usage: [T('usageLeft'), function () { var b = el('div', 'usheet'); b.id = 'usageSheet'; usageCards(b); return b }], voice: [T('voiceInput'), function () { return RideVoice.card() }], lang: [T('language'), langCard], models: [T('ui.newChatDefaults'), function () { return defCard() }], account: [T('ui.accounts'), function () { return acctCard(agent) }] }[what]
    var c = CARD && CARD[1]()
    if (!c) return
    var b = $('#setsheet')
    st.setOpener = document.activeElement
    b.textContent = ''
    b.hidden = false
    var sh = el('div', 'sheet setsh')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', CARD[0])
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd'); hd.appendChild(el('h2', '', CARD[0]))
    var x = el('button', 'icon-btn close'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeSettings
    hd.appendChild(x); sh.appendChild(hd)
    sh.appendChild(c)
    b.appendChild(sh)
    b.onclick = function (e) { if (e.target === b) closeSettings() }
    x.focus()
  }
  // 알림이 꺼져 있을 때만 설정 탭에 빨간 점을 단다 (켜짐은 따로 표시하지 않는다)
  function paintPush() {
    var off = pushState === 'off' || pushState === 'denied' || pushState === 'home', t = $('#tab-settings')
    t.querySelector('.gdot').hidden = !off
    if (off) t.setAttribute('aria-label', T('settingsNotificationsAreOff')); else t.removeAttribute('aria-label')
    renderSettings()
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#setsheet').hidden) closeSettings() })
  if (window.RidePush) {
    document.addEventListener('maero:push-open', function () { openSettings('push') })
    RidePush.onChange(refreshPush)
    refreshPush()
    // 아이폰 설정에서 허용하거나 맥에 키를 넣고 돌아왔을 때 다시 본다
    if (window.MaeroApp) document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshPush() })
  }
  function pushBanner() {
    if (!hasPush() || bannerHidden() || pushState === 'on' || pushState === 'unknown' || pushState === 'unsupported') return null
    var d = el('div', 'pushbanner')
    d.setAttribute('role', 'region')
    d.setAttribute('aria-label', T('notificationTip'))
    d.appendChild(ic('bell'))
    d.appendChild(el('span', 't', T('toGetApprovalRequestsAnd')))
    var go = el('button', 'go', T('turnOnNotifications')); go.type = 'button'; go.onclick = function () { openSettings('push') }
    d.appendChild(go)
    var x = el('button', 'icon-btn'); x.type = 'button'; x.setAttribute('aria-label', T('dismissTip')); x.appendChild(ic('x'))
    x.onclick = function () { try { localStorage.setItem(BANNER_KEY, '1') } catch (_) {} d.remove() }
    d.appendChild(x)
    return d
  }
  if (window.RideArtifacts) RideArtifacts.init({ rpc: rpc, toast: toast, onChange: function () { if (st.sel) renderMsgs() } })

  // ── 한도 ──
  function level(p) { return p == null ? '' : p >= 90 ? 'hit' : p >= 70 ? 'warn' : '' }
  function ring(p, lv) {
    var s = el('span', 'icw ring')
    s.setAttribute('aria-hidden', 'true')
    var C = 56.55, d = p == null ? 0 : Math.max(0, Math.min(100, p)) / 100 * C
    s.innerHTML = '<svg class="ic ring" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" opacity=".25"></circle>' +
      (p == null ? '' : '<circle cx="12" cy="12" r="9" stroke-dasharray="' + d.toFixed(1) + ' ' + C + '" transform="rotate(-90 12 12)"></circle>') + '</svg>'
    return s
  }
  function untilText(ms) {
    if (!ms) return ''
    var m = Math.round((ms - Date.now()) / 60000)
    if (m <= 0) return T('resetsSoon')
    if (m < 60) return T('resetsInMin', { v: m })
    var h = Math.floor(m / 60)
    if (h < 24) return T('resetsInHMin', { v: h, v2: m % 60 })
    return T('resetsInDH', { n: Math.floor(h / 24), v: h % 24 })
  }
  function worst(a) {
    var w = 0, any = false
    a.windows.forEach(function (x) { if (!x.aside && x.usedPercent != null) { any = true; w = Math.max(w, x.usedPercent) } })
    return any ? w : null
  }
  function stateText(a) {
    return a.state === 'login-required' ? T('signInNeeded') : a.state === 'pending' ? T('checking2') : a.state === 'unavailable' ? T('limitsArentAvailableForThis') : T('cantCheckRightNow')
  }
  function loading(text) { var h = el('div', 'hint'); h.appendChild(ic('spinner')); h.appendChild(el('div', '', text)); return h }
  // 저장된 값을 다시 읽는 것이 아니라 맥이 실제로 다시 확인한다. 답이 올 때까지 단추를 막고, 맥도 도는 확인 하나로 합친다
  function recheckUsage() {
    if (st.usageBusy) return
    st.usageBusy = true
    renderUsage()
    rpc('usage.refresh').then(function (x) { st.usageBusy = false; if (LK.locked()) return; st.usage = x; renderUsage(); renderAccounts() }, function (err) { st.usageBusy = false; renderUsage(); toast(err.message || T('couldntLoadUsageLimits'), true) })
  }
  function renderUsage() {
    renderList()
    ;[$('#usagePane'), $('#usageSheet')].forEach(function (b) { if (b) usageCards(b) })
    var u = st.usage
    var sub = $('#usageSub')
    sub.textContent = ''
    if (!u) return
    var hit = Object.keys(AG).filter(function (k) { return u[k] && u[k].limitReached })
    // 목록 머리에 빨갛게 보이는 AI가 있으면(90% 넘게 씀) 여유가 있다고 하지 않는다
    var low = Object.keys(AG).filter(function (k) { return u[k] && u[k].state === 'ok' && u[k].windows.some(function (w) { return level(w.usedPercent) === 'hit' }) })
    sub.appendChild(ic(hit.length || low.length ? 'alert' : 'check-circle'))
    sub.appendChild(el('span', '', hit.length ? T('limitReached2', { v: hit.map(function (k) { return AG[k].n }).join(', ') }) : low.length ? T('almostOut', { v: low.map(function (k) { return AG[k].n }).join(', ') }) : T('plentyLeftEverywhere')))
  }
  /** AI마다 남은 한도. 한도 화면과, 대화에서 /usage로 여는 시트가 같이 쓴다 */
  function usageCards(box) {
    var u = st.usage
    box.textContent = ''
    if (!u) {
      box.appendChild(st.usageErr ? emptyBox('error', T('couldntLoadUsageLimits'), T('itWillReloadAutomaticallyOnce')) : loading(T('loadingUsageLimits')))
      return
    }
    Object.keys(AG).forEach(function (k) {
      var a = u[k]
      if (!a) return
      var card = el('section', 'ucard')
      var hd = el('div', 'hd')
      hd.appendChild(mark(k))
      hd.appendChild(el('span', 'n', AG[k].n + (a.plan ? ' ' + a.plan : '')))
      if (a.account) hd.appendChild(el('span', 'acct', acctName(a.account)))
      var tag = el('span', 'tag' + (a.limitReached ? ' hit' : a.state === 'ok' ? ' ok' : ''))
      // 배지와 본문은 같은 상태를 말한다: 조회 중이면 둘 다 "조회 중", 실패면 둘 다 "확인할 수 없음"
      var pend = !a.limitReached && a.state === 'pending'
      tag.appendChild(ic(a.limitReached ? 'alert' : a.state === 'ok' ? 'check-circle' : pend ? 'spinner' : 'info'))
      tag.appendChild(el('span', '', a.limitReached ? T('limitReached') : a.state === 'ok' ? T('available') : a.state === 'login-required' ? T('signInNeeded2') : pend ? T('checking3') : a.state === 'unavailable' ? T('unknown') : T('unavailable2')))
      hd.appendChild(tag)
      card.appendChild(hd)
      if (a.state === 'ok' && a.windows.length) {
        a.windows.forEach(function (w) {
          var row = el('div', 'win')
          var p = w.usedPercent == null ? null : Math.round(w.usedPercent)
          var l = el('div', 'l')
          l.appendChild(el('span', '', w.label))
          l.appendChild(el('b', '', p == null ? T('unknown') : T('left', { v: 100 - p })))
          row.appendChild(l)
          if (p != null) {
            var pr = el('progress', level(p))
            pr.max = 100; pr.value = p
            pr.setAttribute('aria-label', a.windows.length > 1 ? T('usage', { n: AG[k].n, label: w.label }) : T('usage2', { n: AG[k].n }))
            pr.setAttribute('aria-valuetext', T('percentUsed', { v: p }))
            row.appendChild(pr)
          }
          var r = untilText(w.resetsAt)
          row.appendChild(el('div', 'r', (p == null ? '' : T('used2', { v: p })) + (p != null && r ? ' · ' : '') + r))
          card.appendChild(row)
        })
      } else {
        var n = el('div', 'note')
        n.appendChild(ic('info'))
        n.appendChild(el('span', '', pend ? T('checkingUsageLimits') : a.note || stateText(a)))
        card.appendChild(n)
        if (a.state === 'error') {
          var rb = el('button', 'btn retry', T('tryAgain')); rb.type = 'button'
          rb.disabled = !!st.usageBusy
          rb.onclick = recheckUsage
          card.appendChild(rb)
        }
      }
      // 계정마다 값이 달라, 값이 있을 때도 확인 중·실패 이유와 확인한 시각을 보인다
      if (a.account && a.state === 'ok' && a.windows.length) card.appendChild(el('div', 'r acctat', [a.checking ? T('checking3') : a.note, a.fetchedAt ? T('checkedAt', { t: msgTime(a.fetchedAt) }) : ''].filter(Boolean).join(' · ')))
      if (a.others && a.others.length) {
        var ob = el('div', 'uothers')
        ob.appendChild(el('div', 'r', T('otherAccounts')))
        a.others.forEach(function (o) {
          var w = o.windows.filter(function (v) { return v.usedPercent != null }).map(function (v) { return v.label + ' ' + T('left', { v: 100 - Math.round(v.usedPercent) }) })
          if (o.limitReached) w.unshift(T('limitReached'))
          ob.appendChild(el('div', 'r', [acctName(o.account)].concat(w, T('checkedAt', { t: msgTime(o.fetchedAt) })).join(' · ')))
        })
        card.appendChild(ob)
      }
      box.appendChild(card)
    })
  }
  function emptyBox(g, title, body, action) {
    var d = el('div', 'empty')
    d.appendChild(gx(g))
    d.appendChild(el('h2', '', title))
    d.appendChild(el('p', '', body))
    if (action) d.appendChild(action)
    return d
  }

  // ── 채팅 목록 위의 한도 한 줄 (누르면 자세히) ──
  function usageLine() {
    var u = st.usage
    if (!u) return null
    var b = el('button', 'uline'), said = []
    b.type = 'button'
    b.appendChild(el('span', 'k', T('usageLeft')))
    Object.keys(AG).forEach(function (k) {
      var a = u[k]
      if (!a) return
      var p = a.state === 'ok' ? worst(a) : null
      var txt = a.limitReached ? '0%' : p != null ? (100 - Math.round(p)) + '%' : a.state === 'login-required' ? T('signInNeeded2') : a.state === 'pending' ? T('checking3') : T('unavailable2')
      var x = el('span', 'u' + (a.limitReached ? ' hit' : level(p) ? ' ' + level(p) : ''))
      x.appendChild(el('span', '', AG[k].n + ' ')); x.appendChild(el('b', '', txt))
      b.appendChild(x)
      said.push(AG[k].n + ' ' + (a.limitReached ? T('limitReached') : txt))
    })
    b.appendChild(ic('chevron-right', 'go'))
    b.setAttribute('aria-label', T('usageLeftViewDetails', { said: said.join(', ') }))
    b.onclick = openUsage
    return b
  }

  function statusEl(status) {
    var s = STATUS[status] || { t: status, i: 'info' }
    var e = el('span', 'st ' + status)
    e.appendChild(ic(s.i))
    e.appendChild(el('span', '', s.t))
    return e
  }

  // ── 답과 따로 도는 일 (규칙은 shared/background.ts와 같다). 맥이 대화 정보의 background에 종류·제목·시작 시각만 실어 보낸다 ──
  function bgWork(c) {
    var out = [], kids = st.chats.filter(function (k) { return k.parentId === c.id })
    kids.forEach(function (k) { if (k.status === 'running') out.push({ kind: 'worker', title: k.title, startedAt: k.runningSince }) })
    ;(c.background || []).forEach(function (b) { out.push(b) })
    kids.forEach(function (k) { (k.background || []).forEach(function (b) { out.push({ kind: b.kind, title: k.title + ': ' + (b.title || T('backgroundCommand')), startedAt: b.startedAt }) }) })
    return out
  }
  // AI를 바꾸고 아직 말을 보내지 않았으면(fresh) 대기다: 앞 AI의 실패를 새 AI의 것처럼 보이지 않는다
  function shown(c) { return c.status === 'running' ? 'running' : bgWork(c).length ? 'background' : c.fresh ? 'idle' : c.status }
  function busy(c) { var s = shown(c); return s === 'running' || s === 'background' }
  function took(at) {
    var s = Math.max(0, Math.floor((Date.now() - at) / 1000)), m = Math.floor(s / 60)
    return s < 60 ? T('elapsedS', { v: s }) : m < 60 ? T('elapsedMinS', { v: m, v2: s % 60 }) : T('elapsedHMin', { n: Math.floor(m / 60), v: m % 60 })
  }
  function bgSum(l) {
    function n(k) { return l.filter(function (b) { return b.kind === k }).length }
    var w = n('worker'), s = n('subagent'), c = n('command'), at = Math.min.apply(null, l.map(function (b) { return b.startedAt || Infinity }))
    return [w ? T('workersRunning', { n: w }) : '', s ? T('subagentsRunning', { n: s }) : '', c ? T('commandsRunning', { n: c }) : '', isFinite(at) ? took(at) : ''].filter(Boolean).join(' · ')
  }
  // 뒤에서 도는 명령 때문에 고른 계정으로 아직 못 옮긴 대화: 안내 한 줄과 "명령을 멈추고 지금 바꾸기" (맥 AccountMoveBar.tsx와 같다)
  var moveSig = ''
  function renderMove() {
    var box = $('#movebar'), c = !LK.locked() && chatInfo()
    var on = !!c && c.agent === 'claude' && !!c.nextAccount && !c.nextAgent && c.status !== 'running' && !!(c.background && c.background.length)
    var sig = on ? JSON.stringify([c.id, c.nextAccount, !!c.accountHold]) : ''
    if (sig === moveSig) return
    moveSig = sig
    box.textContent = ''
    box.hidden = !on
    if (!on) return
    box.appendChild(el('span', 't', T('ui.moveWaiting', { name: acctName(c.nextAccount) }) + (c.accountHold ? ' ' + T('ui.moveHolding') : '')))
    var b = el('button', 'btn', T('ui.moveStopNow')); b.type = 'button'
    b.onclick = function () { askMoveNow(c.id) }
    box.appendChild(b)
  }
  // 앱 잠금을 켠 폰은 Face ID로 확인한다. 보여 준 것만 보내므로 그사이 다른 명령이 돌기 시작했으면 맥이 거절한다
  function askMoveNow(id) {
    var c = st.chats.find(function (x) { return x.id === id }), l = (c && c.background) || []
    if (!l.length || !c.nextAccount) return
    confirmSheet({ title: T('ui.moveStopTitle', { name: acctName(c.nextAccount) }), list: l.map(function (b) { return b.title || T('backgroundCommand') }), body: [T('ui.moveStopNote')], ok: T('ui.moveStopNow'), danger: true, onOk: function () {
      var ids = l.map(function (b) { return b.id })
      LK.prove('move:' + id, true, function (proof) { return rpc('chat.moveNow', [id, ids].concat(proof ? [proof] : [])) }).catch(function (err) { toast(T('couldntChangeTheAccount', { message: err.message }), true) })
    } })
  }
  var bgOpen = '', bgSig = ''
  function renderBg() {
    renderMove()
    var box = $('#bgbar'), c = !LK.locked() && chatInfo(), l = c ? bgWork(c) : [], open = !!c && bgOpen === c.id
    var sig = l.length ? JSON.stringify([c.id, open, l]) : ''
    if (sig !== bgSig) {
      bgSig = sig
      box.textContent = ''
      box.hidden = !l.length
      if (!l.length) return
      var b = el('button', 'bghead'); b.type = 'button'
      b.setAttribute('aria-expanded', open ? 'true' : 'false')
      b.appendChild(ic('background')); b.appendChild(el('span', 'bgsum')); b.appendChild(ic('chevron-right', 'bgchev'))
      b.onclick = function () { bgOpen = open ? '' : c.id; renderBg(); $('#bgbar .bghead').focus() }
      box.appendChild(b)
      if (open) {
        var ul = el('ul')
        l.forEach(function (x) { var li = el('li'); li.appendChild(el('span', 'bgname', x.title || T('backgroundCommand'))); li.appendChild(el('span', 'bgtime')); ul.appendChild(li) })
        box.appendChild(ul)
      }
    }
    if (!l.length) return
    box.querySelector('.bgsum').textContent = bgSum(l)
    box.querySelectorAll('.bgtime').forEach(function (t, i) { t.textContent = l[i].startedAt ? took(l[i].startedAt) : '' })
  }
  setInterval(function () { if (bgSig && !document.hidden) renderBg() }, 1000)

  // 이벤트로 다시 그리기: 목록을 만지는 중이면 손을 뗀 뒤에 그린다 (누르던 줄이 바뀌어 다른 채팅이 열리지 않게)
  var touching = false, listDue = false, touchEnd = 0
  function renderList() {
    if (touching) { listDue = true; return }
    renderChats()
  }
  ;(function () {
    var box = $('#chatsPane')
    function done(e) {
      if (e.touches.length) return
      clearTimeout(touchEnd)
      touchEnd = setTimeout(function () { touching = false; if (listDue) renderChats() }, 350)
    }
    box.addEventListener('touchstart', function () { clearTimeout(touchEnd); touching = true }, { passive: true })
    box.addEventListener('touchend', done, { passive: true })
    box.addEventListener('touchcancel', done, { passive: true })
  })()
  // 승인 카드에 적힌 이름: 카드가 뜬 뒤 이름을 바꿨으면 지금 이름으로 (shared/chat-title.ts currentTitle과 같은 규칙). 잠겨 있으면 맥이 가린 그대로
  function whoNow(p, shown) {
    var t = String(shown || ''), old = String(p.chatTitle || ''), c = !LK.locked() && st.chats.find(function (x) { return x.id === p.chatId })
    if (!c || !c.named || !old || c.title === old) return t
    return t === old ? c.title : t.slice(-old.length - 3) === ' · ' + old ? t.slice(0, -old.length) + c.title : t
  }
  window.RideWho = whoNow
  function sec(title, n) { var h = el('h2', 'hsec', title); if (n) h.appendChild(el('span', 'n', String(n))); return h }
  // 줄의 작은 글: 기본 계정이 아니면 계정, 모두 볼 때는 프로젝트 이름
  // 맥 이름이 길어도 맡긴 일이라는 말은 잘리지 않게 이름만 줄인다
  function fromMac(c, max) { max = max || 10; return T('macWorkFrom', { name: c.from.length > max ? c.from.slice(0, max - 1).trim() + '…' : c.from }) }
  function whereBits(m, c, child) {
    if (c.profile && c.profile !== 'default') { m.appendChild(el('span', 'dotsep')); m.appendChild(el('span', 'cut', acctName(c.profile))) }
    if (!st.proj && !child && projById(c.projectId)) { m.appendChild(el('span', 'dotsep')); m.appendChild(el('span', 'cut', projName(c.projectId))) }
  }
  // 지휘자·작업자 한 줄
  function teamRow(c, child) {
    var b = el('button', 'row' + (child ? ' child' : ''))
    b.type = 'button'
    b.appendChild(mark(c.agent, c.status === 'running'))
    var tx = el('span', 'tx')
    tx.appendChild(el('span', 't', c.title || T('untitled')))
    var m = el('span', 'm')
    if (c.favorite) m.appendChild(favMark())
    m.appendChild(statusEl(shown(c)))
    m.appendChild(el('span', 'dotsep'))
    m.appendChild(el('span', '', T('roleOfAgent', { role: ROLE[c.role] || T('chatWord'), agent: agentInfo(c.agent).n })))
    whereBits(m, c, child)
    if (unread(c.id)) m.appendChild(unreadTag())
    tx.appendChild(m)
    b.appendChild(tx)
    b.appendChild(ic('chevron-right', 'go'))
    b.onclick = function () { if (swipeOpen) { closeSwipe(); return } openChat(c.id) }
    return swipeWrap('c:' + c.id, b, function () { askRename(c) }, c.title || T('untitled'), teamFav(c), canDeleteOrch(c) ? function () { askDeleteOrch(c.thread, c.title) } : null)
  }
  // 접고 펴는 줄 (쉬는 작업자, 지난 지휘자 작업). 펼친 상태는 st.expanded에 기억한다
  function foldRow(key, text) {
    var open = !!st.expanded[key], b = el('button', 'fold')
    b.type = 'button'
    b.setAttribute('aria-expanded', open ? 'true' : 'false')
    b.appendChild(ic('chevron-right')); b.appendChild(el('span', '', text))
    b.onclick = function () { if (open) delete st.expanded[key]; else st.expanded[key] = 1; renderChats() }
    return b
  }
  // 지휘자와 그 작업자를 한 묶음으로. 지휘자가 닫힌 작업자는 혼자 한 묶음이다
  function teams() {
    var list = st.chats.filter(function (c) { return c.role !== 'chat' || c.parentId }), seen = {}, out = []
    list.filter(function (c) { return !c.parentId }).forEach(function (r) {
      var kids = list.filter(function (k) { return k.parentId === r.id })
      kids.forEach(function (k) { seen[k.id] = 1 })
      out.push({ root: r, kids: kids })
    })
    list.forEach(function (k) { if (k.parentId && !seen[k.id]) out.push({ root: k, kids: [] }) })
    // 묶음은 지휘자의 프로젝트를 따른다
    return out.filter(function (t) { return projIn(t.root) })
  }
  function teamGroup(t, live) { var g = el('div', 'group'); g.appendChild(teamRows(t, live)); return g }
  function teamRows(t, live) {
    var g = document.createDocumentFragment()
    g.appendChild(teamRow(t.root, false))
    // 실행 중 묶음에서는 쉬는 작업자를 접는다. 안 읽은 것은 접지 않는다
    var rest = live ? t.kids.filter(function (k) { return !busy(k) && !unread(k.id) }) : []
    t.kids.forEach(function (k) { if (rest.indexOf(k) < 0) g.appendChild(teamRow(k, true)) })
    if (rest.length) {
      var key = 'idle:' + t.root.id
      g.appendChild(foldRow(key, T('idle', { n: rest.length })))
      if (st.expanded[key]) rest.forEach(function (k) { g.appendChild(teamRow(k, true)) })
    }
    return g
  }
  function waitRow(p) {
    var risky = isRisky(p)
    var b = el('button', 'row wait' + (risky ? ' danger' : ''))
    b.type = 'button'
    var mk = el('span', 'mark'); mk.appendChild(ic(risky ? 'shield-alert' : 'lock')); b.appendChild(mk)
    var tx = el('span', 'tx')
    tx.appendChild(el('span', 't', permHeading(p, risky)))
    var m = el('span', 'm'); m.appendChild(el('span', '', whoNow(p, p.chatTitle))); tx.appendChild(m)
    b.appendChild(tx)
    b.appendChild(ic('chevron-right', 'go'))
    b.onclick = function () { st.hl = p.id; st.permSig = ''; showTab('perms'); loadHistory() }
    return b
  }

  // ── 지난 지휘자 작업 (맥의 이력 기록 중 지금 열려 있지 않은 것). 접어 두고 누르면 편다 ──
  var PAST_STEP = 10
  var past = { list: [], loaded: false, err: false, shown: PAST_STEP, busy: '', timer: 0 }
  // 이 폰에서 닫은 대화 id / 이 폰에서 다시 연 대화 id
  var selfClosed = {}, reopened = {}
  function loadPast() {
    return rpc('history.list').then(function (l) { past.list = Array.isArray(l) ? l : []; past.loaded = true; past.err = false; renderList() }, function (e) { if (e.code !== 'net') { past.err = true; renderList() } throw e })
  }
  function pastSoon() { clearTimeout(past.timer); past.timer = setTimeout(function () { loadPast().catch(function () {}) }, 150) }
  function openPast(p) {
    if (past.busy) return
    if (!p.restorable) { toast(T('cantReopen', { v: p.problem || '' }), true); return }
    past.busy = p.id
    renderList()
    rpc('history.open', [p.id]).then(function (r) {
      past.list = past.list.filter(function (x) { return x.id !== p.id })
      if (!r.alreadyOpen) reopened[r.chatId] = 1
      var have = st.chats.some(function (c) { return c.id === r.chatId })
      return (have ? Promise.resolve() : rpc('chat.list').then(function (l) { st.chats = l })).then(function () {
        past.busy = ''
        renderList()
        openChat(r.chatId)
        if (r.warnings && r.warnings.length) toast(r.warnings.join(' '), true)
      })
    }).catch(function (err) {
      past.busy = ''
      renderList()
      toast(T('couldntReopen', { message: err.message }), true)
      pastSoon()
    })
  }
  function pastRow(p) {
    var busy = past.busy === p.id
    var b = el('button', 'row log' + (p.restorable ? '' : ' off'))
    b.type = 'button'
    b.disabled = busy
    if (busy) b.setAttribute('aria-busy', 'true')
    b.appendChild(mark(p.agent, false))
    var tx = el('span', 'tx'), top = el('span', 'top')
    top.appendChild(el('span', 't', p.title || T('untitled')))
    top.appendChild(el('span', 'tm', shortWhen(p.updatedAt)))
    tx.appendChild(top)
    var msg = p.lastMessage ? (p.lastMessageRole === 'user' ? T('me') : '') + p.lastMessage.replace(/\*\*|__|\x60/g, '') : T('noMessages')
    tx.appendChild(el('span', 'lt', p.restorable ? msg : T('cantReopen', { v: p.problem || '' })))
    var m = el('span', 'm')
    if (p.favorite) m.appendChild(favMark())
    m.appendChild(el('span', '', agentInfo(p.agent).n))
    whereBits(m, p)
    m.appendChild(el('span', 'dotsep'))
    m.appendChild(el('span', '', p.workerCount ? T('workerCountText', { workerCount: p.workerCount }) : T('noWorkers')))
    if (busy) { m.appendChild(el('span', 'dotsep')); m.appendChild(el('span', '', T('opening'))) }
    tx.appendChild(m)
    b.appendChild(tx)
    b.appendChild(ic(busy ? 'spinner' : p.restorable ? 'chevron-right' : 'info', 'go'))
    b.onclick = function () { if (swipeOpen) { closeSwipe(); return } openPast(p) }
    return swipeWrap('p:' + p.id, b, function () {
      renameSheet({ name: p.title || '', move: pastMove(p), save: function (t) { return rpc('history.rename', [p.id, t]).then(function (r) { p.title = r.title; past.list.forEach(function (x) { if (x.id === p.id) x.title = r.title }); renderList() }) } })
    }, p.title || T('untitled'), { m: 'history.favorite', id: p.id, on: !!p.favorite }, function () { askDeleteOrch(p.id, p.title) })
  }
  function pastSection() {
    var s = el('section', 'past'), list = past.list.filter(function (p) { return projIn(p) && !p.favorite })
    if (past.err && !past.list.length) {
      s.appendChild(el('p', 'past-none', T('couldntLoadPastOrchestrations')))
      var rb = el('button', 'text-btn acc past-more', T('reload')); rb.type = 'button'
      rb.onclick = function () { loadPast().catch(function () {}) }
      s.appendChild(rb)
      return s
    }
    if (!list.length) return null
    s.appendChild(foldRow('past', T('past', { n: list.length })))
    if (!st.expanded.past) return s
    var g = el('div', 'group')
    list.slice(0, past.shown).forEach(function (p) { g.appendChild(pastRow(p)) })
    s.appendChild(g)
    var left = list.length - past.shown
    if (left > 0) {
      var mb = el('button', 'text-btn acc past-more', T('showMoreLeft', { left: left })); mb.type = 'button'
      mb.onclick = function () { past.shown += PAST_STEP; renderChats() }
      s.appendChild(mb)
    }
    return s
  }

  // ── 채팅 탭: 지난 일반 채팅 목록 (맥의 데이터 폴더 chats 기록) ──
  function p2(n) { return (n < 10 ? '0' : '') + n }
  function fmtFull(ms) { var d = new Date(ms); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + ' ' + p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()) }
  function fmtTime(ms) { var d = new Date(ms); return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds()) }
  // 목록 행 오른쪽 시각: 오늘이면 HH:MM, 올해면 MM-DD, 그 전이면 YYYY-MM-DD (전체 시각은 채팅 상세에)
  function shortWhen(ms) { var d = new Date(ms); return sameDay(ms, Date.now()) ? p2(d.getHours()) + ':' + p2(d.getMinutes()) : (d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '-') + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) }
  // 지금 열린 채팅에 해당하는 기록 요약 (채팅 탭에서 연 것만)
  function selLog() { var id = st.sel; return st.logs.find(function (g) { return g.openChatId === id }) }
  function logTimes(cls, g) {
    var w = el('div', cls)
    var s1 = el('span'); s1.appendChild(document.createTextNode(T('started'))); s1.appendChild(el('b', '', fmtAt(g.createdAt))); w.appendChild(s1)
    if (g.count) { var s2 = el('span'); s2.appendChild(document.createTextNode(T('last'))); s2.appendChild(el('b', '', fmtAt(g.updatedAt))); w.appendChild(s2) }
    return w
  }
  function sameDay(a, b) { var x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate() }
  // 메시지 시각: 오늘이면 시분초만, 다른 날이면 날짜까지
  function msgTime(ms) { var d = new Date(ms); return (sameDay(ms, Date.now()) ? '' : (d.getMonth() + 1) + '/' + d.getDate() + ' ') + p2(d.getHours()) + ':' + p2(d.getMinutes()) }
  function loadChats() {
    if (LK.locked()) return Promise.resolve()
    return rpc('chats.list').then(function (l) {
      if (LK.locked()) return
      st.logs = Array.isArray(l) ? l : []; st.logsLoaded = true; st.logsErr = false
      moveDrafts()
      renderList()
    }, function (e) { if (!LK.locked() && e.code !== 'net') { st.logsErr = true; renderList() } throw e })
  }
  var chatsTimer = 0
  function chatsSoon() { clearTimeout(chatsTimer); chatsTimer = setTimeout(function () { loadChats().catch(function () {}) }, 400) }
  function mergeLogStatus(info) { st.logs.forEach(function (g) { if (g.openChatId === info.id) g.status = info.status }) }
  function openLog(g, btn) {
    if (g.openChatId && st.chats.some(function (c) { return c.id === g.openChatId })) { openChat(g.openChatId); return }
    btn.disabled = true
    btn.setAttribute('aria-busy', 'true')
    rpc('chats.open', [g.id]).then(function (r) {
      btn.disabled = false
      btn.removeAttribute('aria-busy')
      var info = r.info
      if (!st.chats.some(function (c) { return c.id === info.id })) st.chats.push(info)
      g.openChatId = info.id
      g.status = info.status
      openChat(info.id)
    }, function (err) {
      btn.disabled = false
      btn.removeAttribute('aria-busy')
      toast(T('couldntOpenTheChat', { message: err.message }), true)
    })
  }
  function logName(c) { return c.count || c.named ? c.title : T('newChat2') }
  function renderChats() {
    var box = $('#chatsPane')
    listDue = false
    var keep = box.scrollTop
    // 밀어 둔 줄은 다시 그린 뒤에도 밀린 채로 둔다 (swipeRow)
    swipeKey = swipeOpen ? swipeOpen.dataset.k : ''; swipeOpen = null
    box.textContent = ''
    var sub = $('#chatsSub')
    sub.textContent = ''
    var logs = st.logs.filter(projIn)
    if (picking && !logs.length) { picking = false; picked = {}; $('#v-chats').classList.remove('picking') }
    syncPick()
    if (LK.locked()) return
    if (picking) {
      sub.appendChild(el('span', '', T('inTotalChooseChatsTo', { n: logs.length })))
      box.appendChild(logGroup(logs.filter(isFav).concat(logs.filter(notFav))))
      box.scrollTop = keep
      return
    }
    var pb = pushBanner()
    box.appendChild(pb || LK.offer())
    var ul = usageLine()
    if (ul) box.appendChild(ul)
    var pl = projLine()
    if (pl) box.appendChild(pl)
    var all = teams(), ts = all.filter(function (t) { return !t.root.favorite })
    var favs = favRows(all.filter(function (t) { return t.root.favorite }), past.list.filter(function (p) { return p.favorite && projIn(p) }), logs.filter(isFav))
    // 답은 끝났어도 띄워 둔 일이 돌면 실행 중 묶음에 둔다
    function live(t) { return busy(t.root) || t.kids.some(busy) }
    var onTeams = ts.filter(live), offTeams = ts.filter(function (t) { return !live(t) })
    var rest = logs.filter(notFav), onLogs = rest.filter(logBusy), offLogs = rest.filter(function (c) { return !logBusy(c) })
    var nRun = st.chats.filter(function (c) { return projIn(c) && c.status === 'running' }).length
    // 앱을 켜자마자 보이는 화면이다: 아직 목록을 받지 못했으면 "없어요"라고 하지 않는다
    if (!st.logsLoaded && !st.logsErr && !st.listOk && !st.listErr) { waitGroup(box); box.appendChild(loading(T('loadingChats'))); return }
    var nBg = st.chats.filter(function (c) { return projIn(c) && c.status !== 'running' && c.background }).length
    if (nRun) sub.appendChild(el('span', '', T('running2', { nRun: nRun })))
    if (nRun && nBg) sub.appendChild(el('span', 'dotsep'))
    if (nBg) sub.appendChild(el('span', '', T('backgroundN', { n: nBg })))
    waitGroup(box)
    if (favs.length) {
      box.appendChild(sec(T('favorites')))
      var fg = el('div', 'group')
      favs.forEach(function (f) { fg.appendChild(f.draw()) })
      box.appendChild(fg)
    }
    if (onTeams.length || onLogs.length) {
      // 즐겨찾기로 올라간 것은 여기서 세지 않는다
      var here = onLogs.length
      onTeams.forEach(function (t) { [t.root].concat(t.kids).forEach(function (c) { if (c.status === 'running' || c.background) here++ }) })
      box.appendChild(sec(T('running'), here))
      onTeams.forEach(function (t) { box.appendChild(teamGroup(t, true)) })
      if (onLogs.length) box.appendChild(logGroup(onLogs))
    }
    var ps = pastSection()
    if (offTeams.length || ps || st.listErr) {
      box.appendChild(sec(T('orchestratorsAndWorkers')))
      if (st.listErr && !all.length) box.appendChild(retry(T('couldntLoadOrchestratorsAndWorkers'), function () { st.listErr = false; refreshAll() }))
      offTeams.forEach(function (t) { box.appendChild(teamGroup(t, false)) })
      if (ps) box.appendChild(ps)
    }
    var nb = el('button', 'btn primary', T('newWord')); nb.type = 'button'; nb.onclick = openNew
    if (st.logsErr && !logs.length) { box.appendChild(sec(T('chats'))); box.appendChild(retry(T('couldntLoadChats'), function () { loadChats().catch(function () {}) })) }
    else if (!st.logsLoaded) box.appendChild(loading(T('loadingChats')))
    else if (!logs.length && st.proj) { if (!box.querySelector('.hsec')) box.appendChild(emptyBox('empty', T('noChatsInThisProject'), T('newChatsWillAppearHere'), nb)) }
    else if (!logs.length) box.appendChild(emptyBox('empty', T('noChatsYet'), T('yourChatsWithClaudeCodex'), nb))
    else {
      if (offLogs.length) {
        if (box.querySelector('.hsec')) box.appendChild(sec(T('chats')))
        box.appendChild(logGroup(offLogs))
      }
    }
    box.scrollTop = keep
  }
  function waitGroup(box) {
    if (!st.perms.length) return
    box.appendChild(sec(T('needsApproval'), st.perms.length))
    var g = el('div', 'group')
    st.perms.forEach(function (p) { g.appendChild(waitRow(p)) })
    box.appendChild(g)
  }
  function retry(text, fn) {
    var s = el('div', 'past'), b = el('button', 'text-btn acc past-more', T('reload'))
    b.type = 'button'
    b.onclick = fn
    s.appendChild(el('p', 'past-none', text)); s.appendChild(b)
    return s
  }
  // ── 즐겨찾기: 채팅과 지휘자 작업(열린 것·지난 것)을 한 묶음으로 맨 위에. 맥이 chats:changed·history:changed·chat:info로 모든 화면에 알린다 ──
  function isFav(c) { return !!c.favorite }
  function notFav(c) { return !c.favorite }
  function favMark() { var s = el('span', 'favmk'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', T('favorites')); s.appendChild(ic('star')); return s }
  // 파일로 남지 않는 빈 채팅은 즐겨찾기할 수 없다 (chat-log.ts isKept)
  function logFav(c) { return c.count || c.named ? { m: 'chats.favorite', id: c.id, on: !!c.favorite } : null }
  // 작업자와 첫 응답 전인 지휘자에는 favorite 칸이 없다
  function teamFav(c) { return c.role === 'orchestrator' && c.thread && typeof c.favorite === 'boolean' ? { m: 'history.favorite', id: c.thread, on: c.favorite } : null }
  function setFav(f) {
    var on = !f.on
    return rpc(f.m, [f.id, on]).then(function () {
      if (f.m === 'chats.favorite') st.logs.forEach(function (g) { if (g.id === f.id) g.favorite = on })
      else {
        past.list.forEach(function (p) { if (p.id === f.id) p.favorite = on })
        st.chats.forEach(function (c) { if (c.role === 'orchestrator' && c.thread === f.id) c.favorite = on })
      }
      renderList()
      toast(on ? T('addedToFavorites') : T('removedFromFavorites'))
    }, function (err) { toast(T('couldntChangeFavorite', { message: err.message }), true) })
  }
  function favBtn(f, name, far) {
    var b = el('button', 'favb' + (far ? ' far' : '')); b.type = 'button'; b.tabIndex = -1
    b.setAttribute('aria-label', f.on ? T('removeFromFavoritesName', { name: name }) : T('addToFavoritesName', { name: name }))
    b.appendChild(ic('star')); b.appendChild(el('span', '', f.on ? T('favoriteOff') : T('favorites')))
    b.onclick = function () { closeSwipe(); setFav(f) }
    return b
  }
  // 최근 활동 순. 실행 중인 지휘자는 지금 활동하는 것으로 본다
  function favRows(ts, olds, logs) {
    var now = Date.now(), out = []
    function put(at, node) { out.push({ at: at || 0, draw: node }) }
    ts.forEach(function (t) {
      var on = busy(t.root) || t.kids.some(busy)
      put(on ? now : t.root.activeAt, function () { return teamRows(t, true) })
    })
    olds.forEach(function (p) { put(p.updatedAt, function () { return pastRow(p) }) })
    logs.forEach(function (c) { put(c.updatedAt, function () { return logRows([c]) }) })
    return out.sort(function (a, b) { return b.at - a.at })
  }
  function logGroup(logs) { var g = el('div', 'group'); g.appendChild(logRows(logs)); return g }
  function logRows(logs) {
    var g = document.createDocumentFragment()
    logs.forEach(function (c) {
      var name = logName(c)
      var sw = el('div', 'sw')
      var b = el('button', 'row log')
      b.type = 'button'
      var live = !!c.openChatId
      b.appendChild(mark(c.agent, c.status === 'running'))
      var tx = el('span', 'tx')
      var top = el('span', 'top')
      top.appendChild(el('span', 't', name))
      top.appendChild(el('span', 'tm', shortWhen(c.count ? c.updatedAt : c.createdAt)))
      tx.appendChild(top)
      if (c.lastText) tx.appendChild(el('span', 'lt', (c.lastRole === 'user' ? T('me') : '') + c.lastText.replace(/\*\*|__|\x60/g, '').replace(/\s+/g, ' ')))
      var m = el('span', 'm')
      if (c.favorite) m.appendChild(favMark())
      if (c.from) { m.appendChild(el('span', '', fromMac(c))); m.appendChild(el('span', 'dotsep')) }
      m.appendChild(el('span', '', agentInfo(c.agent).n))
      whereBits(m, c)
      m.appendChild(el('span', 'dotsep'))
      m.appendChild(el('span', '', T('countText2', { count: c.count })))
      if (c.imported) { m.appendChild(el('span', 'dotsep')); m.appendChild(el('span', '', T('imported'))) }
      if (live) {
        m.appendChild(el('span', 'dotsep'))
        var at = logShown(c)
        if (at === 'running' || at === 'background') m.appendChild(statusEl(at))
        else { var lv = el('span', 'live'); lv.appendChild(el('span', '', T('open2'))); m.appendChild(lv) }
      } else if (!c.resumable && c.count) {
        m.appendChild(el('span', 'dotsep'))
        m.appendChild(el('span', '', T('continueInNewChat')))
      }
      if (unread(c.openChatId)) m.appendChild(unreadTag())
      tx.appendChild(m)
      b.appendChild(tx)
      b.appendChild(ic('chevron-right', 'go'))
      b.setAttribute('aria-label', T('started2', { name: name, n: agentInfo(c.agent).n, fmtFull: fmtFull(c.createdAt), v: c.count ? T('last2', { fmtFull: fmtFull(c.updatedAt) }) : '', count: c.count, v2: live ? T('open3') : '', v3: unread(c.openChatId) ? T('unread') : '' }) + (c.favorite ? ', ' + T('favorites') : ''))
      if (picking) {
        var pk = el('span', 'pick' + (picked[c.id] ? ' on' : '')); pk.appendChild(ic('check'))
        b.insertBefore(pk, b.firstChild)
        b.setAttribute('aria-pressed', picked[c.id] ? 'true' : 'false')
        if (logRunning(c)) { b.classList.add('no-pick'); b.setAttribute('aria-disabled', 'true') }
      }
      b.onclick = function () { if (picking) { togglePick(c); return } if (swipeOpen) { closeSwipe(); return } openLog(c, b) }
      sw.dataset.k = 'l:' + c.id
      var lf = logFav(c)
      if (lf) sw.appendChild(favBtn(lf, name, true))
      sw.appendChild(editBtn(function () { askRenameLog(c) }, name, true))
      sw.appendChild(delBtn(function () { askDeleteLog(c) }, T('deleteChat', { name: name })))
      // 줄(b)은 항상 마지막 자식이어야 한다 (closeSwipe)
      sw.appendChild(b)
      swipeRow(sw, b, function () { if (!picking) setPicking(true, c) })
      g.appendChild(sw)
    })
    return g
  }

  // ── 이름 바꾸기: 행 왼쪽 밀기의 "수정" · 채팅 더보기 메뉴 → 이름 시트. 바뀐 이름은 맥이 chat:info로 모든 화면에 알린다 ──
  function applyName(chatId, t) {
    st.chats.forEach(function (x) { if (x.id === chatId) { x.title = t; x.named = true } })
    st.logs.forEach(function (g) { if (g.openChatId === chatId) { g.title = t; g.named = true } })
    renderList()
    if (st.sel === chatId) updateHead()
    if (st.perms.length) { st.permSig = ''; renderPerms() }
  }
  // ── 프로젝트로 옮기기: 더보기 메뉴와 이름 시트. 목록에서 보이는 자리만 바뀐다. c = { m, id, projectId, placed } ──
  function canMove() { return !!(st.projects && st.projects.length) }
  function logMove(c) { return { m: 'chats.move', id: c.id, projectId: c.projectId, placed: c.placed } }
  function pastMove(p) { return { m: 'history.move', id: p.id, projectId: p.projectId, placed: p.placed } }
  // 작업자는 오케스트레이터를 따라가므로 따로 옮기지 않는다
  function chatMove(c) { return c.role === 'worker' || c.parentId ? null : { m: 'chat.move', id: c.id, projectId: c.projectId, placed: c.placed } }
  function applyMove(g, r) {
    function put(x) { x.projectId = r.projectId; x.placed = r.placed }
    if (g.m === 'chats.move') st.logs.forEach(function (x) { if (x.id === g.id) put(x) })
    else if (g.m === 'history.move') past.list.forEach(function (x) { if (x.id === g.id) put(x) })
    else st.chats.forEach(function (x) { if (x.id === g.id) put(x) })
    renderList()
  }
  function askMove(g) {
    var cur = projById(g.projectId) ? g.projectId : 'general', busy = false
    openProjects({ title: T('moveToProject'), cur: cur, move: { placed: g.placed }, onPick: function (id) {
      if (busy) return
      if (id === cur) { closeNew(); return }
      busy = true
      rpc(g.m, [g.id, id]).then(function (r) { closeNew(); applyMove(g, r || {}); toast(T('movedToProject', { name: projName((r || {}).projectId) })) }, function (err) { busy = false; toast(T('couldntMove', { message: err.message }), true) })
    } })
  }
  function askRename(c) {
    renameSheet({ name: c.title || '', move: chatMove(c), save: function (t) { return rpc('chat.rename', [c.id, t]).then(function (r) { applyName(c.id, r.title) }) } })
  }
  function askRenameLog(c) {
    renameSheet({ name: logName(c), move: logMove(c), save: function (t) {
      return rpc('chats.rename', [c.id, t]).then(function (r) {
        st.logs.forEach(function (g) { if (g.id === c.id) { g.title = r.title; g.named = true } })
        if (c.openChatId) applyName(c.openChatId, r.title); else renderList()
      })
    } })
  }
  function editBtn(fn, name, two) {
    var e = el('button', 'edit' + (two ? ' two' : '')); e.type = 'button'; e.tabIndex = -1
    e.setAttribute('aria-label', T('rename3', { name: name }))
    e.appendChild(ic('pencil')); e.appendChild(el('span', '', T('edit')))
    e.onclick = function () { closeSwipe(); fn() }
    return e
  }
  function delBtn(fn, label) {
    var d = el('button', 'del'); d.type = 'button'; d.tabIndex = -1
    d.setAttribute('aria-label', label)
    d.appendChild(ic('trash')); d.appendChild(el('span', '', T('deleteWord')))
    d.onclick = function () { closeSwipe(); fn() }
    return d
  }
  // 지휘자·작업자·지난 작업 줄: 밀면 수정이 나오고, 지휘자와 지난 작업이면 즐겨찾기와 삭제도 나온다 (작업자에는 onDel이 없다)
  function swipeWrap(key, row, onEdit, name, fav, onDel) {
    var sw = el('div', 'sw')
    sw.dataset.k = key
    if (fav) sw.appendChild(favBtn(fav, name, !!onDel))
    sw.appendChild(editBtn(onEdit, name, !!onDel))
    if (onDel) sw.appendChild(delBtn(onDel, T('deleteOrchestrationName', { name: name })))
    sw.appendChild(row)
    swipeRow(sw, row)
    return sw
  }

  // ── 채팅 삭제: 행 왼쪽 밀기 · 채팅 더보기 메뉴 → 확인 시트 → 맥의 chats/.trash로 옮김(영구 삭제 아님) → 실행 취소 토스트 ──
  var SWIPE_W = 76 // 버튼 하나의 폭
  var swipeOpen = null, swipeKey = ''
  function closeSwipe() { if (!swipeOpen) return; swipeOpen.classList.remove('on'); swipeOpen.lastChild.style.transform = ''; swipeOpen = null }
  // onLong: 길게 누르기(0.5초, 움직이지 않음) → 선택 모드. 선택 모드에서는 밀기를 받지 않는다
  function swipeRow(sw, row, onLong) {
    var x0 = 0, y0 = 0, dx = 0, mode = '', base = 0, lp = 0, longed = false
    var W = SWIPE_W * sw.querySelectorAll('.edit,.del,.favb').length
    function settle() { sw.classList.add('on'); row.style.transform = 'translateX(-' + W + 'px)'; swipeOpen = sw }
    if (swipeKey && swipeKey === sw.dataset.k && !picking) { swipeKey = ''; settle() }
    function noLong() { clearTimeout(lp); lp = 0 }
    row.addEventListener('touchstart', function (e) {
      if (swipeOpen && swipeOpen !== sw) closeSwipe()
      x0 = e.touches[0].clientX; y0 = e.touches[0].clientY; dx = 0; mode = picking ? 'y' : ''; base = sw.classList.contains('on') ? -W : 0
      longed = false; noLong()
      if (onLong && !picking && e.touches.length === 1) lp = setTimeout(function () { lp = 0; longed = true; if (navigator.vibrate) navigator.vibrate(10); onLong() }, 500)
    }, { passive: true })
    row.addEventListener('touchmove', function (e) {
      var mx = e.touches[0].clientX - x0, my = e.touches[0].clientY - y0
      if (lp && (Math.abs(mx) >= 8 || Math.abs(my) >= 8)) noLong()
      if (!mode) { if (Math.abs(mx) < 8 && Math.abs(my) < 8) return; mode = Math.abs(mx) > Math.abs(my) ? 'x' : 'y'; if (mode === 'x') sw.classList.add('drag') }
      if (mode !== 'x') return
      e.preventDefault()
      dx = Math.max(-W - 24, Math.min(0, base + mx))
      row.style.transform = 'translateX(' + dx + 'px)'
    }, { passive: false })
    row.addEventListener('touchend', function (e) {
      noLong()
      // 길게 눌러 선택 모드로 들어간 뒤 따라오는 click을 막는다: 행이 새로 그려져 click이 새 행에 떨어지면 방금 고른 것을 풀어 버린다
      if (longed) { longed = false; e.preventDefault(); return }
      if (mode !== 'x') return
      sw.classList.remove('drag')
      // 44px 넘게 밀면 열리고, 열린 줄은 44px 넘게 되밀면 닫힌다. 끝까지 밀어도 버튼만 드러난다
      if (dx < (base ? 44 - W : -44)) settle()
      else { sw.classList.remove('on'); row.style.transform = ''; if (swipeOpen === sw) swipeOpen = null }
      // 밀기 직후 따라오는 click은 채팅 열기로 받지 않는다
      row.dataset.swiped = '1'; setTimeout(function () { delete row.dataset.swiped }, 350)
    })
    row.addEventListener('click', function (e) { if (row.dataset.swiped) { e.stopImmediatePropagation(); e.preventDefault() } }, true)
    if (onLong) row.addEventListener('contextmenu', function (e) { e.preventDefault() })
  }
  // 목록의 채팅 줄에는 도는 일이 없으므로 열린 대화에서 읽는다
  function logShown(c) { var oc = c.openChatId && st.chats.find(function (x) { return x.id === c.openChatId }); return oc && c.status !== 'running' && (oc.fresh || shown(oc) === 'background') ? shown(oc) : c.status }
  function logBusy(c) { return logRunning(c) || logShown(c) === 'background' }
  function logRunning(c) {
    var oc = c.openChatId && st.chats.find(function (x) { return x.id === c.openChatId })
    return !!(c.openChatId && (c.status === 'running' || (oc && oc.status === 'running')))
  }
  function askDeleteLog(c) {
    var name = logName(c)
    if (logRunning(c)) {
      confirmSheet({ title: T('thisChatIsRunning'), name: name, body: [T('stopTheWorkBeforeDeleting'), T('stopItThenDeleteIt')], ok: T('stopWork'), onOk: function () {
        rpc('chat.stop', [c.openChatId]).then(function () { toast(T('workStoppedYouCanDelete')) }, function (err) { toast(T('couldntStopIt', { message: err.message }), true) })
      } })
      return
    }
    var body = []
    if (c.openChatId) body.push(T('theOpenChatWillBe'))
    body.push(T('itGoesToTheChat'))
    confirmSheet({ title: T('deleteThisChat'), name: name, body: body, ok: T('deleteChat2'), danger: true, onOk: function () { deleteLog(c) } })
  }
  function deleteLog(c) {
    if (c.openChatId) selfClosed[c.openChatId] = 1
    rpc('chats.delete', [c.id]).then(function () {
      if (st.draftOf && st.draftOf === c.openChatId) saveDrafts()
      var dk = 'l:' + c.id, dr = kept[dk]
      if (dr) { delete kept[dk]; delete st.drafts[c.openChatId]; flushDrafts() }
      st.logs = st.logs.filter(function (g) { return g.id !== c.id })
      if (c.openChatId) {
        if (st.draftOf === c.openChatId) { st.draftOf = null; $('#input').value = '' }
        st.chats = st.chats.filter(function (x) { return x.id !== c.openChatId })
        if (st.sel === c.openChatId) { if (history.state && history.state.chat) history.back(); else goBack() }
        renderList()
      }
      renderChats()
      toast(T('chatDeleted'), false, 6000, { label: T('undo2'), fn: function () {
        rpc('chats.restore', [c.id]).then(function () { if (dr) { kept[dk] = dr; flushDrafts() } toast(T('chatRestored')); loadChats().catch(function () {}) }, function (err) { toast(T('couldntRestoreIt', { message: err.message }), true) })
      } })
    }, function (err) { if (c.openChatId) delete selfClosed[c.openChatId]; toast(T('couldntDeleteIt', { message: err.message }), true); chatsSoon() })
  }

  // ── 지휘자 작업 삭제: 열린 지휘자·지난 작업 줄 밀기 · 지휘자 대화 더보기 메뉴 → 확인 시트 → 맥의 휴지통 폴더로 옮김 → 실행 취소 토스트 ──
  function canDeleteOrch(c) { return c.role === 'orchestrator' && !c.parentId && !!c.thread }
  /** 기록 id로 지금 열려 있는 지휘자와 그 작업자. 지난 작업이면 빈 목록 */
  function orchTeam(id) {
    var root = st.chats.find(function (c) { return canDeleteOrch(c) && c.thread === id })
    return root ? [root].concat(st.chats.filter(function (c) { return c.parentId === root.id })) : []
  }
  function askDeleteOrch(id, title) {
    var name = title || T('untitled'), team = orchTeam(id), run = team.filter(function (c) { return c.status === 'running' })
    if (run.length) {
      confirmSheet({ title: T('thisOrchestrationIsRunning'), name: name, body: [T('stopTheWorkBeforeDeleting'), T('stopItThenDeleteIt')], ok: T('stopWork'), onOk: function () {
        Promise.all(run.map(function (c) { return rpc('chat.stop', [c.id]) })).then(function () { toast(T('workStoppedYouCanDelete')) }, function (err) { toast(T('couldntStopIt', { message: err.message }), true) })
      } })
      return
    }
    var body = []
    if (team.length) body.push(team.length > 1 ? T('openOrchestrationAndWorkersWillClose', { n: team.length - 1 }) : T('openOrchestrationWillClose'))
    // 첫 응답 전인 지휘자는 favorite 칸이 없고 저장된 기록도 없다
    body.push(team.length && typeof team[0].favorite !== 'boolean' ? T('noRecordYetSoNoUndo') : T('itGoesToTheTrashFolder'))
    confirmSheet({ title: T('deleteThisOrchestration'), name: name, body: body, ok: T('deleteOrchestration'), danger: true, onOk: function () { deleteOrch(id) } })
  }
  function deleteOrch(id) {
    var ids = orchTeam(id).map(function (c) { return c.id })
    ids.forEach(function (x) { selfClosed[x] = 1 })
    rpc('history.delete', [id]).then(function (r) {
      ids.forEach(function (x) { delete kept['c:' + x]; delete st.drafts[x] })
      if (ids.indexOf(st.draftOf) >= 0) { st.draftOf = null; $('#input').value = '' }
      flushDrafts()
      st.chats = st.chats.filter(function (x) { return ids.indexOf(x.id) < 0 })
      past.list = past.list.filter(function (p) { return p.id !== id })
      if (st.sel && ids.indexOf(st.sel) >= 0) { if (history.state && history.state.chat) history.back(); else goBack() }
      renderList()
      toast(T('orchestrationDeleted'), false, 6000, r && r.restorable ? { label: T('undo2'), fn: function () {
        rpc('history.restore', [id]).then(function () { toast(T('orchestrationRestored')); loadPast().catch(function () {}) }, function (err) { toast(T('couldntRestoreIt', { message: err.message }), true) })
      } } : null)
    }, function (err) {
      ids.forEach(function (x) { delete selfClosed[x] })
      // 닫힌 뒤 옮기기만 실패했으면 보던 대화가 이미 없다
      if (st.sel && ids.indexOf(st.sel) >= 0 && !chatInfo()) leaveChat()
      toast(T('couldntDeleteIt', { message: err.message }), true)
      pastSoon()
    })
  }

  // ── 선택 삭제: "선택" 버튼·행 길게 누르기 → 체크 원으로 고르기 → 아래 "삭제(N)" → 확인 시트 → chats.deleteMany ──
  // 실행 중인 채팅은 고를 수 없다 (개별 삭제처럼 먼저 중지). 서버는 그사이 실행 중이 됐거나 없어진 것을 건너뛰고 실패 목록으로 알려 준다
  var picking = false, picked = {}
  function setPicking(on, first) {
    picking = !!on
    picked = {}
    if (picking) closeSwipe()
    if (picking && first && !logRunning(first)) picked[first.id] = true
    $('#v-chats').classList.toggle('picking', picking)
    var d = $('#pickDel'); d.removeAttribute('aria-busy')
    renderChats()
    renderPerms()
    if (!picking && !st.sel) $('#tabs').hidden = false
  }
  // 지금 보는 프로젝트의 채팅만 고를 수 있다 (안 보이는 채팅이 함께 지워지지 않게)
  function pickable() { return st.logs.filter(function (c) { return projIn(c) && !logRunning(c) }) }
  function syncPick() {
    var ok = {}
    pickable().forEach(function (c) { ok[c.id] = true })
    Object.keys(picked).forEach(function (id) { if (!ok[id]) delete picked[id] })
    var n = Object.keys(picked).length, avail = Object.keys(ok).length
    $('#chatsH').textContent = picking ? T('selected2', { n: n }) : T('chats')
    var pb = $('#pickBtn')
    pb.hidden = !st.logs.some(projIn)
    pb.textContent = picking ? T('cancel') : T('select')
    pb.setAttribute('aria-label', picking ? T('cancelSelection') : T('selectChatsToDelete'))
    var pa = $('#pickAll')
    pa.hidden = !picking
    pa.disabled = !avail
    pa.textContent = avail && n === avail ? T('deselectAll') : T('selectAll2')
    $('#newBtn').hidden = picking
    $('#pickbar').hidden = !picking
    if (picking) $('#tabs').hidden = true
    var d = $('#pickDel')
    d.lastChild.textContent = T('deleteWord4', { n: n })
    d.setAttribute('aria-label', T('deleteSelected', { n: n }))
    if (!d.hasAttribute('aria-busy')) d.disabled = !n
  }
  function togglePick(c) {
    if (logRunning(c)) { toast(T('runningChatsCantBeSelected'), true); return }
    if (picked[c.id]) delete picked[c.id]; else picked[c.id] = true
    renderChats()
  }
  $('#pickBtn').onclick = function () { setPicking(!picking) }
  $('#pickAll').onclick = function () {
    var all = pickable(), n = Object.keys(picked).length
    picked = {}
    if (!(all.length && n === all.length)) all.forEach(function (c) { picked[c.id] = true })
    renderChats()
  }
  $('#pickDel').onclick = askDeletePicked
  function askDeletePicked() {
    var ids = Object.keys(picked)
    if (!ids.length) return
    var openN = st.logs.filter(function (c) { return picked[c.id] && c.openChatId }).length
    var body = [T('youCantUndoThisOn')]
    if (openN) body.push(T('openWillBeClosedToo', { openN: openN }))
    confirmSheet({ title: T('deleteWord5', { n: ids.length }), body: body, ok: T('deleteWord4', { n: ids.length }), danger: true, onOk: function () { deletePicked(ids) } })
  }
  function deletePicked(ids) {
    var d = $('#pickDel')
    d.disabled = true; d.setAttribute('aria-busy', 'true')
    rpc('chats.deleteMany', [ids]).then(function (r) {
      var gone = {}
      ;(r && r.deletedIds || []).forEach(function (id) { gone[id] = true; delete kept['l:' + id] })
      flushDrafts()
      var closed = st.logs.filter(function (g) { return gone[g.id] && g.openChatId }).map(function (g) { return g.openChatId })
      st.logs = st.logs.filter(function (g) { return !gone[g.id] })
      if (closed.length) { st.chats = st.chats.filter(function (x) { return closed.indexOf(x.id) < 0 }); renderList() }
      setPicking(false)
      var n = r && r.deleted || 0, f = r && r.failed || []
      if (!f.length) toast(T('deleted2', { n: n }))
      else {
        var run = f.filter(function (x) { return x.running }).length
        toast(T('skipped', { v: (n ? T('deleted3', { n: n }) : '') + f.length, v2: run === f.length ? T('stillRunning') : run ? T('stillRunningOrNotFound') : T('notFound') }), true, 6000)
        chatsSoon()
      }
    }, function (err) {
      d.removeAttribute('aria-busy'); syncPick()
      toast(T('couldntDeleteIt', { message: err.message }), true)
      chatsSoon()
    })
  }

  // ── 채팅 ──
  function chatInfo() { return st.chats.find(function (c) { return c.id === st.sel }) }
  function updateHead() {
    var c = chatInfo()
    if (!c) return
    $('#title').textContent = c.title || T('untitled')
    $('#moreBtn .rdot').hidden = !c.sessionRules
    $('#moreBtn').setAttribute('aria-label', T('more2', { v: c.sessionRules ? T('chatRulesOn') : '' }))
    updateGen()
    var sub = $('#chatSub')
    sub.textContent = ''
    sub.appendChild(statusEl(shown(c)))
    if (c.from) { sub.appendChild(el('span', 'dotsep')); sub.appendChild(el('span', '', fromMac(c, 6))) }
    renderBg()
    sub.appendChild(el('span', 'dotsep'))
    sub.appendChild(el('span', 'agt', agentInfo(c.agent).n))
    acctLine(c)
    var cat = st.models && st.models[c.agent], ml = agentInfo(c.agent).n
    if (cat) {
      // 추론을 기본으로 두면 줄에 적지 않는다
      var hasEf = cat.efforts.length && c.effort
      ml = modelLabel(c, cat) + (hasEf ? ', ' + effortLabel(cat, c.effort) : '')
      sub.appendChild(el('span', 'dotsep'))
      sub.appendChild(el('span', 'mdl', modelLabel(c, cat)))
      if (hasEf) { var ef = el('span', 'eff'); ef.appendChild(el('span', 'dotsep')); ef.appendChild(document.createTextNode(effortLabel(cat, c.effort))); sub.appendChild(ef) }
    }
    MODE.button($('#amBtn'), c.id)
    sub.appendChild(ic('chevron-down', 'chev'))
    $('#headBtn').setAttribute('aria-label', T('tapToChangeTheModel', { textContent: statusEl(shown(c)).textContent, n: agentInfo(c.agent).n, v: cat ? ', ' + ml : '' }))
    var run = c.status === 'running'
    // 실행 중에는 두 줄로 둔다 (growInput)
    if ($('#stop').hidden === run) { $('#stop').hidden = !run; growInput() }
    var s = $('#send')
    s.classList.toggle('queue', run)
    var steer = run && c.agent === 'claude'
    s.setAttribute('aria-label', steer ? T('sendDuringWork') : run ? T('addToQueue') : T('send'))
    s.querySelector('use').setAttribute('href', run ? '#i-queue' : '#i-send')
    $('#input').placeholder = genOn() ? T('describeTheImageYouWant') : steer ? T('youCanSendWhileIt') : run ? T('addToQueueSentAfter') : T('message')
    renderModelSheet()
  }
  // ── 모델·추론 수준 시트: 헤더 상태 줄을 누르면 연다 (다음 턴부터 적용). 선택지는 맥이 models.list로 준다 ──
  function modelName(cat, v) {
    var all = cat.models.concat(cat.legacy || []), r = ''
    all.forEach(function (o) { if (o.value === v) r = o.label })
    return r || v
  }
  function modelLabel(c, cat) { return c.model ? modelName(cat, c.model) : c.cliModel ? T('defaultWord', { modelName: modelName(cat, c.cliModel) }) : T('defaultModel') }
  function effortLabel(cat, v) {
    var r = ''
    cat.efforts.forEach(function (o) { if (o.value === v) r = o.label })
    return v ? T('effort', { v: r || v }) : T('defaultEffort')
  }
  function closeModelSheet() { var b = $('#msheet'); if (b.hidden) return; b.hidden = true; b.textContent = ''; var hb = $('#headBtn'); if (hb.offsetParent) hb.focus() }
  function openModelSheet() {
    var b = $('#msheet')
    if (!chatInfo()) return
    b.hidden = false
    st.aiView = null
    b.onclick = function (e) { if (e.target === b) closeModelSheet() }
    if (!st.models) loadModels()
    loadAgents().then(renderModelSheet, function () {})
    renderModelSheet()
    var f = b.querySelector('.mopt[aria-checked=true]') || b.querySelector('.sheet button'); if (f) f.focus()
  }
  // 목록에 없는 현재 값(옛 별칭, 모델 미지정)도 항목으로 보여 지금 쓰는 모델이 드러나게 한다
  function withCur(opts, cur, label) { return opts.some(function (o) { return o.value === cur }) ? opts : [{ value: cur, label: label }].concat(opts) }
  function optGroup(sh, title, opts, cur, pick) {
    sh.appendChild(el('h3', 'mgh', title))
    var g = el('div', 'mgrp'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', title)
    opts.forEach(function (o) {
      var on = o.value === cur
      var r = el('button', 'mopt'); r.type = 'button'; r.setAttribute('role', 'radio'); r.setAttribute('aria-checked', String(on))
      r.appendChild(el('span', 't', o.label)); r.appendChild(ic('check', 'ck'))
      r.onclick = function () { if (!on || (chatInfo() || {}).nextAgent) pick(o.value) }
      g.appendChild(r)
    })
    sh.appendChild(g)
  }
  // 하던 대화를 이어 갈 수 있는 AI (shared/provider-switch.ts PROVIDERS와 같은 순서)
  var LEADS = ['claude', 'codex', 'gemini']
  function aiProblem(k) {
    var a = (st.agents || []).filter(function (x) { return x.agent === k })[0]
    return !a ? '' : !a.installed ? T('ui.aiNotInstalled') : a.login === 'login-required' ? T('ui.aiNeedsSignIn') : ''
  }
  // AI를 먼저 고르고, 그 AI의 모델을 고르면 바뀐다 (맥 ModelPicker와 같은 순서와 말)
  function aiGroup(sh, c, view) {
    sh.appendChild(el('h3', 'mgh', T('ui.aiPick')))
    var g = el('div', 'mgrp'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', T('ui.aiPick'))
    LEADS.forEach(function (k) {
      var now = k === c.agent, why = now ? '' : aiProblem(k), u = st.usage && st.usage[k], left = u && u.state === 'ok' ? worst(u) : null
      var r = el('button', 'mopt acct-row'), b = el('span', 'b'), n = el('span', 'n', AG[k].n)
      r.type = 'button'; r.setAttribute('role', 'radio'); r.setAttribute('aria-checked', String(k === view)); r.setAttribute('data-ai', k)
      r.disabled = !!why
      if (now) n.appendChild(el('span', 'use', T('ui.aiUsing')))
      b.appendChild(n)
      if (why) b.appendChild(el('span', 'u', why))
      else if (u && u.state === 'ok' && (u.limitReached || (left != null && left >= 100))) { var h = el('span', 'u'); h.appendChild(el('span', 'hit', T('ui.limitReached'))); b.appendChild(h) }
      else if (left != null) b.appendChild(el('span', 'u', T('ui.percentLeft', { n: Math.round(100 - left) })))
      r.appendChild(b); r.appendChild(ic('check', 'ck'))
      r.onclick = function () { st.aiView = k; renderModelSheet() }
      g.appendChild(r)
    })
    sh.appendChild(g)
    sh.appendChild(el('p', 'note', T('ui.aiDataNotice') + (c.role === 'orchestrator' ? ' ' + T('ui.aiWorkersFollow') : '')))
  }
  // 앱 잠금을 켠 폰은 이 대화와 고른 AI에 묶인 Face ID 확인을 거친다
  function switchAi(agent, model, effort) {
    var c = chatInfo()
    if (!c || st.aiBusy) return
    st.aiBusy = true
    var id = c.id
    LK.prove('provider:' + id + ':' + agent, true, function (proof) { return rpc('chat.switchAgent', [id, agent, model, effort].concat(proof ? [proof] : [])) }).then(function (r) {
      st.aiBusy = false
      closeModelSheet()
      var x = st.chats.filter(function (y) { return y.id === id })[0]
      if (r && r.pending && x && x.nextAgent && (x.status === 'running' || (x.background && x.background.length))) toast(aiWaitText(x))
    }).catch(function (err) { st.aiBusy = false; toast(T('couldntSwitchTheAi', { message: err.message }), true) })
  }
  function renderModelSheet() {
    var b = $('#msheet')
    if (b.hidden) return
    var c = chatInfo()
    if (!c) { closeModelSheet(); return }
    var lead = LEADS.indexOf(c.agent) >= 0, view = lead ? st.aiView || c.nextAgent || c.agent : c.agent, other = view !== c.agent
    var cat = st.models && st.models[view], keep = document.activeElement && b.contains(document.activeElement) ? document.activeElement.textContent : null
    b.textContent = ''
    var sh = el('div', 'sheet msh')
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-labelledby', 'msT')
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd'), h = el('h2', '', T('model2')); h.id = 'msT'; hd.appendChild(h)
    var x = el('button', 'icon-btn close'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeModelSheet
    hd.appendChild(x); sh.appendChild(hd)
    if (lead) aiGroup(sh, c, view)
    if (!cat) {
      var p = el('p', 'note'); p.appendChild(ic('info')); p.appendChild(el('span', '', st.modelsErr ? T('couldntLoadModels') : T('loadingModels'))); sh.appendChild(p)
      if (st.modelsErr) { var rb = el('button', 'btn', T('reload')); rb.type = 'button'; rb.onclick = function () { loadModels() }; sh.appendChild(rb) }
    } else if (other) {
      sh.appendChild(el('p', 'note', T('ui.aiPickModel', { name: AG[view].n })))
      optGroup(sh, T('ui.aiModels', { name: AG[view].n }), cat.models.map(function (o) { return { value: o.value, label: o.value ? o.label : T('defaultModel') } }), null, function (v) { switchAi(view, v, '') })
    } else {
      sh.appendChild(el('p', 'note', T('changesApplyFromTheNext', { n: agentInfo(c.agent).n })))
      var cur = c.model || '', def = T('defaultWord2', { v: c.cliModel ? ' (' + modelName(cat, c.cliModel) + ')' : '' })
      var mo = withCur(cat.models.map(function (o) { return { value: o.value, label: o.value ? o.label : def } }), cur, modelName(cat, cur))
      optGroup(sh, T('model2'), mo, cur, function (v) { setModel(v, cat.efforts.length ? c.effort || '' : '') })
      if (cat.efforts.length) {
        var ef = c.effort || ''
        optGroup(sh, T('reasoningEffort'), withCur(cat.efforts.map(function (o) { return { value: o.value, label: o.value ? o.label : T('defaultWord3') } }), ef, ef), ef, function (v) { setModel(cur, v) })
      }
    }
    b.appendChild(sh)
    if (keep !== null) { var f = [].slice.call(b.querySelectorAll('button')).find(function (e) { return e.textContent === keep }); if (f) f.focus() }
  }
  function loadModels() { return rpc('models.list').then(function (m) { st.models = m; st.modelsErr = false; updateHead() }).catch(function () { st.modelsErr = true; updateHead() }) }
  function setModel(model, effort) {
    var c = chatInfo()
    if (!c) return
    // 바뀌기를 기다리다 지금 AI로 되돌린다
    if (c.nextAgent) return switchAi(c.agent, model, effort)
    var prev = [c.model, c.effort]
    c.model = model; c.effort = effort
    updateHead()
    rpc('chat.setModel', [c.id, model, effort]).then(function (r) {
      if (r && r.pending) toast(T('appliesOnceTheCurrentWork'))
    }).catch(function (err) { c.model = prev[0]; c.effort = prev[1]; toast(T('couldntChangeTheModel', { message: err.message }), true); updateHead() })
  }
  $('#amBtn').onclick = function () { openSettings('chatMode') }
  $('#headBtn').onclick = openModelSheet
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#msheet').hidden) closeModelSheet() })
  // 입력이 비었으면 마이크와 음성 대화, 글이나 첨부가 있으면 음성 대화 자리에 보내기 (녹음 중에는 마이크를 남겨 멈출 수 있게).
  // 두 버튼이 같은 자리에서 바뀌므로 바뀐 직후의 누름은 버린다: 보내기를 연달아 눌러도 음성 대화가 켜지지 않는다
  var TALK_GUARD = 700, SEND_GUARD = 300, TIP_KEY = 'maero.talkTip', swapAt = 0
  // 아이폰 앱은 음성 대화를 앱의 것으로 바꿔 끼우고 init·why·start만 남긴다: 맥에서 켜 두었는지는 여기서 직접 묻는다
  var appTalk = false
  function syncTalk() {
    if (!window.RideConversation) return Promise.resolve()
    if (RideConversation.sync) return RideConversation.sync()
    return rpc('conv.info', []).then(function (r) { return !!r && r.ready === true }, function () { return false }).then(function (v) { if (v !== appTalk) { appTalk = v; updateSend() } })
  }
  function talkWhy() {
    if (!window.RideConversation) return T('voiceChatIsntAvailableOn')
    if (!RideConversation.sync && !appTalk) return T('voiceChatIsOffOnThe')
    return RideConversation.why()
  }
  function tipSeen() { try { return localStorage.getItem(TIP_KEY) === '1' } catch (e) { return true } }
  function closeTip() { try { localStorage.setItem(TIP_KEY, '1') } catch (e) {} $('#talkTip').hidden = true }
  $('#talk').onclick = function () {
    // 막힌 동안 또 누르면 그때부터 다시 센다
    if (Date.now() - swapAt < TALK_GUARD) { swapAt = Date.now(); return }
    closeTip()
    RideConversation.start()
  }
  $('#talkTip').onclick = function () { closeTip(); $('#talk').focus() }
  // 보내기를 눌러도 화면 키보드를 내리지 않는다. 열려 있을 때만 그대로 두고, 닫혀 있었으면 새로 올리지 않는다
  $('#send').addEventListener('mousedown', function (e) { e.preventDefault() })
  $('#send').addEventListener('click', function (e) {
    if (Date.now() - swapAt < SEND_GUARD) { e.preventDefault(); return }
    var inp = $('#input')
    if (document.activeElement === inp) { inp.blur(); inp.focus({ preventScroll: true }) } // 조합 중인 한글을 먼저 끝낸다
  })
  function updateSend() {
    var n = att ? att.count() : 0
    var has = !!$('#input').value.trim() || n > 0
    var recOn = $('#mic').getAttribute('aria-pressed') === 'true'
    if ($('#send').hidden === has) swapAt = Date.now()
    $('#send').hidden = !has
    $('#talk').hidden = has || !!talkWhy()
    $('#talkTip').hidden = $('#talk').hidden || tipSeen()
    $('#mic').hidden = (has && !recOn) || !window.RideVoice
    $('#send').disabled = !has || st.conn !== 'on' || (att && att.busy())
  }
  // 보낸 첨부: 이미지는 썸네일(인증 필요한 같은 출처 URL), 파일은 이름·크기. 서버 경로는 오지 않는다
  // 사진을 누르면 전체 화면 뷰어(/viewer.js)가 열리고, 같은 메시지의 사진끼리 좌우로 넘긴다 (원본 URL 그대로)
  function isAttImg(a) { return a.kind === 'image' && typeof a.url === 'string' && a.url.indexOf('/api/attach/') === 0 }
  function attList(list) {
    var w = el('div', 'm-atts')
    var imgs = list.filter(isAttImg).map(function (a) { return { url: a.url, name: a.name || '' } })
    list.forEach(function (a) {
      if (isAttImg(a)) {
        var im = document.createElement('img')
        im.className = 'm-img'
        im.loading = 'lazy'
        im.src = a.url
        im.alt = a.name || T('image2')
        if (window.RideViewer) window.RideViewer.bind(im, imgs, imgs.findIndex(function (x) { return x.url === a.url }))
        w.appendChild(im)
      } else {
        var f = el('span', 'm-file')
        f.appendChild(ic('file'))
        f.appendChild(el('span', 'n', a.name || T('file')))
        f.appendChild(el('span', 's', fmtSize(a.size || 0)))
        w.appendChild(f)
      }
    })
    return w
  }
  function fmtSize(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB' : (n / 1048576).toFixed(1) + ' MB' }
  // 쓰던 글은 채팅마다 따로 이 폰에 저장한다(앱을 꺼도 남는다). 보내면 지운다.
  // st.drafts는 열려 있는 채팅 id 기준, 저장소는 맥을 다시 켜도 같은 기록 id(l:) 기준이다. 기록이 아직 없으면 채팅 id(c:)로 두었다가 옮긴다.
  // 비밀값 칸과 시트 안 글은 저장하지 않는다. 앱이 잠겨 있으면 채팅이 열리지 않으므로 보이지 않는다
  var DRAFT_KEY = 'maero-drafts', DRAFT_MAX = 50, kept = {}, draftTimer = 0
  st.drafts = {}
  ;(function () {
    try { var v = JSON.parse(localStorage.getItem(DRAFT_KEY)); if (v && typeof v === 'object') Object.keys(v).forEach(function (k) { if (/^[lc]:/.test(k) && v[k] && typeof v[k].t === 'string') kept[k] = { t: v[k].t, at: +v[k].at || 0 } }) } catch (_) {}
    // 예전 자리(이 창의 sessionStorage)에 있던 글을 한 번 옮긴다
    try {
      var old = JSON.parse(sessionStorage.getItem(DRAFT_KEY))
      if (old) { Object.keys(old).forEach(function (k) { if (typeof old[k] === 'string' && old[k]) kept['c:' + k] = { t: old[k], at: Date.now() } }); sessionStorage.removeItem(DRAFT_KEY); flushDrafts() }
    } catch (_) {}
  })()
  function draftKey(id) { var g = st.logs.find(function (x) { return x.openChatId === id }); return g ? 'l:' + g.id : 'c:' + id }
  function draftFor(id) {
    if (st.drafts[id]) return st.drafts[id]
    var k = kept[draftKey(id)] || kept['c:' + id]
    return k ? k.t : ''
  }
  function putDraft(id, t) {
    var k = draftKey(id)
    delete kept['c:' + id]
    if (t.trim()) { st.drafts[id] = t; kept[k] = { t: t, at: Date.now() } } else { delete st.drafts[id]; delete kept[k] }
  }
  function flushDrafts() {
    clearTimeout(draftTimer)
    Object.keys(kept).sort(function (a, b) { return kept[b].at - kept[a].at }).slice(DRAFT_MAX).forEach(function (k) { delete kept[k] })
    try { if (Object.keys(kept).length) localStorage.setItem(DRAFT_KEY, JSON.stringify(kept)); else localStorage.removeItem(DRAFT_KEY) } catch (_) {}
  }
  function keepDraft(id, t) { putDraft(id, t); flushDrafts() }
  // 목록을 받은 뒤: 채팅 id로 둔 글을 기록 id로 옮기고, 이미 연 채팅이 비어 있으면 저장된 글을 채운다
  function moveDrafts() {
    var moved = false
    st.logs.forEach(function (g) {
      var c = g.openChatId && kept['c:' + g.openChatId]
      if (c) { if (!kept['l:' + g.id] || kept['l:' + g.id].at < c.at) kept['l:' + g.id] = c; delete kept['c:' + g.openChatId]; moved = true }
    })
    if (moved) flushDrafts()
    var id = st.draftOf, inp = $('#input')
    if (id && !inp.value && draftFor(id)) { inp.value = draftFor(id); growInput(); updateSend() }
    if (slash) slash.sync()
  }
  function swapDraft(id) {
    var inp = $('#input')
    if (st.draftOf === id) return
    if (document.activeElement === inp) inp.blur() // 조합 중인 한글을 먼저 끝낸다
    if (st.draftOf) putDraft(st.draftOf, inp.value)
    flushDrafts()
    inp.value = draftFor(id)
    st.draftOf = id
  }
  function addDraft(id, t) { var d = draftFor(id); keepDraft(id, d ? t + '\n' + d : t) }
  function saveDrafts() { if (st.draftOf) putDraft(st.draftOf, $('#input').value); flushDrafts() }
  function openChat(id, keep) {
    var fresh = st.sel !== id, from = st.sel
    if (fresh) { st.mode = ''; setBig(false) }
    swapDraft(id)
    st.sel = id
    if (slash) slash.sync()
    if (att) att.refresh()
    if (!keep) { st.items = []; st.queue = []; st.histErr = false; st.histLoaded = false; st.cursor = null; st.older = ''; st.win = WIN }
    showTab(st.tab)
    // 대화에서 바로 다른 대화로 옮기면(알림) 기록 칸을 더 쌓지 않는다: 뒤로 가기는 목록으로
    if (fresh && !keep && !from && !(history.state && history.state.chat)) history.pushState({ chat: 1 }, '')
    growInput(); updateSend()
    updateHead()
    noteView()
    // keep(다시 연결됨 등): 읽던 위치를 그대로 둔다
    loadMsgs(id, keep ? 'keep' : true)
    renderStrip()
    rpc('chat.queue', [id]).then(function (q) { takeQueue(id, q, true) }).catch(function () {})
  }
  // ── 대화 내용: 최근 쪽부터 받고, 위로 올리면 앞쪽을 더 받는다 ──
  function foldPage(p) { var l = []; p.events.forEach(function (e) { applyEvent(l, e) }); return l }
  // 최근 쪽부터 받는다. 다시 받는 동안에는 보던 내용을 그대로 두고, 앞쪽까지 올려 읽던 중이면 그만큼 채운 뒤 한 번에 바꾼다
  function loadMsgs(id, how, want) {
    var L = st.load = { id: id, items: null }, turns = 0
    want = want || st.items.length
    var hadErr = st.histErr
    st.histErr = false
    var ok = function () { return st.load === L && st.sel === id }
    clearTimeout(st.loadTimer)
    st.loadSlow = false
    st.loadTimer = setTimeout(function () { if (ok()) { st.loadSlow = true; renderMsgs() } }, 400)
    // 보던 내용이 있으면 다 받을 때까지 그대로 둔다
    if (how !== 'keep' || !st.items.length || hadErr) renderMsgs(how)
    var step = function (cur) {
      return rpc('chat.page', cur ? [id, cur] : [id]).then(function (p) {
        if (!ok()) return
        if (!p) throw new Error('gone')
        L.items = L.items ? foldPage(p).concat(L.items) : foldPage(p)
        if (p.cursor && L.items.length < want && ++turns < 20) return step(p.cursor)
        clearTimeout(st.loadTimer)
        // 바뀐 것이 없으면 다시 그리지 않는다 (그림·결과물이 깜빡이지 않게)
        var same = how === 'keep' && st.histLoaded && !st.loadSlow && !hadErr && !st.older && st.items.length > 0 && !!st.cursor === !!p.cursor && JSON.stringify(st.items) === JSON.stringify(L.items)
        st.items = L.items; st.cursor = p.cursor; st.older = ''
        st.load = null; st.loadSlow = false; st.histLoaded = true
        if (!same) { renderMsgs(how); renderStrip() }
      })
    }
    step(0).catch(function (e) {
      if (!ok()) return
      // 연결이 끊겨 못 받았다: 다시 붙으면 resume이 이어서 받는다. 보던 내용은 그대로 둔다
      if (e && e.code === 'net') { var slow = st.loadSlow; clearTimeout(st.loadTimer); st.load = null; st.loadSlow = false; if (slow || hadErr) renderMsgs(st.items.length ? 'keep' : true); return }
      if (ok()) { clearTimeout(st.loadTimer); st.load = null; st.loadSlow = false; st.histErr = true; renderMsgs(st.items.length ? 'keep' : true) }
    })
  }
  // 위쪽을 더 보인다: 받아 둔 것부터, 다 보였으면 맥에서 앞쪽을 받는다
  function moreMsgs() {
    if (st.older === 'loading' || st.load || !st.sel) return
    if (st.from > 0) { st.win += WIN; renderMsgs('keep'); return }
    if (!st.cursor) return
    var id = st.sel, at = st.cursor
    st.older = 'loading'
    renderMsgs('keep')
    rpc('chat.page', [id, at]).then(function (p) {
      if (st.sel !== id || st.cursor !== at || st.load) return
      if (!p) throw new Error('gone')
      st.items = foldPage(p).concat(st.items); st.cursor = p.cursor; st.older = ''; st.win += WIN
      renderMsgs('keep')
    }).catch(function () { if (st.sel === id && st.cursor === at) { st.older = 'err'; renderMsgs('keep') } })
  }
  // 보던 대화를 이 창에 적어 둔다 (id만). 앱 화면이 새로 받아져 다시 켜져도 그 대화로 돌아온다
  var VIEW_KEY = 'maero-view'
  function noteView() {
    var c = chatInfo()
    if (!st.sel || !c) return
    st.view = { id: c.id, thread: c.thread || '', role: c.role, ids: st.chats.slice(0, 50).map(function (x) { return x.id }) }
    try { sessionStorage.setItem(VIEW_KEY, JSON.stringify(st.view)) } catch (_) {}
  }
  function dropView() { st.view = null; try { sessionStorage.removeItem(VIEW_KEY) } catch (_) {} }
  // 목록을 새로 받고 보던 대화를 이어 간다. 맥이 다시 켜졌으면 같은 대화(thread)를 새 id로 찾고, 열려 있지 않으면 다시 연다
  function resume() {
    if (st.sel && st.histErr) { st.histErr = false; renderMsgs() }
    return rpc('chat.list').then(function (l) {
      var v = st.view
      if (!st.sel && !v && !st.booted) { try { v = JSON.parse(sessionStorage.getItem(VIEW_KEY)) } catch (_) {} }
      st.booted = true
      st.chats = l; st.listOk = true; st.listErr = false; renderList()
      if (!v || !v.id || (!st.sel && st.tab !== 'chats') || st.pushOpen || st.openReq || st.chatReq !== undefined) { if (st.sel) openChat(st.sel, true); return }
      var hit = l.filter(function (c) { return c.id === v.id })[0] || l.filter(function (c) { return v.thread && c.thread === v.thread })[0]
      if (hit) return moveTo(hit.id)
      // 다른 대화가 그대로면 맥은 다시 켜지지 않았고, 이 대화만 닫힌 것이다
      var same = l.some(function (c) { return (v.ids || []).indexOf(c.id) >= 0 })
      var how = same || !v.thread ? '' : v.role === 'chat' ? 'chats.open' : v.role === 'orchestrator' ? 'history.open' : ''
      if (!how) { dropView(); if (st.sel) { leaveChat(); toast(T('theChatYouWereViewing')) } return }
      var was = st.sel
      return rpc(how, [v.thread]).then(function (r) {
        var id = r.chatId || r.info.id
        // 다시 여는 사이 알림이나 사용자가 다른 대화로 옮겼으면 그대로 둔다
        return rpc('chat.list').then(function (l2) { st.chats = l2; renderList(); if (st.sel === was && st.chatReq === undefined) moveTo(id) })
      })
    }).catch(function (e) {
      if (e && e.code === 'net') return // 다시 붙으면 처음부터 다시 한다
      if (!st.listOk) { st.listErr = true; renderList() }
      if (st.sel) { st.histErr = true; renderMsgs(st.items.length ? 'keep' : true) }
    })
  }
  // 보던 대화를 새 id로 잇는다: 내용·읽던 자리·쓰던 글을 그대로 둔다
  function moveTo(id) {
    var old = st.sel
    if (old && old !== id) {
      var t = $('#input').value
      st.sel = id; st.draftOf = id; putDraft(old, ''); putDraft(id, t); flushDrafts()
      if (reopened[old]) reopened[id] = 1
      outbox().forEach(function (x) { if (x.id === old) x.id = id })
      saveOut()
      st.viewed = null
    }
    if (old) openChat(id, true); else openChat(id)
  }
  function goBack() {
    if (rec) rec.stop()
    setBig(false)
    st.sel = null
    dropView()
    closeModelSheet()
    if (!$('#setsheet').hidden) closeSettings()
    showTab(st.tab)
    if (st.tab === 'chats') chatsSoon()
    $('#input').blur()
  }
  // 보던 대화를 떠난다. 상태를 먼저 비워 두 번 불려도 뒤로 가기는 한 번만 한다
  function leaveChat() { var h = history.state && history.state.chat; goBack(); if (h) history.back() }
  $('#back').onclick = function () { if (history.state && history.state.chat) history.back(); else goBack() }
  // 사진 뷰어가 연 기록 칸은 뷰어가 먼저 처리한다 (뒤로 가기 = 뷰어 닫기, 채팅은 그대로)
  window.addEventListener('popstate', function () { if (window.RideViewer && window.RideViewer.onPop()) return; if (window.RideArtifacts && window.RideArtifacts.onPop()) return; if (st.sel) goBack(); else if (st.tab === 'usage' && !(history.state && history.state.usage)) showTab('chats') })

  var FENCE = String.fromCharCode(96, 96, 96)
  // 답변 안의 코드 블록은 따로 그린다. 모든 텍스트는 textContent로만 넣는다
  function fillText(box, text) {
    var parts = String(text).split(FENCE)
    parts.forEach(function (p, i) {
      if (i % 2 === 1) {
        var nl = p.indexOf('\n')
        var code = nl >= 0 && nl < 20 && !/\s/.test(p.slice(0, nl).trim()) ? p.slice(nl + 1) : p
        var c = el('code', 'code')
        c.tabIndex = 0
        c.textContent = code.replace(/\n$/, '')
        box.appendChild(c)
      } else if (p) box.appendChild(document.createTextNode(i === 0 ? p.replace(/\n+$/, '') : p.replace(/^\n+/, '').replace(/\n+$/, '')))
    })
  }
  // 에이전트가 만든 이미지: 그대로 <img>라 길게 누르면 사진 앱 저장·공유 메뉴가 뜬다. 저장 버튼은 같은 URL을 내려받기(?dl=1)로 연다
  // 누르면 전체 화면 뷰어가 열린다. 이어진 이미지 묶음(group)끼리 좌우로 넘긴다
  function imageRun(idx) {
    var a = idx, b = idx
    while (a > 0 && st.items[a - 1].kind === 'image') a--
    while (b < st.items.length - 1 && st.items[b + 1].kind === 'image') b++
    var list = [], at = 0
    for (var k = a; k <= b; k++) {
      var it = st.items[k]
      if (!it.url) continue
      if (k === idx) at = list.length
      list.push({ url: it.url, name: it.name || '' })
    }
    return { list: list, at: at }
  }
  function genImage(x, run) {
    var f = el('figure', 'genimg')
    if (!x.url) { f.appendChild(el('figcaption', 'miss', T('couldntLoadTheImage', { name: x.name }))); return f }
    var im = document.createElement('img')
    im.src = x.url
    im.alt = x.name || T('generatedImage')
    im.loading = 'lazy'
    im.decoding = 'async'
    im.onerror = function () { f.textContent = ''; f.appendChild(el('figcaption', 'miss', T('couldntLoadTheImage', { name: x.name }))) }
    if (window.RideViewer && run && run.list.length) window.RideViewer.bind(im, run.list, run.at)
    f.appendChild(im)
    var cap = el('figcaption')
    cap.appendChild(el('span', 'hold', window.RideViewer ? T('tapToEnlarge') : T('touchAndHoldToSave')))
    var a = el('a', 'btn')
    a.href = x.url + '?dl=1'
    a.setAttribute('download', x.name || 'image.png')
    a.setAttribute('aria-label', T('saveImage'))
    a.appendChild(ic('download'))
    a.appendChild(el('span', '', T('save')))
    cap.appendChild(a)
    f.appendChild(cap)
    return f
  }
  // 연속된 도구 호출은 데스크톱처럼 요약 한 줄로 접고, 누르면 한 줄씩 펼친다 (묶는 기준은 toolgroup-client.ts)
  var openTools = {}
  function toolLine(x) {
    var t = el('div', 'tool ' + x.status)
    t.appendChild(ic(x.status === 'running' ? 'circle-dot' : x.status === 'failed' ? 'x-circle' : 'check-circle'))
    t.appendChild(el('b', '', window.RideToolGroups.shortName(x.name)))
    t.appendChild(el('span', 'x', (x.input || '').replace(/\s+/g, ' ').slice(0, 140)))
    t.setAttribute('aria-label', (x.name || T('tools')) + ' ' + (x.status === 'running' ? T('running') : x.status === 'failed' ? T('failed') : T('done')))
    return t
  }
  function toolGroup(b) {
    var TG = window.RideToolGroups, s = TG.summarize(b.tools)
    var open = !!openTools[b.key]
    var w = el('div', 'toolgrp' + (s.running ? ' run' : '') + (s.failed ? ' fail' : ''))
    var btn = el('button')
    btn.type = 'button'
    btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    btn.appendChild(ic(s.running ? 'circle-dot' : s.failed ? 'alert' : 'check-circle'))
    btn.appendChild(el('span', 'sum', TG.text(s)))
    if (s.current) btn.appendChild(el('span', 'cur', TG.shortName(s.current.name) + ' ' + (s.current.input || '').replace(/\s+/g, ' ').slice(0, 100)))
    else btn.appendChild(el('span', 'cur', ''))
    var ch = ic('chevron-right', 'chev')
    btn.appendChild(ch)
    var list = el('div', 'tools')
    list.hidden = !open
    b.tools.forEach(function (x) { list.appendChild(toolLine(x)) })
    btn.onclick = function () {
      open = !open
      if (open) openTools[b.key] = 1; else delete openTools[b.key]
      list.hidden = !open
      btn.setAttribute('aria-expanded', open ? 'true' : 'false')
    }
    w.appendChild(btn)
    w.appendChild(list)
    return w
  }
  // 메시지 카드 동작 (복사 글 기준·클립보드는 copy-client.ts)
  function reuseText(t) {
    var inp = $('#input')
    inp.value = t
    inp.dispatchEvent(new Event('input'))
    inp.focus()
  }
  function copyFail() { toast(T('couldntCopyTouchAndHold'), true) }
  // 메시지 시각(시분초)은 복사 버튼 줄에 함께 둔다 (사용자 글은 버튼 앞, 답은 버튼 뒤)
  function withTime(wrap, acts, at, before) {
    var t = null
    if (at || before) {
      t = el('span', 'mt')
      if (at) { t.appendChild(el('span', '', msgTime(at))); t.setAttribute('aria-label', (before ? T('sent') : T('replied')) + fmtFull(at)) }
      // 내 메시지는 "보냄" 표시 (대기 중인 메시지는 따로 그린다)
      if (before) { if (at) t.appendChild(el('span', 'dotsep')); t.appendChild(ic('check')); t.appendChild(el('span', '', T('sent2'))) }
    }
    if (acts) { if (t) before ? acts.insertBefore(t, acts.firstChild) : acts.appendChild(t); wrap.appendChild(acts) }
    else if (t) wrap.appendChild(t)
  }
  // 작업자 완료 자동 전달: 작은 회색 시스템 줄. 누르면 전달 원문을 펼친다 (펼침 상태는 st.expanded에 기억)
  function deliveryLine(x, idx) {
    var k = 'dlv' + (x.at || idx)
    var w = el('div', 'dlv' + (st.expanded[k] ? ' open' : ''))
    var b = el('button'); b.type = 'button'
    b.setAttribute('aria-expanded', st.expanded[k] ? 'true' : 'false')
    b.appendChild(ic('chevron-right')); b.appendChild(el('span', '', window.RideMsgSource ? window.RideMsgSource.label(x.text, x.at) : T('workCompleted')))
    b.onclick = function () { st.expanded[k] = !st.expanded[k]; renderMsgs() }
    w.appendChild(b)
    if (st.expanded[k]) w.appendChild(el('pre', '', x.text))
    return w
  }
  function queueText(q) { var MS = window.RideMsgSource; return (MS ? MS.display(q) : q.text) || '' }
  // 실행 중에 보낸 메시지(대기열): 점선 말풍선 + "대기 중 · 취소". 상태 글을 누르면 대기열 시트가 열린다
  function queuedMsg(q) {
    var w = el('div', 'mwrap user queued')
    w.appendChild(el('div', 'msg user', queueText(q) || T('attachment')))
    var f = el('div', 'mact')
    var on = sendingNow(q), t = el('button', 'mt q-open'); t.type = 'button'
    t.appendChild(ic(on ? 'spinner' : 'clock-circle')); t.appendChild(el('span', '', on ? T('sendingNow') : q.state === 'sending' ? T('sendingWontInterruptTheWork') : T('waitingSentAfterThisReply')))
    t.appendChild(ic('chevron-right'))
    t.setAttribute('aria-haspopup', 'dialog'); t.onclick = openQueueSheet
    f.appendChild(t)
    var x = el('button', 'qx'); x.type = 'button'; x.appendChild(ic('x')); x.appendChild(el('span', '', T('cancel')))
    x.setAttribute('aria-label', T('cancelWaitingMessage', { v: String(q.text || '').slice(0, 40) }))
    x.onclick = function () { cancelQueued(q, x) }
    x.disabled = on
    f.appendChild(x)
    w.appendChild(f)
    return w
  }
  // 보내던 중에 연결이 끊긴 글: 다시 붙으면 저절로 간다
  function waitingMsg(x) {
    var w = el('div', 'mwrap user queued')
    w.appendChild(el('div', 'msg user', x.text || T('attachment')))
    var f = el('div', 'mact'), t = el('span', 'mt')
    t.appendChild(ic('clock-circle')); t.appendChild(el('span', '', T('sendsWhenBack')))
    f.appendChild(t); w.appendChild(f)
    return w
  }
  // ── 대기 중인 메시지를 지금 보내기 ──
  // 맥이 하던 일을 비키게 하느라 답이 10초 넘게 걸릴 수 있다(rpc에는 시간 제한이 없다). 그동안 목록을 여러 번 다시 그리므로 항목 id로 적어 둔다.
  // st.now[항목 id] = { chat, lost: 답을 받기 전에 끊김, err: 보내지 못한 까닭 }
  function sendingNow(q) { var n = st.now[q.id]; return !!n && !n.err }
  // 맥이 알려 준 대기열로 바꾼다. asked: 물어서 받은 목록이다. 끊긴 사이의 결과는 이것으로 안다
  function takeQueue(id, list, asked) {
    var same = JSON.stringify(list) === JSON.stringify(st.queue), lost = false
    Object.keys(st.now).forEach(function (k) {
      var n = st.now[k], here = list.some(function (q) { return q.id === k })
      if (!here) { if (n.chat === id) delete st.now[k] }
      else if (n.lost && asked) { st.now[k] = { chat: id, err: T('sendNowUnsure') }; lost = true }
    })
    if (st.sel !== id) return
    if (asked && same && !lost) return
    st.queue = list
    drawQueue()
    if (lost) sayInSheet(T('sendNowUnsure'))
  }
  function drawQueue() { renderStrip(); renderMsgs(); renderQueueSheet() }
  // 시트가 열려 있으면 그 항목 밑에 적혀 있다 (토스트는 시트에 가린다)
  function sayInSheet(msg) { if ($('#qsheet').hidden) toast(msg, true, 7000) }
  function sendQueuedNow(q) {
    if (sendingNow(q)) return
    var id = st.sel, up = !!st.ws && st.ws.readyState === 1
    st.now[q.id] = { chat: id }
    drawQueue()
    rpc('chat.queueSendNow', [id, q.id]).then(function (r) { settleNow(id, q, r && r.left ? T('sendNowLeft') : '') }, function (e) {
      // 답을 받기 전에 끊겼다. 맥은 받았을 수 있으므로 다시 보내지 않고, 다시 붙어 받은 목록으로 정한다
      if (e.code === 'net' && up) { if (st.now[q.id]) st.now[q.id].lost = true; return }
      settleNow(id, q, e.message)
    })
  }
  // 결과가 왔다: 목록을 새로 받아 맞춘다. 보내지 못했다고 해도 목록에 없으면 이미 간 것이다
  function settleNow(id, q, why) {
    function end(list) {
      var here = !list || list.some(function (x) { return x.id === q.id }), msg = why && here ? T('couldntSendNow', { message: why }) : ''
      if (msg) st.now[q.id] = { chat: id, err: msg }; else delete st.now[q.id]
      if (st.sel === id) { if (list) st.queue = list; drawQueue() }
      if (msg) sayInSheet(msg)
    }
    rpc('chat.queue', [id]).then(end, function (e) {
      if (!why && e.code === 'net' && st.now[q.id]) { st.now[q.id].lost = true; return }
      end(null)
    })
  }
  function cancelQueued(q, btn) {
    if (btn) btn.disabled = true
    var id = st.sel
    rpc('chat.queueRemove', [id, q.id]).then(function () {
      if (st.sel === id) { st.queue = st.queue.filter(function (x) { return x.id !== q.id }); renderStrip(); renderMsgs(); renderQueueSheet() }
      toast(T('canceledTheWaitingMessage'), false, 5000, { label: T('putBackInTheMessage2'), fn: function () { reuseText(queueText(q)) } })
    }, function (err) { if (btn) btn.disabled = false; toast(T('couldntCancel2', { message: err.message }), true) })
  }
  // 한 번에 그리는 말풍선 수 (위로 올리면 늘어난다)
  var WIN = 60
  // 그리기 시작할 자리: 뒤에서부터 보이는 말풍선을 센다. 이어진 도구 묶음은 가르지 않는다
  function winStart() {
    var n = 0, i = st.items.length, max = st.win || WIN
    while (i > 0 && n < max) { i--; var k = st.items[i].kind; if (k !== 'tool' && (k !== 'delivery' || st.delivery === 'collapsed')) n++ }
    while (i > 0 && st.items[i].kind === 'tool' && st.items[i - 1].kind === 'tool') i--
    return i
  }
  // 읽던 자리: 화면 맨 위에 걸린 말풍선. 다시 그린 뒤 같은 말풍선을 같은 높이에 둔다
  function topMark(box) {
    var br = box.getBoundingClientRect(), l = box.children
    for (var i = 0; i < l.length; i++) {
      var r = l[i].getBoundingClientRect()
      if (l[i].rideKey && r.bottom > br.top) return { k: l[i].rideKey, y: r.top - br.top }
    }
    return null
  }
  function toMark(box, m) {
    for (var i = box.children.length - 1; i >= 0; i--) {
      if (box.children[i].rideKey !== m.k) continue
      box.scrollTop += box.children[i].getBoundingClientRect().top - box.getBoundingClientRect().top - m.y
      return true
    }
    return false
  }
  function keyed(n, x) { n.rideKey = x.kind + (x.at || '') + ':' + String(x.text).slice(0, 60); return n }
  function syncLine(cls, icon, text, btn, fn) {
    var w = el('div', 'syncline ' + cls)
    w.setAttribute('role', 'status')
    if (icon) w.appendChild(ic(icon))
    if (text) w.appendChild(el('span', '', text))
    if (btn) { var b = el('button', 'btn', btn); b.type = 'button'; b.onclick = fn; w.appendChild(b) }
    return w
  }
  function reload() { if (st.sel) resume() }
  var raf = 0
  function renderMsgs(force) {
    if (raf && !force) return
    if (raf) cancelAnimationFrame(raf)
    raf = requestAnimationFrame(function () {
      raf = 0
      var box = $('#msgs')
      var top = box.scrollTop
      var mark0 = topMark(box)
      var atBottom = force === true || nearEnd()
      box.textContent = ''
      if (st.histErr && !st.items.length) {
        var h = el('div', 'hint')
        h.appendChild(gx('error'))
        h.appendChild(el('div', '', T('couldntLoadTheChatCheck')))
        var rb = el('button', 'btn', T('reload'))
        rb.type = 'button'
        rb.onclick = reload
        h.appendChild(rb)
        box.appendChild(h)
        syncStrip()
        return
      }
      if (!st.items.length) {
        var e = el('div', 'hint')
        if (st.histLoaded) { e.appendChild(gx('empty')); e.appendChild(el('div', '', reopened[st.sel] ? T('reopenedAPastOrchestrationEarlier') : T('noMessagesYetTypeBelow'))) }
        else { var sp = ic('spinner'); e.appendChild(sp); e.appendChild(el('div', '', T('loadingThisChat'))) }
        box.appendChild(e)
        addProg(box)
        syncStrip()
        return
      }
      var c = chatInfo()
      var ag = agentInfo(c && c.agent)
      var lg = selLog()
      var from = st.from = winStart()
      var more = from > 0 || !!st.cursor
      if (lg && !more) box.appendChild(logTimes('loginfo', lg))
      if (st.older === 'err') box.appendChild(syncLine('older', '', T('couldntLoadEarlierMessages'), T('tryAgain'), moreMsgs))
      else if (st.older === 'loading') box.appendChild(syncLine('older', 'spinner', T('loadingEarlierMessages')))
      else if (more) box.appendChild(syncLine('older', '', '', T('showEarlierMessages'), moreMsgs))
      var inAgent = false
      var TG = window.RideToolGroups
      var CP = window.RideCopy
      var lim = limitAt(st.items, c), who = answered(st.items, c && c.agent)
      st.items.forEach(function (x, idx) {
        if (idx < from) return
        if (x.kind === 'tool' && idx > from) {
          var prev = st.items[idx - 1]
          if (prev && prev.kind === 'tool') return
        }
        if (x.kind === 'user') {
          inAgent = false
          if (x.atts && x.atts.length) box.appendChild(x.text ? attList(x.atts) : keyed(attList(x.atts), x))
          if (x.text) {
            var uw = el('div', 'mwrap user')
            var u = el('div', 'msg user'); u.textContent = x.text
            uw.appendChild(u)
            if (x.voice) { var vt = el('span', 'vtag'); vt.appendChild(ic('mic')); vt.appendChild(el('span', '', T('sentByVoiceChat'))); uw.appendChild(vt) }
            if (x.mac) { var mt = el('span', 'vtag'); mt.appendChild(ic('monitor')); mt.appendChild(el('span', '', T('sentByMacAi'))); uw.appendChild(mt) }
            if (x.ai) { var at = el('span', 'vtag'); at.appendChild(ic('monitor')); at.appendChild(el('span', '', T('sentByAiHere'))); uw.appendChild(at) }
            if (x.steered) { var sv = el('span', 'vtag'); sv.appendChild(ic('check-circle')); sv.appendChild(el('span', '', T('sentDuringWork'))); uw.appendChild(sv) }
            var ua = CP ? CP.actions(x, { key: 'u' + (x.at || idx), onReuse: reuseText, onFail: copyFail }) : null
            withTime(uw, ua, x.at, true)
            box.appendChild(keyed(uw, x))
          }
          return
        }
        if (x.kind === 'notice') { inAgent = false; var nt = el('div', x.mark ? 'msg divider' : 'msg notice', x.text); if (x.mark) nt.setAttribute('data-mark', x.mark); box.appendChild(nt); return }
        if (x.kind === 'delivery') { if (st.delivery === 'collapsed') box.appendChild(deliveryLine(x, idx)); return }
        if (!inAgent && x.kind !== 'error') {
          inAgent = true
          var w = el('div', 'who')
          w.appendChild(mark(who[idx]))
          w.appendChild(el('span', '', agentInfo(who[idx]).n))
          box.appendChild(w)
        }
        if (x.kind === 'tool') {
          var run = []
          for (var k = idx; k < st.items.length && st.items[k].kind === 'tool'; k++) run.push(st.items[k])
          box.appendChild(toolGroup(TG.group(run)[0]))
        } else if (x.kind === 'image') {
          box.appendChild(genImage(x, imageRun(idx)))
        } else if (x.kind === 'error') {
          var er = el('div', 'msg error')
          er.appendChild(ic('alert'))
          er.appendChild(el('span', '', x.text))
          box.appendChild(er)
          if (lim === idx) box.appendChild(elsewhere())
        } else {
          var aw = el('div', 'mwrap assistant')
          var a = el('div', 'msg assistant')
          aw.appendChild(a)
          if (window.RideMarkdown) window.RideMarkdown.render(a, x.text); else fillText(a, x.text)
          if (!x.streaming) {
            // 작업 결과물 카드 (artifact-client.ts). 바로 뒤에 사진으로 이미 나온 파일은 카드로 다시 붙이지 않는다
            if (window.RideArtifacts && x.text) {
              var shown = []
              for (var q = idx + 1; q < st.items.length && st.items[q].kind === 'image'; q++) shown.push(st.items[q].name)
              window.RideArtifacts.attach(aw, x.text, shown)
            }
            withTime(aw, CP && x.text ? CP.actions(x, { key: 'a' + (x.key || idx), onFail: copyFail }) : null, x.at, false)
          }
          box.appendChild(keyed(aw, x))
          if (lim === idx) box.appendChild(elsewhere())
        }
      })
      // 다시 받는 중·실패: 보던 내용은 그대로 두고 아래에 한 줄로 알린다
      if (st.histErr) box.appendChild(syncLine('', '', T('couldntLoadTheChatCheck'), T('tryAgain'), reload))
      else if (st.loadSlow && st.load) box.appendChild(syncLine('', 'spinner', T('loadingThisChat')))
      st.queue.forEach(function (q) { box.appendChild(queuedMsg(q)) })
      outbox().forEach(function (x) { if (x.wait && x.id === st.sel) box.appendChild(waitingMsg(x)) })
      addProg(box)
      box.scrollTop = atBottom ? box.scrollHeight : top
      if (!atBottom && mark0) toMark(box, mark0)
      syncStrip()
      // 위 줄이 나타나거나 접히면 대화 칸 높이가 바뀐다: 맨 아래를 보던 중이면 다시 맞춘다
      if (atBottom) box.scrollTop = box.scrollHeight
      stuck = atBottom
      lastTop = box.scrollTop
      // 받은 쪽이 화면을 다 채우지 못하면(숨긴 전달뿐이던 쪽 등) 이어서 받는다
      if (more && !st.older && box.clientHeight && box.scrollHeight <= box.clientHeight + 40) setTimeout(moreMsgs, 0)
    })
  }
  // 이미지는 그린 뒤에 떠서 대화가 길어진다: 맨 아래를 보던 중이면 다시 맞추고, 위로 올려 읽는 중이면 그대로 둔다
  var stuck = true, lastTop = 0
  // 맨 아래를 보고 있는가. 진행 줄이 있으면 그 줄이 보여야 한다: 줄이 화면을 벗어났는데 다시 끌어내리지 않게
  function nearEnd() {
    var box = $('#msgs')
    return box.scrollHeight - box.scrollTop - box.clientHeight < 90 && (!prog.el.parentNode || inView('.prog'))
  }
  function noteScroll() {
    var box = $('#msgs')
    stuck = nearEnd() || (stuck && box.scrollTop >= lastTop)
    if (box.scrollTop < lastTop && box.scrollTop < 400 && !st.older) moreMsgs()
    lastTop = box.scrollTop
  }
  function lateImage() {
    var box = $('#msgs')
    if (!stuck) return
    box.scrollTop = box.scrollHeight
    lastTop = box.scrollTop
  }
  function renderStrip() {
    var s = $('#strip')
    s.textContent = ''
    if (rec) { var r = el('span', 'rec'); r.appendChild(ic('mic')); s.appendChild(r); s.appendChild(el('span', 'rec', T('listeningGoAhead'))) }
    if (st.queue.length) {
      var qb = el('button', 'qbtn'); qb.type = 'button'
      qb.appendChild(ic('queue')); qb.appendChild(el('span', '', T('waiting3', { n: st.queue.length })))
      qb.setAttribute('aria-label', T('viewWaiting', { n: st.queue.length }))
      qb.onclick = openQueueSheet
      s.appendChild(qb)
    }
    syncStrip()
  }
  // 대화 칸에 지금 보이는(스크롤로 벗어나지도, 숨겨지지도 않은) 요소가 있는지
  function inView(sel) {
    var box = $('#msgs'), br = box.getBoundingClientRect(), seen = false
    if (br.height) box.querySelectorAll(sel).forEach(function (w) { var r = w.getBoundingClientRect(); if (r.height && r.bottom > br.top + 8 && r.top < br.bottom - 8) seen = true })
    return seen
  }
  // ── 진행 줄: 도는 턴이 지금 하는 일과 지난 시간. 상태와 시각은 맥이 알려 주고(chat:activity) 여기서는 초만 센다 ──
  // 말과 순서는 맥의 lib/progress.ts와 같다 (tests/unit/phone-progress-ui.test.ts가 비교한다)
  function progOf() {
    var c = chatInfo()
    if (LK.locked() || !c) return null
    if (c.activity) return c.activity
    if (c.status === 'running') return { kind: 'working', startedAt: c.runningSince }
    return st.sending === c.id ? { kind: 'sending' } : null
  }
  function progText(a) {
    var q = a.quietSince ? Math.floor((Date.now() - a.quietSince) / 60000) : 0
    var L = { working: T('ui.progressWorking'), thinking: T('ui.progressThinking'), writing: T('ui.progressWriting'), tool: T('ui.progressTool'), worker: T('ui.progressWorker'), subagent: T('ui.progressSubagent'), approval: T('ui.progressApproval'), switching: T('ui.progressSwitching'), compacting: T('ui.progressCompacting'), sending: T('sendingMessage') }
    return {
      label: L[a.kind] || L.working, detail: [a.tool, a.detail].filter(Boolean).join(' '), time: a.startedAt ? took(a.startedAt) : '',
      note: q > 0 ? T('ui.progressQuiet', { n: q }) : a.kind === 'tool' && a.since && Date.now() - a.since >= 10000 ? T('ui.progressToolTime', { time: took(a.since) }) : a.kind === 'compacting' && a.since && Date.now() - a.since >= 10000 ? T('ui.progressCompactTime', { time: took(a.since) }) : ''
    }
  }
  function progView(box) {
    var line = el('div', 'pl'), v = { el: box, icon: el('span', 'icw'), label: el('b'), detail: el('span', 'pd'), time: el('span', 'pt'), note: el('div', 'pn') }
    ;[v.icon, v.label, v.detail, v.time].forEach(function (e) { line.appendChild(e) })
    box.classList.add('prog'); box.appendChild(line); box.appendChild(v.note)
    return v
  }
  var prog = progView(el('div')), progUp = progView($('#progbar')), progOff = null
  function put(e, t) { if (e.textContent !== t) e.textContent = t; e.hidden = !t }
  // 글자만 바꾼다. 대화는 다시 그리지 않는다
  function drawProg() {
    var a = progOf()
    if (!a) return
    // 연결이 끊겼으면 맥이 무엇을 하는지 모른다: 움직이지 않고 연결 상태를 보인다
    var off = st.conn !== 'on' && st.netShown, p = off ? { label: T('connectionLost'), detail: '', time: '', note: '' } : progText(a)
    var grew = prog.note.hidden === !!p.note
    ;[prog, progUp].forEach(function (v) {
      if (off !== progOff) { v.icon.textContent = ''; v.icon.appendChild(ic(off ? 'wifi-off' : 'spinner')); v.el.classList.toggle('off', off) }
      v.el.classList.toggle('cmp', a.kind === 'compacting' && !off)
      put(v.label, p.label); put(v.detail, p.detail); put(v.time, p.time); put(v.note, p.note)
    })
    progOff = off
    if (!off) put($('#progsay'), p.label) // 화면 읽기 프로그램에는 하는 일이 바뀔 때만 알린다
    if (grew) lateImage()
  }
  function addProg(box) {
    if (!progOf()) return
    drawProg()
    box.appendChild(prog.el)
    // 대화를 다시 그릴 때마다 붙였다 떼므로, 도는 표시는 시각에 맞춰 이어 돌게 한다
    var s = prog.icon.querySelector('.spin')
    if (s) s.style.animationDelay = -(Date.now() % 1000) + 'ms'
  }
  // 상태가 바뀌었다: 줄이 새로 생길 때만 붙이고, 없어지면 뗀다
  function syncProg() {
    var box = $('#msgs'), on = !!progOf()
    if (on && !prog.el.parentNode && box.children.length) { addProg(box); lateImage() }
    else if (!on && prog.el.parentNode) { box.removeChild(prog.el); lateImage() }
    if (on) drawProg(); else put($('#progsay'), '')
    syncStrip()
  }
  setInterval(function () { if (st.sel && !document.hidden) drawProg() }, 1000)
  // 진행 줄은 한 번에 하나만: 대화 안의 줄이 보이면 그것만, 위로 올려 읽는 중이면 입력란 위의 줄만 보인다.
  // 대기 칩은 대기열 시트를 여는 다른 버튼(점선 말풍선의 상태 글)이 화면에 보일 때만 숨긴다: 쌓인 말이 있으면 늘 한 번에 열 수 있다. 보이는 것이 없으면 줄도 접는다
  function syncStrip() {
    var s = $('#strip'), qb = s.querySelector('.qbtn')
    $('#progbar').hidden = !progOf() || inView('.prog')
    if (qb) qb.hidden = inView('.q-open')
    s.classList.toggle('none', ![].some.call(s.children, function (c) { return !c.hidden }))
  }
  $('#msgs').addEventListener('scroll', syncStrip, { passive: true })
  $('#msgs').addEventListener('scroll', noteScroll, { passive: true })
  if (window.ResizeObserver) new ResizeObserver(lateImage).observe($('#msgs')) // 입력란·키보드가 커져 대화 칸이 줄 때도 같다
  $('#msgs').addEventListener('load', lateImage, true) // load는 위로 퍼지지 않아 잡는 단계에서 받는다
  // 대기열 시트: 항목을 펼쳐 보고 하나씩 지금 보내거나 취소한다
  function closeQueueSheet() {
    var b = $('#qsheet'); b.hidden = true; b.textContent = ''
    Object.keys(st.now).forEach(function (k) { if (st.now[k].err) delete st.now[k] }) // 읽은 실패 글은 다시 열 때 남기지 않는다
  }
  function renderQueueSheet() {
    var b = $('#qsheet')
    if (b.hidden) return
    if (!st.queue.length) { closeQueueSheet(); return }
    // 열려 있으면 속만 바꾼다: 시트를 새로 만들면 떠오르는 움직임이 되풀이되고 보던 자리를 잃는다
    var sh = b.querySelector('.sheet') || el('div', 'sheet'), at = sh.scrollTop
    sh.textContent = ''
    sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true'); sh.setAttribute('aria-label', T('waitingMessages'))
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd'); hd.appendChild(el('h2', '', T('waitingMessages')))
    hd.appendChild(el('span', 'cnt', T('nText2', { n: st.queue.length })))
    var x = el('button', 'icon-btn close'); x.type = 'button'; x.setAttribute('aria-label', T('close')); x.appendChild(ic('x')); x.onclick = closeQueueSheet
    hd.appendChild(x); sh.appendChild(hd)
    sh.appendChild(el('p', 'note', T('sentInOrderFromThe')))
    var nn = el('p', 'note'); nn.id = 'qNow'; sh.appendChild(nn)
    var ul = el('ol', 'q-list')
    st.queue.forEach(function (q) {
      var li = el('li', 'q-item')
      if (window.RideMsgSource && window.RideMsgSource.source(q) === 'ai-typed') { var qa = ic('monitor'); qa.setAttribute('aria-label', T('sentByAiHere')); li.appendChild(qa) }
      li.appendChild(el('span', 'q-t', queueText(q) || T('attachment')))
      var now = st.now[q.id], on = sendingNow(q), what = String(q.text || '').slice(0, 40)
      if (now && now.err) { var er = el('p', 'q-err'); er.setAttribute('role', 'alert'); er.appendChild(ic('alert')); er.appendChild(el('span', '', now.err)); li.appendChild(er) }
      // 잘못 누르지 않게 지금 보내기는 왼쪽 끝, 취소는 오른쪽 끝에 둔다
      var ac = el('div', 'q-acts')
      var s = el('button', 'q-now'); s.type = 'button'; s.appendChild(ic(on ? 'spinner' : 'send')); s.appendChild(el('span', '', on ? T('sendingNow') : T('sendNow')))
      s.setAttribute('aria-label', on ? T('sendingNow') : T('sendNowItem', { v: what })); s.setAttribute('aria-describedby', 'qNow')
      if (on) s.setAttribute('aria-busy', 'true')
      s.disabled = on
      s.onclick = function () { sendQueuedNow(q) }
      ac.appendChild(s)
      var d = el('button', 'q-del'); d.type = 'button'; d.disabled = on; d.appendChild(ic('x')); d.appendChild(el('span', '', T('cancel')))
      d.setAttribute('aria-label', T('cancel2', { v: String(q.text || '').slice(0, 40) }))
      d.onclick = function () { cancelQueued(q, d) }
      ac.appendChild(d); li.appendChild(ac)
      ul.appendChild(li)
    })
    sh.appendChild(ul)
    if (!sh.parentNode) b.appendChild(sh)
    sh.scrollTop = at
    drawQueueNote()
  }
  // "지금 보내기"가 무엇을 하는지: 맥의 버튼 설명과 같은 뜻. 턴이 시작되거나 끝나면 바뀐다
  function drawQueueNote() {
    var p = $('#qNow'), c = chatInfo()
    if (p) put(p, !c || c.status !== 'running' ? T('sendNowWhileIdle') : c.agent === 'claude' ? T('sendNowMovesTheWork') : T('sendNowStopsTheCurrent'))
  }
  function openQueueSheet() {
    var b = $('#qsheet')
    b.hidden = false
    b.onclick = function (e) { if (e.target === b) closeQueueSheet() }
    renderQueueSheet()
    var f = b.querySelector('.q-del'); if (f) f.focus()
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('#qsheet').hidden) closeQueueSheet() })

  // 보낸 직후부터 맥이 받을 때까지는 "보내는 중". 그 뒤는 맥이 알려 준 상태를 따른다
  function sent() { st.sending = ''; syncProg() }
  $('#composer').onsubmit = function (e) {
    e.preventDefault()
    submitText($('#input').value.trim())
  }
  // "/model"처럼 마에로에 이미 화면이 있는 명령은 보내지 않고 그 화면을 연다
  function openScreen(s) {
    clearInput(st.sel)
    if (s === 'model') openModelSheet()
    else openSettings(s) // 대화를 떠나지 않게 시트로 연다
  }
  function clearInput(id) {
    $('#input').value = ''
    keepDraft(id, '')
    setBig(false)
    growInput()
    updateSend()
    if (slash) slash.sync()
  }
  function submitText(t) {
    var sc = st.sel ? RideSlash.screen(t) : ''
    if (sc) { openScreen(sc); return }
    // CLI가 스스로 처리하는 명령이면 붙여 둔 첨부와 모드는 다음 말에 쓰도록 남긴다
    var cmd = (chatInfo() || {}).agent === 'claude' && RideSlash.isLocal(t)
    var ids = att && !cmd ? att.ids() : []
    if ((!t && !ids.length) || !st.sel) return
    if (att && att.busy() && !cmd) { toast(T('uploadingPhotosYouCanSend')); return }
    if (st.conn !== 'on') { toast(T('notSentBecauseTheConnection'), true); return }
    var c = chatInfo()
    var id = st.sel
    var mode = cmd ? '' : st.mode
    if (mode) { st.mode = ''; updateHead() }
    clearInput(id)
    if (ids.length) att.clear()
    st.sending = id
    stuck = true // 보내면 맨 아래로 간다 (맥과 같다)
    lateImage()
    syncProg()
    post(c && c.status === 'running' ? 'chat.enqueue' : 'chat.send', id, t, ids, mode)
  }
  // ── 보내는 글 ──
  // 맥이 받았다고 답할 때까지 여기 둔다. 그 전에 연결이 끊기거나 앱이 꺼지면 다시 붙은 뒤 같은 열쇠로 보내고, 맥은 열쇠를 보고 한 번만 받는다 (send-once.ts)
  var OUT_KEY = 'maero-outbox'
  function outbox() {
    if (st.out) return st.out
    var l = []
    try { l = JSON.parse(localStorage.getItem(OUT_KEY)) } catch (_) {}
    return (st.out = (Array.isArray(l) ? l : []).filter(function (x) { return x && typeof x.id === 'string' && typeof x.text === 'string' && typeof x.key === 'string' && Array.isArray(x.ids) && /^chat\.(send|enqueue)$/.test(x.m) }).map(function (x) { return { m: x.m, id: x.id, text: x.text, ids: x.ids, mode: x.mode, key: x.key, at: x.at, tried: true, wait: true } }))
  }
  function saveOut() {
    var l = outbox().map(function (x) { return { m: x.m, id: x.id, text: x.text, ids: x.ids, mode: x.mode, key: x.key, at: x.at } })
    try { if (l.length) localStorage.setItem(OUT_KEY, JSON.stringify(l)); else localStorage.removeItem(OUT_KEY) } catch (_) {}
  }
  function newKey() { var b = crypto.getRandomValues(new Uint8Array(16)), t = ''; for (var i = 0; i < b.length; i++) t += ('0' + b[i].toString(16)).slice(-2); return t }
  function post(m, id, t, ids, mode) {
    outbox().push({ m: m, id: id, text: t, ids: ids, mode: mode || '', key: newKey(), at: Date.now() })
    saveOut()
    flushOut()
  }
  // 쓴 차례대로 보낸다. 이미 보내고 답을 기다리는 것은 건너뛴다
  function flushOut() {
    var shown = false
    outbox().forEach(function (x) { if (!x.busy) { shown = shown || x.wait; sendOut(x) } })
    if (shown && st.sel) renderMsgs()
  }
  function sendOut(x) {
    x.busy = true
    x.wait = false
    var age = x.tried ? Math.max(1, Date.now() - x.at) : 0
    x.tried = true
    rpc(x.m, [x.id, x.text, x.ids, x.mode || null, x.key, age]).then(function () { settle(x) }, function (err) {
      // 끊겼거나 앱이 잠겼다: 맥이 받았는지 모르므로 버리지도 새 글로 보내지도 않는다. 다시 붙거나 풀리면 refreshAll이 같은 열쇠로 보낸다
      if (err.code === 'net' || err.code === 'locked') { x.busy = false; x.wait = true; if (st.sel === x.id) renderMsgs(); return }
      settle(x, err)
    })
  }
  function settle(x, err) {
    st.out = outbox().filter(function (y) { return y !== x })
    saveOut()
    if (!outbox().some(function (y) { return y.id === st.sending })) sent()
    if (!err) return
    // 그 사이 새로 쓴 글이 있으면 보내지 못한 글을 그 앞에 붙인다 (어느 쪽도 잃지 않게)
    var id = x.id, t = x.text, cur = $('#input').value
    if (t && st.draftOf === id) { $('#input').value = cur ? t + '\n' + cur : t; keepDraft(id, $('#input').value); growInput(); updateSend() }
    else if (t) addDraft(id, t)
    if (x.ids.length) toast(T('couldntSendTheAttachmentAttach'), true)
    toast(T('couldntSend2', { message: err.message }), true)
  }
  function endSession() {
    var c = chatInfo()
    if (!c) return
    var body = [], orch = c.role === 'orchestrator'
    if (c.status === 'running') body.push(T('runningWorkWillBeStopped'))
    if (orch) body.push(T('itsWorkersWillBeClosed'))
    body.push(orch ? T('theRecordStaysReopenIt') : T('theRecordStaysReopenIt2'))
    confirmSheet({ title: T('closeThisChat'), name: c.title || T('untitled'), body: body, ok: T('closeChat'), danger: true, onOk: function () {
      var id = c.id
      selfClosed[id] = 1
      st.chats.forEach(function (x) { if (x.parentId === id) selfClosed[x.id] = 1 })
      rpc('chat.close', [id]).then(function () {
        st.chats = st.chats.filter(function (x) { return x.id !== id && x.parentId !== id })
        if (st.sel === id) { if (history.state && history.state.chat) history.back(); else goBack() }
        renderList()
        toast(T('chatClosed'))
      }).catch(function (err) { delete selfClosed[id]; toast(T('couldntCloseIt', { message: err.message }), true) })
    } })
  }
  // ── 더보기 메뉴: 이미지 모아 보기, 즐겨찾기, 이름 바꾸기, 프로젝트로 옮기기, 채팅 규칙, 저장소, (구분선) 채팅 닫기·삭제 ──
  function closeMore(focus) { var m = $('#moremenu'); if (m.hidden) return; m.hidden = true; m.textContent = ''; $('#moreBtn').setAttribute('aria-expanded', 'false'); if (focus) $('#moreBtn').focus() }
  function menuItem(cls, icon, label, meta, fn) {
    var b = el('button', 'mi ' + cls); b.type = 'button'; b.setAttribute('role', 'menuitem')
    b.appendChild(ic(icon)); b.appendChild(el('span', 't', label))
    if (meta) b.appendChild(el('span', 'meta', meta))
    b.onclick = function () { closeMore(false); fn() }
    return b
  }
  function openMore() {
    var m = $('#moremenu'), c = chatInfo()
    if (!c) return
    m.textContent = ''
    var lg = selLog()
    if (lg) { m.appendChild(logTimes('info', lg)); m.appendChild(el('div', 'sep')) }
    // 음성 대화는 입력창 버튼으로 켠다. 이 접속에서 못 쓰면 버튼이 없으므로 여기서 이유를 알려 준다
    syncTalk()
    var why = talkWhy()
    if (why) m.appendChild(menuItem('conv', 'voice-wave', T('voiceChat'), T('unavailable'), function () { toast(why, true) }))
    var fv = lg ? logFav(lg) : teamFav(c)
    if (fv) m.appendChild(menuItem('favmi', 'star', fv.on ? T('removeFromFavorites') : T('addToFavorites'), '', function () { setFav(fv) }))
    m.appendChild(menuItem('rename', 'pencil', T('rename'), '', function () { var g = selLog(); if (g) askRenameLog(g); else askRename(c) }))
    var mv = lg ? logMove(lg) : chatMove(c)
    if (mv && canMove()) m.appendChild(menuItem('mvmi', 'folder', T('moveToProject'), projName(mv.projectId), function () { var g = selLog(); askMove(g ? logMove(g) : mv) }))
    m.appendChild(menuItem('rules', 'file', T('chatRules'), c.sessionRules ? T('on2') : '', openRules))
    if (window.RideSnippets) m.appendChild(menuItem('snips', 'bookmark', T('library'), T('promptsAndRules'), openStore))
    m.appendChild(el('div', 'sep'))
    m.appendChild(menuItem('end', 'x-circle', T('closeChat'), '', endSession))
    if (lg) m.appendChild(menuItem('end del', 'trash', T('deleteChat2'), '', function () { askDeleteLog(selLog() || lg) }))
    else if (canDeleteOrch(c)) m.appendChild(menuItem('end del', 'trash', T('deleteOrchestration'), '', function () { askDeleteOrch(c.thread, c.title) }))
    m.hidden = false
    $('#moreBtn').setAttribute('aria-expanded', 'true')
    var f = m.querySelector('.mi'); if (f) f.focus()
  }
  $('#moreBtn').onclick = function (e) { e.stopPropagation(); if ($('#moremenu').hidden) openMore(); else closeMore(true) }
  document.addEventListener('click', function (e) { if (!$('#moremenu').hidden && !$('#moremenu').contains(e.target)) closeMore(false) })
  document.addEventListener('keydown', function (e) {
    var m = $('#moremenu')
    if (m.hidden) return
    if (e.key === 'Escape') { e.stopPropagation(); closeMore(true); return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      var items = [].slice.call(m.querySelectorAll('.mi')), i = items.indexOf(document.activeElement)
      items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus(); e.preventDefault()
    }
  }, true)
  $('#stop').onclick = function () { if (st.sel) rpc('chat.stop', [st.sel]).catch(function (err) { toast(T('couldntStopIt2', { message: err.message }), true) }) }
  // 실행 중에는 비어 있어도 두 줄이다: 중단이 끼면 좁은 폰에서 안내 글이 잘리고, 중단을 보내기에서 멀리(왼쪽) 둘 수 있다.
  // 입력란: 비어 있으면 한 줄, 쓰기 시작하면 글이 위·버튼이 아래인 두 줄(.two), 네 줄이 넘으면 크게 쓰기 버튼(.tall).
  // 칸은 그대로 두고 클래스만 바꾸므로 커서와 키보드가 유지된다. 맨 아래를 보고 있었으면 높이가 바뀐 뒤에도 맨 아래를 맞춘다
  function growInput() {
    var t = $('#input'), f = $('#composer'), box = $('#msgs')
    var bottom = nearEnd()
    f.classList.toggle('two', !!t.value || !!st.mode || !$('#stop').hidden)
    t.style.height = 'auto'
    var cs = getComputedStyle(t), max = parseFloat(cs.maxHeight) || 170, full = t.scrollHeight
    t.style.height = Math.min(full + 3, max) + 'px'
    var tall = full > (parseFloat(cs.lineHeight) || 22.4) * 4.5 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom)
    f.classList.toggle('tall', tall)
    $('#bigBtn').hidden = !tall && !f.classList.contains('big')
    if (bottom) box.scrollTop = box.scrollHeight
  }
  // 크게 쓰기: 입력란이 채팅 화면을 덮는다. 고르던 자리는 그대로다
  function setBig(on) {
    var f = $('#composer'), t = $('#input'), b = $('#bigBtn')
    if (on === f.classList.contains('big')) return
    var a = t.selectionStart, z = t.selectionEnd
    f.classList.toggle('big', on)
    b.setAttribute('aria-pressed', on ? 'true' : 'false')
    b.setAttribute('aria-label', on ? T('collapseEditor') : T('expandEditor'))
    b.querySelector('use').setAttribute('href', on ? '#i-shrink' : '#i-expand')
    growInput()
    if (on) t.focus({ preventScroll: true })
    if (document.activeElement === t) t.setSelectionRange(a, z)
  }
  // 버튼을 눌러도 입력란이 초점을 잃어 키보드가 내려가지 않게 한다
  $('#bigBtn').addEventListener('mousedown', function (e) { e.preventDefault() })
  $('#bigBtn').onclick = function () { setBig(!$('#composer').classList.contains('big')) }
  // 첨부 메뉴와 올린 사진은 채팅 화면에 있으므로 크게 쓰는 중에 첨부를 누르면 먼저 작게 돌아간다
  $('#attachBtn').addEventListener('click', function () { setBig(false) }, true)
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && $('#composer').classList.contains('big') && !e.isComposing) { e.stopPropagation(); setBig(false) } }, true)
  $('#input').oninput = function () {
    growInput(); updateSend()
    clearTimeout(draftTimer)
    if (!st.draftOf) return
    if (!$('#input').value) keepDraft(st.draftOf, '')
    else draftTimer = setTimeout(saveDrafts, 400)
  }
  // "/" 명령 목록 (slash-client.ts의 /slash.js)
  var slash = RideSlash.init({ form: $('#composer'), input: $('#input'), rpc: rpc, chat: chatInfo, screen: openScreen, run: submitText, fill: reuseText })
  // 외부 키보드 Enter = 보내기 버튼과 같은 경로, 화면 키보드 Enter = 줄바꿈 (enter-client.ts)
  if (window.RideEnter) window.RideEnter.bind($('#input'), function () { $('#composer').onsubmit({ preventDefault: function () {} }) })

  // ── 음성 입력: 녹음 → 맥 Whisper 변환 (로직은 voice-client.ts의 /voice.js) ──
  var rec = null
  // submit: 변환된 글자가 들어오면 보내기 버튼과 같은 경로로 보낸다(설정 "말을 마치면 바로 보내기", 기본 켜짐)
  if (window.RideVoice) window.RideVoice.attach({ mic: $('#mic'), input: $('#input'), submit: function () { $('#composer').onsubmit({ preventDefault: function () {} }) }, chat: function () { return st.draftOf || null }, stray: addDraft })
  // 음성 대화 (코드는 conversation-client.ts의 /conversation.js): 입력창 끝의 #talk로 켠다
  if (window.RideConversation) RideConversation.init({ rpc: rpc, ws: function () { return st.ws }, reconnect: function () { st.retry = 0; connect() }, chat: chatInfo, confirm: confirmSheet, toast: toast, ic: ic, changed: updateSend })
  // ── 첨부: 업로드 로직은 attach-client.ts의 /attach.js. 이미지 만들기도 이 메뉴에서 켠다 ──
  var MODE_ITEMS = [
    { icon: 'imageplus', label: T('createImage2'), show: function () { var c = chatInfo(); return !!c && canGen(c.agent) }, on: genOn, fn: function () { setMode('image') } }
  ]
  var att = window.RideAttach ? window.RideAttach.attach({ btn: $('#attachBtn'), form: $('#composer'), chat: function () { return st.sel }, extras: MODE_ITEMS, note: function () { var c = chatInfo(); if (!c) return ''; var a = (st.agents || []).filter(function (x) { return x.agent === c.agent })[0]; return (a ? a.image : IMG_DEFAULT[c.agent]) === 'path' ? T('cantViewImagesDirectlyUploads', { n: agentInfo(c.agent).n }) : '' }, toast: toast, onChange: updateSend }) : null
  if (!att) $('#attachBtn').hidden = true

  // ── 권한 요청: 승인은 데스크톱의 기존 중개기가 처리한다. 폰에서는 "이번만 허용"과 "거부"만 ──
  var RISKY = /\brm\s+-\w*[rf]|--force|\bgit\s+push\b|\bsudo\b|\bmkfs|\bdd\s+if=|drop\s+(table|database)|reset\s+--hard|chmod\s+-R|chown\s+-R|\|\s*(ba|z)?sh\b|>\s*\/dev\/|\bkill(all)?\s+-9|\bshutdown\b|\breboot\b|\btruncate\b/i
  // 카드를 띄울지가 아니라 보이는 모양만 정한다: 에이전트가 부른 승인과 되돌리기 어려운 명령은 빨간 표시
  function isRisky(p) { return !!p.approval || RISKY.test(String(p.summary || '')) }
  var shownPerm = null
  // 승인 바를 누르면 승인 탭으로 간다 (시간 초과 안내 바도 같이 닫힌다)
  $('#permbar').onclick = function () { st.gone = []; if (st.sel) goBack(); showTab('perms'); st.permNote = ''; loadHistory() }

  // 알림을 탭해 열렸을 때: 승인 탭으로 간다. 대기 건이 있으면 첫 카드를 강조하고, 없으면 내역 맨 위에서 이미 처리됐음을 알려 준다
  function pushOpenNow() {
    var f = st.permFrom
    st.permFrom = null
    if (f && moved()) { tapDone('held'); return }
    if (f && !f.id) { askNotice('', true).then(function (r) { if (moved()) return tapDone('held'); if (r) openPermRoom(r); else openPermTab() }); return }
    if (f) openPermRoom(f); else openPermTab()
  }
  // 승인을 부른 대화를 열고, 아직 대기 중이면 그 위에 카드를 띄운다
  function openPermRoom(f) { st.permHidden = false; openFromNotice(f); renderPerms() }
  function openPermTab() {
    tapDone('perms')
    if (st.sel) goBack()
    showTab('perms')
    st.hl = st.perms.length ? st.perms[0].id : null
    st.permHidden = false
    if (st.perms.length) { st.permNote = ''; renderPermTab(); loadHistory(); return }
    Promise.all([
      fetch('/api/push/pending', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null }).catch(function () { return null }),
      loadHistory()
    ]).then(function (res) {
      var j = res[0]
      st.permNote = j && j.test && window.RidePush ? T('noApprovalRequestsWaitingThe') : T('alreadyHandledSeeTheResult')
      st.hl = !(j && j.test) && st.ph.length ? st.ph[0].id : null
      st.permSig = ''
      renderPermTab()
      setTimeout(function () { st.hl = null; st.permNote = ''; renderPermTab() }, 12000)
    })
  }
  function pushOpenRequest(from) {
    st.permFrom = from || null
    st.pushOpen = true
    if (st.ws && st.ws.readyState === 1) refreshAll()
    else if (!st.ws || st.ws.readyState > 1) { st.retry = 0; connect() }
  }
  // 'ride:'로 시작하는 이름은 아이폰 앱이 보내는 것이다 (open-perm, open-chat, open-peer). 앱은 한 번 누를 때 두 이름을 잇달아 보내므로 뒤의 것은 넘긴다
  function onTap(name, fn) {
    var last = ''
    ;['maero:', 'ride:'].forEach(function (p) {
      document.addEventListener(p + name, function (e) {
        var other = last && last !== p
        last = p
        setTimeout(function () { last = '' }, 0)
        if (!other) fn(e)
      })
    })
  }
  onTap('open-perm', function (e) {
    var n = e.detail || null
    if (typeof n === 'string') n = { id: n, thread: '' }
    if (!tapCame(e, 'perm', n || '')) return
    // 아는 대화면 바로 열고, 대기 중인 승인은 다시 읽는 대로 그 위에 뜬다
    if (n && st.ws && st.ws.readyState === 1 && !LK.locked() && noticeRoom(n)) { openPermRoom(n); refreshAll(); return }
    pushOpenRequest(n)
  })
  // ── 세션 상태 알림: 푸시로만 온다(앱 안 토스트 없음). 끝났는데 아직 열지 않은 대화는 목록에 "안 읽음"으로 보인다.
  // 알림을 누르면 그 대화로 (여러 개를 묶은 알림은 안 읽은 대화가 있는 목록으로) ──
  function setUnread(ids) {
    ids = Array.isArray(ids) ? ids : []
    if (ids.join() === (st.unread || []).join()) return
    st.unread = ids
    renderList()
    renderChats()
  }
  function unread(id) { return !!id && st.sel !== id && (st.unread || []).indexOf(id) >= 0 }
  function unreadTag() { var u = el('span', 'unr'); u.appendChild(el('i')); u.appendChild(el('span', '', T('unread2'))); return u }
  // 대화를 덮고 있는 시트·뷰어를 치운다. 글을 고치던 시트(규칙·기본 프롬프트 등)는 잃지 않게 그대로 둔다
  document.addEventListener('input', function (e) { var s = e.target && e.target.closest ? e.target.closest('.sheet') : null; if (s) s.classList.add('edited') })
  function clearOverlays() {
    closeMore(false)
    closeModelSheet()
    closeQueueSheet()
    ;['#setsheet', '#newsheet', '#rulesheet'].forEach(function (q) { var b = $(q); if (!b.hidden && !b.querySelector('.edited')) { if (q === '#rulesheet') RideRules.closed(); b.hidden = true; b.textContent = '' } })
    if (window.RideViewer && RideViewer.isOpen()) RideViewer.close()
    if (window.RideArtifacts && RideArtifacts.isOpen()) RideArtifacts.close()
  }
  // ── 알림을 누른 뒤 ──
  // 사용자가 마지막으로 화면을 만진 때와 앱이 앞으로 온 때: 이미 다른 일을 시작했으면 뒤늦게 끌고 가지 않는다 (잠금을 푸는 누름은 세지 않는다)
  st.touchAt = 0
  st.frontAt = st.reqAt = Date.now()
  ;['pointerdown', 'keydown'].forEach(function (t) { document.addEventListener(t, function () { if (!LK.locked() && !$('#app').hidden) st.touchAt = Date.now() }, true) })
  document.addEventListener('visibilitychange', function () { if (!document.hidden) st.frontAt = Date.now() })
  function moved() { return st.touchAt > st.reqAt }
  // 누름 하나를 받는다. 옮기면 안 되면 false. shown이 앱이 앞으로 온 뒤면 앱을 쓰다가 막 뜬 알림을 누른 것이다
  function tapCame(e, what, n) {
    var now = Date.now(), id = typeof n === 'string' ? n : n.id, via = e.via || 'signal'
    // 주소로 이미 받은 누름이 캐시로 또 왔다
    if (via === 'cache' && st.urlTap && st.urlTap.key === what + id && now - st.urlTap.at < 20000) return false
    st.missed = null
    st.tap = { kind: what === 'perm' ? 'perm' : id ? 'chat' : n.late ? 'late' : 'many', via: via, at: e.at || now }
    st.reqAt = now
    if (e.shown && e.shown < st.frontAt && st.touchAt > st.frontAt && now - st.frontAt < 15000) { tapDone('held'); if (id) offerNotice(n); return false }
    return true
  }
  function tapDone(result) { var t = st.tap; st.tap = null; if (t) noteTap(t.kind, t.via, result, t.at) }
  // 옮기지 않고 단추만 띄운다
  function offerNotice(n) {
    var room = noticeRoom(n), c = st.chats.filter(function (c) { return c.id === room })[0]
    toast(c && c.title ? T('noticeChat', { v: c.title }) : T('noticeChatNew'), false, 10000, { label: T('noticeOpen'), fn: function () { openFromNotice(n) } })
  }
  // 신호 없이 돌아왔다 (push-client.ts의 missed). 알림이 사라졌고 그 대화를 아직 안 읽었을 때만 단추를 띄운다
  document.addEventListener('maero:missed', function (e) {
    var n = e.detail
    noteTap(n.id ? 'chat' : n.late ? 'late' : 'many', 'none', n.there ? 'there' : 'gone', n.at)
    if (!n.there && n.id) offerMissed(n)
  })
  function offerMissed(n) {
    st.missed = n
    // 잠겼거나 연결이 끊겼으면 다시 읽을 때(refreshAll) 이어서 한다
    if (LK.locked()) return
    rpc('session.unread').then(function (ids) {
      if (st.missed !== n) return
      st.missed = null
      setUnread(ids)
      if (unread(n.id)) offerNotice(n)
    }).catch(function () {})
  }
  // 적어 둔 대화를 연다. 기다리는 사이 사용자가 다른 일을 시작했으면 단추만 띄운다
  function takeNotice() {
    if (st.chatReq === undefined || LK.locked()) return
    var n = st.chatReq
    st.chatReq = undefined
    if (moved()) { tapDone('held'); if (n && n.id !== '') offerNotice(n); return }
    openFromNotice(n)
  }
  // 알림이 가리킨 대화. n은 id이거나 { id, thread(기록 id), late(어느 대화인지 모름) }
  var finding = ''
  function openFromNotice(n) {
    // 잠겨 있으면 풀린 뒤에 연다
    if (LK.locked()) { st.chatReq = n; return }
    var id = typeof n === 'string' ? n : n.id, th = typeof n === 'string' ? '' : n.thread
    clearOverlays()
    var live = noticeRoom(n)
    if (live) { tapDone(st.sel === live ? 'same' : 'opened'); if (st.sel !== live) openChat(live); return }
    if (st.sel) goBack()
    showTab('chats')
    if (!id && !n.late) { tapDone('list'); return }
    // 닫혔거나 맥이 다시 켜져 id가 바뀌었다: 기록으로 다시 연다. 기록 id를 모르면(아이폰 앱, 맥에 닿지 못한 알림) 맥에 묻는다
    var key = id + '|' + th
    if (finding === key) return
    finding = key
    var tab = st.tab
    ;(th ? Promise.resolve({ id: id, thread: th }) : askNotice(id)).then(function (f) {
      if (!f) { tapDone(id ? 'missing' : 'list'); if (id) toast(T('thatChatIsAlreadyClosed')); return }
      var now = noticeRoom(f)
      return (now ? Promise.resolve(now) : f.thread ? peerRoom(f.thread) : Promise.resolve('')).then(function (room) {
        if (!room) { tapDone('missing'); toast(T('thatChatIsAlreadyClosed')); return }
        // 찾는 사이 잠겼거나 사용자가 다른 곳으로 갔으면 끌고 가지 않는다
        if (LK.locked()) { st.chatReq = { id: room, thread: f.thread || '' }; return }
        if (!st.sel && st.tab === tab) { tapDone('opened'); openChat(room) } else tapDone('held')
      })
    }).catch(function (e) {
      // 찾는 사이 연결이 끊겼다: 다시 붙으면 이어서 연다
      if (e && e.code === 'net' && !st.sel && st.tab === tab) { st.chatReq = n; return }
      tapDone('failed')
      toast(T('couldntOpenIt', { message: e.message }), true)
    }).then(function () { finding = '' })
  }
  function noticeRoom(n) {
    var id = typeof n === 'string' ? n : n.id, th = typeof n === 'string' ? '' : n.thread
    var c = st.chats.filter(function (c) { return id && c.id === id })[0] || st.chats.filter(function (c) { return th && c.thread === th })[0]
    return c ? c.id : ''
  }
  // 맥이 마지막으로 보낸 알림에서 찾는다. id를 모르면 알림이 한 대화의 것일 때만. perm: 승인을 부른 대화
  function askNotice(id, perm) {
    return fetch('/api/push/pending', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null }).catch(function () { return null }).then(function (j) {
      var ns = perm ? [] : (j && j.session && j.session.notes) || []
      if (j && j.from && (perm || id)) ns = ns.concat(j.from)
      var x = id ? ns.filter(function (n) { return n.chatId === id })[0] : ns.length === 1 ? ns[0] : null
      return x ? { id: x.chatId, thread: x.thread || '' } : null
    })
  }
  onTap('open-chat', function (e) {
    var id = e.detail || ''
    if (!tapCame(e, 'chat', id)) return
    // 여러 대화를 묶은 알림: 받을 것이 없으니 바로 목록으로
    if (!id && !$('#app').hidden && !LK.locked()) { openFromNotice(''); return }
    // 아는 대화면 목록을 다시 받기 전에 바로 연다
    if (st.ws && st.ws.readyState === 1 && noticeRoom(id)) { openFromNotice(id); return }
    st.chatReq = id
    if ($('#app').hidden) return // 아직 켜지는 중: 처음 연결되면 연다
    if (st.ws && st.ws.readyState === 1) refreshAll()
    else if (!st.ws || st.ws.readyState > 1) { st.retry = 0; connect() }
  })
  function urlTap(what, n) { tapCame({ via: 'url' }, what, n); st.urlTap = { key: what + (typeof n === 'string' ? n : n.id), at: Date.now() } }
  ;(function () {
    var m = /[?&]chat=([\w-]{1,80})(&|$)/.exec(location.search)
    var th = /[?&]thread=([0-9a-f-]{36})(&|$)/i.exec(location.search)
    if (m || /[?&]from=sess\b/.test(location.search)) { st.chatReq = m ? (th ? { id: m[1], thread: th[1] } : m[1]) : /[?&]late=1\b/.test(location.search) ? { id: '', thread: '', late: true } : ''; urlTap('chat', st.chatReq); try { history.replaceState(null, '', location.pathname) } catch (_) {} }
  })()
  // ── 아이폰 앱이 여는 화면: ride:open-peer {open: chat|new|approvals, peer: 기록 id} (위젯과 단축어) ──
  function peerRoom(id) {
    var live = id ? st.chats.filter(function (c) { return (c.thread || c.id) === id })[0] : st.chats.filter(function (c) { return c.role === 'orchestrator' && !c.parentId })[0] || st.chats.filter(function (c) { return !c.parentId })[0]
    if (live) return Promise.resolve(live.id)
    if (!id) return Promise.resolve('')
    var orch = past.list.some(function (p) { return p.id === id })
    return rpc(orch ? 'history.open' : 'chats.open', [id]).then(function (r) {
      return rpc('chat.list').then(function (l) { st.chats = l; return orch ? r.chatId : r.info.id })
    })
  }
  function openPeer(q) {
    // 잠겨 있으면 풀린 뒤에 연다
    if (LK.locked()) { st.openReq = q; return }
    if (q.open === 'approvals') return pushOpenRequest()
    clearOverlays()
    if (q.open === 'new') { if (st.sel) goBack(); showTab('chats'); openNew(); return }
    peerRoom(q.peer).then(function (id) {
      if (LK.locked()) { st.openReq = q; return }
      if (!id) { if (st.sel) goBack(); showTab('chats'); return }
      if (st.sel !== id) openChat(id)
      $('#input').focus()
    }, function (e) { toast(T('couldntOpenIt', { message: e.message }), true) })
  }
  document.addEventListener('ride:open-peer', function (e) {
    var q = e.detail || {}
    if (['chat', 'new', 'approvals'].indexOf(q.open) < 0) return
    st.openReq = { open: q.open, peer: String(q.peer || '') }
    if ($('#app').hidden) return // 아직 켜지는 중: 처음 연결되면 연다
    if (st.ws && st.ws.readyState === 1) refreshAll()
    else if (!st.ws || st.ws.readyState > 1) { st.retry = 0; connect() }
  })
  if (/[?&]from=push\b/.test(location.search)) {
    st.pushOpen = true
    var of = /[?&]of=([\w-]{1,80})(&|$)/.exec(location.search), ofTh = /[?&]thread=([0-9a-f-]{36})(&|$)/i.exec(location.search)
    st.permFrom = of ? { id: of[1], thread: ofTh ? ofTh[1] : '' } : /[?&]late=1\b/.test(location.search) ? { id: '', thread: '', late: true } : null
    urlTap('perm', st.permFrom || '')
    try { history.replaceState(null, '', location.pathname) } catch (_) {}
  }
  var AP_HEAD = { payment: T('approveThisPayment'), send: T('approveSending'), delete: T('approveDeletion'), publish: T('approvePosting'), other: T('approveThisAction') }
  function permHeading(p, risky) {
    if (p.approval) return AP_HEAD[p.approval.kind] || AP_HEAD.other
    if (permGroup(p).length > 1) return T('allowActions', { n: permGroup(p).length })
    return p.headline ? String(p.headline) : risky ? T('thisActionMayBeRisky') : T('allowThisAction')
  }
  function holdLabel() { return T('holdToAllowOnce') }
  // 카드·시트의 바닥: 남은 시간(있으면) + 버튼. RidePerm.detail이 만든 타이머 줄을 버튼 바로 위로 옮긴다
  function permFoot(detail, row, cls) {
    var f = el('div', 'pfoot' + (cls || ''))
    var t = detail && detail.querySelector('.systimer')
    if (t) f.appendChild(t)
    f.appendChild(row)
    return f
  }
  function answerPerm(p, btns, v) {
    btns.forEach(function (b) { b.disabled = true })
    st.answered = st.answered || {}
    st.answered[p.id] = 1
    // 위험한 승인은 앱 잠금을 켠 폰이면 매번 Face ID로 확인한 증명을 붙인다
    LK.prove('perm:' + p.id + ':' + v, v !== 'deny' && !!p.proof, function (proof) { return rpc('perm.respond', proof ? [p.id, v, proof] : [p.id, v]) }).catch(function (err) { delete st.answered[p.id]; btns.forEach(function (b) { b.disabled = false }); toast(T('couldntRespond', { message: err.message }), true) })
  }

  // ── 승인 탭: 대기 중 카드 + 최근 처리 내역 (비밀값·입력한 텍스트는 서버가 내역에 넣지 않는다) ──
  var KIND = { mode: { n: T('approvalModeChange'), i: 'shield-check' }, rules: { n: T('absoluteRulesChange'), i: 'list' }, settings: { n: T('systemSettingsChange'), i: 'settings' }, auth: { n: T('authenticationPrompt'), i: 'key' }, tool: { n: T('toolPermission'), i: 'worker' }, approval: { n: T('paymentOrSendingApproval'), i: 'shield-alert' } }
  var RES = { allow: { t: T('allowed'), c: 'ok', i: 'check-circle' }, deny: { t: T('denied'), c: 'hit', i: 'x-circle' }, timeout: { t: T('deniedTimedOut'), c: 'warn', i: 'clock-circle' } }
  var CHAN = { phone: T('onPhone'), desktop: T('onTheMac'), system: T('automatic') }
  // 카드 없이 통과한 기록
  var AUTO = { tier: T('passedAutomatically'), trash: T('movedToTrash'), time: T('passedUnderTimedAllowance'), list: T('passedBecauseItWasOn'), login: T('passedUnderSignInApproval'), made: T('passedBecauseTheAgentMade'), mode: T('passedByMode') }
  function resText(e) { return e.kind === 'mode' || e.kind === 'rules' ? T('changedWord') : (e.auto && AUTO[e.auto]) || (RES[e.result] || RES.deny).t }
  function pad2(n) { return (n < 10 ? '0' : '') + n }
  function fmtAt(ts) {
    var d = new Date(ts), n = new Date()
    var hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes())
    if (d.toDateString() === n.toDateString()) return T('today', { hm: hm })
    return (d.getFullYear() === n.getFullYear() ? '' : d.getFullYear() + '/') + (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm
  }
  function permSec(title, n) {
    var h = el('h2', 'sec', title)
    if (n) h.appendChild(el('span', 'cnt2', String(n)))
    return h
  }
  // 일반 도구 카드의 본문: 하려는 일(사람 말)과 내용. 도구 이름과 원문은 접어 두고 한 번 누르면 보인다
  function rawBox(text) {
    var raw = el('details', 'raw'), pre = el('pre', '', text)
    pre.tabIndex = 0
    raw.appendChild(el('summary', '', T('viewOriginal'))); raw.appendChild(pre)
    return raw
  }
  function toolBody(p, box, ps) {
    if (p.headline) {
      var wrap = el('div', 'tbody')
      if (ps.length > 1) {
        var ul = el('ul', 'glist')
        ps.forEach(function (q) { var li = el('li'); li.appendChild(el('span', '', String(q.headline || q.tool))); li.appendChild(el('small', '', whoNow(q, q.chatTitle))); ul.appendChild(li) })
        wrap.appendChild(ul)
      } else if (p.agentNote) {
        var an = el('p', 'anote'); an.appendChild(el('b', '', T('agentsDescription'))); an.appendChild(document.createTextNode(String(p.agentNote))); wrap.appendChild(an)
      }
      var more = el('details', 'raw'); more.open = isRisky(p)
      more.appendChild(el('summary', '', T('details')))
      ps.forEach(function (q) { var pr = el('pre', '', (q.tool === 'Bash' ? '' : String(q.tool) + '\n') + String(q.summary || '')); pr.tabIndex = 0; more.appendChild(pr) })
      wrap.appendChild(more); box.appendChild(wrap)
      return wrap
    }
    var v = window.RidePermSum ? RidePermSum.card(String(p.tool), String(p.summary || '')) : { name: String(p.tool), text: String(p.summary || ''), raw: '' }
    var tn = el('span', 'tool-name'), pre = el('pre', '', v.text)
    tn.appendChild(ic('worker')); tn.appendChild(el('span', '', v.name))
    pre.tabIndex = 0
    box.appendChild(tn); box.appendChild(pre)
    if (v.raw) box.appendChild(rawBox(v.raw))
    return pre
  }
  function permCard(p) {
    var sys = !!(p.approval && window.RidePerm)
    var risky = isRisky(p)
    var c = el('section', 'pcard' + (risky ? ' danger' : '') + (st.hl === p.id ? ' hl' : ''))
    c.setAttribute('aria-label', permHeading(p, risky))
    var hd = el('div', 'hd')
    var mk = el('span', 'mark')
    mk.appendChild(ic(risky ? 'shield-alert' : 'lock'))
    hd.appendChild(mk)
    var tt = el('div')
    tt.appendChild(el('h3', '', permHeading(p, risky)))
    if (sys || permGroup(p).length < 2) tt.appendChild(el('div', 'who2', whoNow(p, p.chatTitle)))
    hd.appendChild(tt)
    c.appendChild(hd)
    var no = el('button', 'btn deny', T('deny')), yes = el('button', 'btn once ' + (risky ? 'danger' : 'primary'), T('allowOnce')), dt = null
    no.type = yes.type = 'button'
    if (sys) c.appendChild(dt = RidePerm.detail(p, function () { no.disabled = yes.disabled = true }, 'tab'))
    else {
      toolBody(p, c, permGroup(p))
      if (risky) {
        var w = el('div', 'warnbox')
        w.appendChild(ic('alert'))
        w.appendChild(el('span', '', T('thisIncludesCommandsThatAre')))
        c.appendChild(w)
      }
    }
    var row = el('div', 'acts')
    var ps = sys ? [p] : permGroup(p)
    no.onclick = function () { answerGroup(ps, [no, yes], 'deny') }
    if (sys) RidePerm.hold(yes, 1200, holdLabel(), function () { answerPerm(p, [no, yes], 'once') })
    else yes.onclick = function () { answerGroup(ps, [no, yes], 'once') }
    row.appendChild(no); row.appendChild(yes)
    c.appendChild(permFoot(dt, row))
    return c
  }
  function histDetail(e) {
    var box = el('div', 'hdet')
    var dl = el('dl', 'sysrows')
    function r(k, v, dim) { if (v === undefined || v === null || v === '') return; dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', dim ? 'dim' : '', String(v))) }
    var k = KIND[e.kind] || KIND.tool, rs = RES[e.result] || RES.deny
    var sm = permSummary(e)
    r(T('type'), k.n)
    r(T('target'), sm.text)
    r(T('app'), e.app); r(T('pane'), e.pane); r(T('action'), e.action); r(T('element'), e.element); r(T('appAskingToAuthenticate'), e.targetApp)
    r(T('requestedBy'), e.requester || e.chatTitle)
    if (e.requester) r(T('chatWord'), e.chatTitle)
    r(T('reason'), e.reason)
    r(T('result2'), resText(e))
    r(T('handled'), CHAN[e.channel] || '')
    if (e.kind !== 'mode' && e.kind !== 'rules') r(T('requestedAt'), fmtAt(e.requestedAt))
    r(T('handledAt'), fmtAt(e.at))
    box.appendChild(dl)
    var rawText = (e.kind === 'tool' && e.tool && sm.tool !== e.tool ? e.tool + (sm.raw ? '\n' : '') : '') + sm.raw
    if (rawText) box.appendChild(rawBox(rawText))
    if (e.danger) {
      var wb = el('div', 'warnbox soft')
      wb.appendChild(ic('alert'))
      wb.appendChild(el('span', '', T('thisRequestWasMarkedAs')))
      box.appendChild(wb)
    }
    if (e.result === 'timeout') {
      var n = el('div', 'note')
      n.appendChild(ic('clock-circle'))
      n.appendChild(el('span', '', T('deniedAutomaticallyBecauseNoOne')))
      box.appendChild(n)
    }
    return box
  }
  // 일반 도구 내역 대상("도구: {JSON}")을 사람이 읽는 한 줄로 (permsum-client.ts의 RidePermSum)
  function permSummary(e) {
    if (e.kind === 'tool' && window.RidePermSum) return window.RidePermSum.summarize(String(e.target || ''))
    return { tool: '', text: String(e.target || ''), raw: '' }
  }
  function sm0(e) { var x = permSummary(e); return x.tool ? x.tool : '' }
  function histItem(e) {
    var k = KIND[e.kind] || KIND.tool, rs = RES[e.result] || RES.deny
    var open = !!st.expanded[e.id]
    var w = el('div', 'hitem' + (st.hl === e.id ? ' hl' : ''))
    var b = el('button', 'row')
    b.type = 'button'
    b.setAttribute('aria-expanded', open ? 'true' : 'false')
    var mk = el('span', 'mark')
    mk.appendChild(ic(k.i))
    b.appendChild(mk)
    var tx = el('span', 'tx')
    tx.appendChild(el('span', 't', sm0(e) || k.n))
    var sm = permSummary(e)
    tx.appendChild(el('span', 'tg', sm.text))
    var m = el('span', 'm')
    var tg = el('span', 'tag ' + rs.c)
    tg.appendChild(ic(rs.i))
    tg.appendChild(el('span', '', resText(e)))
    m.appendChild(tg)
    m.appendChild(el('span', '', (CHAN[e.channel] || '') + ' · ' + fmtAt(e.at)))
    tx.appendChild(m)
    b.appendChild(tx)
    var go = ic('chevron-right', 'go')
    b.appendChild(go)
    b.onclick = function () { if (st.expanded[e.id]) delete st.expanded[e.id]; else st.expanded[e.id] = 1; renderPermTab() }
    w.appendChild(b)
    if (open) w.appendChild(histDetail(e))
    return w
  }
  function renderPermTab() {
    var n = st.perms.length
    $('#permsSub').textContent = n ? T('waiting4', { n: n }) : T('noRequestsWaiting')
    var visible = st.tab === 'perms' && !st.sel
    if (!visible) { st.permSig = ''; if (window.RidePerm) RidePerm.stopTimer('tab'); return }
    var sig = [n ? st.perms.map(function (p) { return p.id }).join(',') : '-', st.ph.map(function (e) { return e.id + e.result }).join(','), Object.keys(st.expanded).join(','), st.histAll, st.phLoaded, st.phErr, st.hl, st.permNote].join('|')
    if (sig === st.permSig) return
    st.permSig = sig
    var box = $('#permsPane')
    var keep = box.scrollTop
    if (window.RidePerm) RidePerm.stopTimer('tab')
    box.textContent = ''
    if (st.permNote) {
      var pn = el('div', 'pnote')
      pn.appendChild(ic('info'))
      pn.appendChild(el('span', '', st.permNote))
      box.appendChild(pn)
    }
    if (MODE.of(null)) {
      var by = MODE.of(null) === 'bypass', mn = el('div', by ? 'pnote apm-note bad' : 'pnote apm-note'), mb0 = el('button', '', T('change'))
      mn.appendChild(ic(by ? 'shield-alert' : 'shield-check'))
      mn.appendChild(el('span', '', T('defaultModeIs', { mode: MODE.name(null) })))
      mb0.id = 'permMode'; mb0.type = 'button'; mb0.setAttribute('aria-label', T('changeDefaultMode')); mb0.onclick = function () { openSettings('mode') }
      mn.appendChild(mb0)
      box.appendChild(mn)
    }
    box.appendChild(permSec(T('waiting'), n))
    if (!n) {
      var none = el('div', 'pnone')
      none.appendChild(ic('check-circle'))
      none.appendChild(el('span', '', T('nothingToApproveRightNow')))
      box.appendChild(none)
    } else permLeads().forEach(function (p) { box.appendChild(permCard(p)) })
    box.appendChild(permSec(T('recentHistory')))
    if (st.phErr && !st.ph.length) {
      var er = el('div', 'pnote bad')
      er.appendChild(ic('alert'))
      er.appendChild(el('span', '', T('couldntLoadTheHistory')))
      var rb = el('button', '', T('reload2')); rb.type = 'button'; rb.onclick = loadHistory
      er.appendChild(rb)
      box.appendChild(er)
    } else if (!st.ph.length) {
      box.appendChild(emptyBox('empty-approvals', st.phLoaded ? T('noApprovalsHandledYet') : T('loadingHistory'), st.phLoaded ? T('theLast50RequestsThat') : ''))
    } else {
      var g = el('div', 'group')
      // 자동 등급으로 지나간 일은 훨씬 많아 접어 둔다: 사람이 답한 기록이 밀려나지 않게
      var byTier = st.ph.filter(function (e) { return e.auto === 'tier' || e.auto === 'mode' }), ph = st.ph.filter(function (e) { return e.auto !== 'tier' && e.auto !== 'mode' })
      var lim = st.histAll ? ph.length : Math.min(10, ph.length)
      ph.slice(0, lim).forEach(function (e) { g.appendChild(histItem(e)) })
      if (ph.length) box.appendChild(g)
      if (ph.length > lim) {
        var mb = el('button', 'btn more', T('showEarlier', { v: ph.length - lim })); mb.type = 'button'
        mb.onclick = function () { st.histAll = true; st.permSig = ''; renderPermTab() }
        box.appendChild(mb)
      } else if (ph.length) box.appendChild(el('p', 'hend', T('lastKeeps50YouAnswered', { n: ph.length })))
      if (byTier.length) {
        var td = el('details', 'set-more'), ts = el('summary'), tg = el('div', 'group')
        ts.appendChild(ic('chevron-right')); ts.appendChild(el('span', '', T('automaticWork', { n: byTier.length })))
        td.open = !!st.tierOpen || byTier.some(function (e) { return e.id === st.hl })
        td.ontoggle = function () { st.tierOpen = td.open }
        byTier.forEach(function (e) { tg.appendChild(histItem(e)) })
        td.appendChild(ts); td.appendChild(tg)
        box.appendChild(td)
      }
    }
    box.scrollTop = keep
    var hit = box.querySelector('.hl')
    if (hit && st.hlScrolled !== st.hl) { st.hlScrolled = st.hl; hit.scrollIntoView({ block: 'nearest' }) }
  }
  function renderPerms() {
    var box = $('#perms')
    var tabBadge = $('#tab-perms .badge')
    if (tabBadge) tabBadge.remove()
    if (st.perms.length) { var bg = el('span', 'badge', String(st.perms.length)); bg.setAttribute('aria-label', T('waiting4', { n: st.perms.length })); $('#tab-perms').appendChild(bg) }
    document.title = (st.perms.length ? '(' + st.perms.length + ') ' : '') + '__APP_NAME__'
    var bar = $('#permbar')
    var showGone = !st.perms.length && st.gone.length
    // 채팅 목록에는 승인 대기 묶음이 맨 위에 있으므로 띠를 겹쳐 두지 않는다 (시간 초과 안내는 보인다)
    bar.hidden = (!st.perms.length && !showGone) || (!st.sel && (st.tab === 'perms' || (st.tab === 'chats' && !showGone && !picking)))
    bar.classList.toggle('gone', !!showGone)
    $('#app').classList.toggle('has-permbar', !bar.hidden)
    if (showGone) {
      bar.textContent = ''
      bar.appendChild(ic('alert'))
      bar.appendChild(el('span', 't', T('deniedTimedOut2', { v: String(st.gone[st.gone.length - 1].title || T('approvalRequest')) })))
      bar.appendChild(el('span', 'n', String(st.gone.length)))
      bar.setAttribute('aria-label', T('approvalDeniedAfterTimingOut', { n: st.gone.length }))
    } else if (st.perms.length) {
      bar.textContent = ''
      bar.appendChild(ic('shield-alert'))
      bar.appendChild(el('span', 't', T('approval', { n: st.perms.length })))
      var see = el('span', 'go', T('view2')); see.appendChild(ic('chevron-right')); bar.appendChild(see)
      bar.setAttribute('aria-label', T('approvalTapToView', { n: st.perms.length }))
    }
    if (st.tab === 'chats' && !st.sel) renderList()
    renderPermTab()
    // 승인 탭에서는 카드가 이미 보이므로 시트를 따로 띄우지 않는다
    var closed = !st.perms.length || st.permHidden || (st.tab === 'perms' && !st.sel && !LK.locked())
    $('#app').inert = !closed || LK.locked()
    LK.paint()
    if (closed) { box.hidden = true; box.textContent = ''; shownPerm = null; if (window.RidePerm) RidePerm.stopTimer('sheet'); if (!st.perms.length) { st.permHidden = false; if (window.RidePush) RidePush.clear() } return }
    var p = st.perms[0]
    var sys = !!(p.approval && window.RidePerm)
    var risky = isRisky(p)
    if (window.RidePerm) RidePerm.stopTimer('sheet')
    box.textContent = ''
    box.hidden = false
    var sh = el('div', 'sheet' + (risky ? ' danger' : '') + (sys ? ' sys' : ''))
    sh.tabIndex = -1 // 열리면 시트 자체에 초점: 버튼에 초점을 주면 긴 내용의 맨 위(제목·금액)가 밀려 올라간다
    sh.setAttribute('role', 'alertdialog')
    sh.setAttribute('aria-modal', 'true')
    sh.setAttribute('aria-labelledby', 'permT')
    sh.setAttribute('aria-describedby', 'permS')
    sh.appendChild(el('div', 'grab'))
    var hd = el('div', 'hd')
    var mk = el('span', 'mark')
    mk.appendChild(ic(risky ? 'shield-alert' : 'lock'))
    hd.appendChild(mk)
    var tt = el('div')
    var h2 = el('h2', '', permHeading(p, risky))
    h2.id = 'permT'
    tt.appendChild(h2)
    tt.appendChild(el('div', 'who2', whoNow(p, p.chatTitle)))
    hd.appendChild(tt)
    if (permLeads().length > 1) hd.appendChild(el('span', 'cnt', '1 / ' + permLeads().length))
    var cl = el('button', 'icon-btn close'); cl.type = 'button'; cl.setAttribute('aria-label', T('viewLaterTheApprovalBar')); cl.appendChild(ic('x'))
    cl.onclick = function () { st.permHidden = true; renderPerms(); if (!bar.hidden) bar.focus() }
    hd.appendChild(cl)
    sh.appendChild(hd)
    var expired = function () { no.disabled = yes.disabled = true }
    var dt = null
    if (sys) {
      dt = RidePerm.detail(p, expired)
      dt.id = 'permS'
      sh.appendChild(dt)
    } else toolBody(p, sh, permGroup(p)).id = 'permS'
    if (risky && !sys) {
      var w = el('div', 'warnbox')
      w.appendChild(ic('alert'))
      w.appendChild(el('span', '', T('thisIncludesCommandsThatAre')))
      sh.appendChild(w)
    }
    var row = el('div', 'acts')
    var no = el('button', 'btn deny', T('deny'))
    no.type = 'button'
    var yes = el('button', 'btn once ' + (risky ? 'danger' : 'primary'), T('allowOnce'))
    yes.type = 'button'
    var ps = sys ? [p] : permGroup(p)
    function answer(v) { answerGroup(ps, [no, yes], v) }
    no.onclick = function () { answer('deny') }
    if (sys) RidePerm.hold(yes, 1200, holdLabel(), function () { answer('once') })
    else yes.onclick = function () { answer('once') }
    row.appendChild(no); row.appendChild(yes)
    sh.appendChild(permFoot(dt, row, ' sticky'))
    box.appendChild(sh)
    if (shownPerm !== p.id) { shownPerm = p.id; sh.focus({ preventScroll: true }) }
  }

  // ── 당겨서 새로고침 ──
  function pullable(box) {
    var y0 = 0, d = 0, on = false, ptr = $('#ptr')
    function set(v) { ptr.style.setProperty('--pull', v); ptr.classList.toggle('on', v > 8) }
    box.addEventListener('touchstart', function (e) { if (box.scrollTop <= 0 && e.touches.length === 1) { y0 = e.touches[0].clientY; on = true; d = 0 } }, { passive: true })
    box.addEventListener('touchmove', function (e) {
      if (!on) return
      d = e.touches[0].clientY - y0
      if (d > 0 && box.scrollTop <= 0) set(Math.min(d * 0.6, 90)); else set(0)
    }, { passive: true })
    function end() {
      if (!on) return
      on = false
      if (d * 0.6 >= 60 && st.conn === 'on') {
        ptr.classList.add('busy'); set(60)
        var t0 = Date.now()
        refreshAll().then(function () {
          setTimeout(function () { ptr.classList.remove('busy'); set(0) }, Math.max(0, 600 - (Date.now() - t0)))
        })
      } else { if (d * 0.6 >= 60) toast(T('couldntRefreshBecauseTheresNo'), true); set(0) }
    }
    box.addEventListener('touchend', end, { passive: true })
    box.addEventListener('touchcancel', end, { passive: true })
  }
  pullable($('#chatsPane'))
  pullable($('#usagePane'))
  pullable($('#permsPane'))

  // ── 시작 ──
  // no-store: 같은 주소의 앞선 요청(떠나는 페이지가 낸 것)이 답을 못 받고 있으면 Chrome은 HTTP 캐시 잠금을 20초까지 기다린다. 그동안 빈 화면이 된다
  function boot(retried) {
    fetch('/api/status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      if (r.status === 401 || r.status === 403) {
        // 쿠키가 없는 주소(다른 이름·IP)로 왔지만 이 출처에 기기 토큰이 있으면 한 번 넘겨 본다
        var t = retried !== true && savedDev()
        if (t) return authDev(t).then(function () { boot(true) }, function (e) { showLogin(e.message) })
        return showLogin()
      }
      r.json().then(function (j) { if (j && j.lang) st.lang = j.lang; if (j && Array.isArray(j.urls)) try { localStorage.setItem(URLS_KEY, JSON.stringify(j.urls)) } catch (_) {} }).catch(function () {})
      $('#login').hidden = true
      $('#app').hidden = false
      showTab('chats')
      renderList()
      connect()
    }, function () { showLogin(T('cantReachTheMacCheck'), true) })
  }

  // QR 링크의 #t=토큰(공용 토큰)·#p=짝 코드·#d=기기 토큰은 서버로 전송되지 않는다. 읽자마자 주소창에서 지운다
  var h = location.hash
  var m = /[#&]t=([0-9a-f]{32,128})/.exec(h)
  var mp = /[#&]p=([0-9A-Za-z-]{12,20})/.exec(h)
  var md = /[#&]d=(d1\.[0-9a-f]{16}\.[0-9a-f]{64})/.exec(h)
  if (m || mp || md) history.replaceState(null, '', location.pathname)
  if (mp && pairCode(mp[1])) pair(pairCode(mp[1])).then(boot, function (e) { showLogin(e.message) })
  else if (md) authDev(md[1]).then(boot, function (e) { showLogin(e.message) })
  else if (m) login(m[1]).then(boot, function (e) { showLogin(e.message) })
  else boot()
})()
`, { TITLE_MAX: String(CHAT_TITLE_MAX), ACP: JSON.stringify(acpMap((a) => ({ name: a.name, company: a.company }))), LIMIT_TEXT: JSON.stringify(LIMIT_TEXT) })

const MANIFEST = phoneText(JSON.stringify({
  name: '__APP_NAME__',
  short_name: '__APP_NAME__',
  description: '{{seeAndApproveChatsIn}}',
  start_url: '/',
  scope: '/',
  display: 'standalone',
  orientation: 'portrait',
  // 앱 아이콘이 흰 바탕이라 스플래시 바탕도 흰색. 상태 표시줄 색은 index.html의 theme-color 메타(라이트/다크)가 정한다
  background_color: '#ffffff',
  theme_color: '#fbfbfc',
  lang: '__LANG__',
  // 앱 아이콘: 6차 Claude 세트 05 뫼비우스 다듬은 판 05b(push-icons.ts). ?v=로 아이콘이 바뀔 때마다 캐시를 깬다
  icons: [
    { src: '/icon-192.png?v=' + ICON_VERSION, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: '/icon-512.png?v=' + ICON_VERSION, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/icon-maskable.png?v=' + ICON_VERSION, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
}))

const finishApp = (js: string) => js.replace('__BUILD__', ASSET_VERSION)

/** 경로별 응답. 모두 비밀이 없는 정적 파일이다 */
type Asset = { body: string | Buffer; type: string }
/** 언어별 문구까지 넣어 센다: 영어만 고쳐도 폰이 새 화면을 받는다 */
export const ASSET_VERSION = createHash('sha256').update(JSON.stringify(phoneEn)).update(INDEX).update(JS).update(CSS).update(ENTER_JS).update(SLASH_JS).update(VOICE_JS).update(CONVERSATION_JS).update(CONVERSATION_WORKLET_JS).update(ATTACH_JS).update(TOOLGROUP_JS).update(COPY_JS).update(MSGSOURCE_JS).update(SNIPPETS_JS).update(LOCK_JS).update(PUSH_JS).update(MODE_JS).update(RESOURCE_JS).update(RULES_JS).update(inLang(RULES_JS, 'en')).update(VIEWER_JS).update(MARKDOWN_JS).update(ARTIFACT_JS).update(PERMSUM_JS).update(SECRET_JS).update(PIN_JS).update(SHOW_JS).digest('hex').slice(0, 12)
export const ASSETS: Record<string, Asset> = {
  '/index.html': { body: INDEX, type: 'text/html; charset=utf-8' },
  '/app.js': { body: finishApp(JS), type: 'text/javascript; charset=utf-8' },
  '/enter.js': { body: ENTER_JS, type: 'text/javascript; charset=utf-8' },
  '/conversation.js': { body: CONVERSATION_JS, type: 'text/javascript; charset=utf-8' },
  '/conversation-worklet.js': { body: CONVERSATION_WORKLET_JS, type: 'text/javascript; charset=utf-8' },
  '/slash.js': { body: SLASH_JS, type: 'text/javascript; charset=utf-8' },
  '/voice.js': { body: VOICE_JS, type: 'text/javascript; charset=utf-8' },
  '/attach.js': { body: ATTACH_JS, type: 'text/javascript; charset=utf-8' },
  '/toolgroup.js': { body: TOOLGROUP_JS, type: 'text/javascript; charset=utf-8' },
  '/copy.js': { body: COPY_JS, type: 'text/javascript; charset=utf-8' },
  '/msgsource.js': { body: MSGSOURCE_JS, type: 'text/javascript; charset=utf-8' },
  '/lock.js': { body: LOCK_JS, type: 'text/javascript; charset=utf-8' },
  '/snippets.js': { body: SNIPPETS_JS, type: 'text/javascript; charset=utf-8' },
  '/mode.js': { body: MODE_JS, type: 'text/javascript; charset=utf-8' },
  '/resource.js': { body: RESOURCE_JS, type: 'text/javascript; charset=utf-8' },
  '/rules.js': { body: RULES_JS, type: 'text/javascript; charset=utf-8' },
  '/push.js': { body: PUSH_JS, type: 'text/javascript; charset=utf-8' },
  '/viewer.js': { body: VIEWER_JS, type: 'text/javascript; charset=utf-8' },
  '/markdown.js': { body: MARKDOWN_JS, type: 'text/javascript; charset=utf-8' },
  '/artifact.js': { body: ARTIFACT_JS, type: 'text/javascript; charset=utf-8' },
  '/permsum.js': { body: PERMSUM_JS, type: 'text/javascript; charset=utf-8' },
  '/secret.js': { body: SECRET_JS, type: 'text/javascript; charset=utf-8' },
  '/pin.js': { body: PIN_JS, type: 'text/javascript; charset=utf-8' },
  '/show.js': { body: SHOW_JS, type: 'text/javascript; charset=utf-8' },
  '/sw.js': { body: SW_JS, type: 'text/javascript; charset=utf-8' },
  '/apple-touch-icon.png': { body: TOUCH_ICON_180, type: 'image/png' },
  '/icon-192.png': { body: ICON_192, type: 'image/png' },
  '/icon-512.png': { body: ICON_512, type: 'image/png' },
  '/icon-maskable.png': { body: ICON_MASKABLE_512, type: 'image/png' },
  '/favicon.png': { body: FAVICON_64, type: 'image/png' },
  '/app.css': { body: CSS, type: 'text/css; charset=utf-8' },
  '/manifest.webmanifest': { body: MANIFEST, type: 'application/manifest+json' }
}

/** 언어별 파일. 폰이 고른 언어(phone-lang.ts)에 맞춰 서버가 고른다. 아이콘·모양은 같은 것을 쓴다 */
export const ASSETS_BY_LANG: Record<Lang, Record<string, Asset>> = {
  ko: ASSETS,
  en: Object.fromEntries(
    Object.entries(ASSETS).map(([path, a]) => {
      if (typeof a.body !== 'string' || path === '/app.css') return [path, a]
      const body = path === '/app.js' ? finishApp(inLang(JS, 'en')) : inLang(a.body, 'en')
      return [path, { ...a, body }]
    })
  )
}
