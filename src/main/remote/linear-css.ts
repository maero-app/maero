// 폰 화면의 레이아웃 층.
// mobile-ui.ts의 CSS와 분리 모듈 CSS 뒤에 붙어 같은 선택자를 덮어쓴다. 색·크기·둥글기는 mobile-ui.ts :root 토큰만 쓴다.
// 동작·DOM은 건드리지 않고 모양만 바꾼다: 회색 위계의 촘촘한 전체 폭 목록, 에이전트 로고, 떠 있는 유리 탭 바,
// 인박스형 승인 띠, 한 장 카드 입력창, 명령 메뉴형 시트. 누를 수 있는 것은 모두 44px 이상을 지킨다.
export const LINEAR_CSS = String.raw`
/* ── 07 Linear 레이어 ── */
html,body{font-size:var(--fs-callout);letter-spacing:-.005em;-webkit-font-smoothing:antialiased}
.ic{width:20px;height:20px;stroke-width:1.5}
symbol *{vector-effect:non-scaling-stroke}
.gx{stroke-width:1.5}
.g-acc{stroke:var(--acc)}
/* 에이전트 글자(shared/agent-marks.ts): 바탕 없이 에이전트 색으로 채운다. 실행 중에는 글자를 돌리지 않고 바깥 링만 두른다 */
.logo{fill:currentColor;stroke:none}
.mark.av,.row.child .mark.av,.who .mark.av{background:transparent;border:0;border-radius:50%}
.mark.av .icw{width:100%;height:100%;align-items:center;justify-content:center}
.mark.av .ic,.row.child .mark.av .ic{width:72%;height:72%}
.who .mark.av .ic{width:85%;height:85%}
.mark.ag-claude,.mark.run.ag-claude{color:var(--c-claude)}.mark.ag-codex,.mark.run.ag-codex{color:var(--c-codex)}.mark.ag-gemini,.mark.run.ag-gemini{color:var(--c-gemini)}
.mark.ag-acp,.mark.run.ag-acp{color:var(--ink-2)}
.mark.av.run{box-shadow:0 0 0 2px var(--bg),0 0 0 3.5px var(--run)}

/* 버튼: 높이 44 유지, Linear 버튼처럼 낮은 대비 면 + 1px 선 + 8px 둥글기 */
.btn{border-width:1px;border-color:var(--line-2);background:var(--raise);border-radius:var(--r-m);font-size:var(--fs-sub);font-weight:600}
.btn.lg{min-height:48px;font-size:var(--fs-callout)}
.btn.primary{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
.btn.danger{background:var(--bad);border-color:var(--bad);color:var(--on-bad)}
.btn.ghost{background:transparent}
.icon-btn{border-radius:var(--r-m);color:var(--ink-2)}
.icon-btn:active{background:var(--hover)}
.icon-btn.round{border-width:1px;border-color:transparent;background:transparent;color:var(--ink-3)}
.text-btn{font-size:var(--fs-sub);font-weight:600;border-radius:var(--r-m)}
.text-btn.acc{height:30px;min-height:var(--tap);color:var(--acc-text);font-weight:600}
:focus-visible{outline:2px solid var(--acc);outline-offset:1px;border-radius:var(--r-m)}

/* 로그인 */
.login-box h1{font-size:var(--fs-title1);font-weight:650;letter-spacing:-.02em}
.login-box .hero{color:var(--ink-3)}
.lbl{font-size:var(--fs-sub);font-weight:600;color:var(--ink-2)}
.field{border-width:1px;border-radius:var(--r-l);min-height:48px;background:var(--surface)}
.field input{min-height:46px;font-size:var(--fs-input)}

/* 머리: 17px 600 제목 + 12px 회색 부제 */
.bar{padding:max(var(--top),10px) var(--s2) var(--s2) var(--s4);gap:var(--s2)}
.bar h1{font-size:var(--fs-title2);font-weight:650;letter-spacing:-.015em}
.bar .sub{font-size:var(--fs-foot);color:var(--ink-3);min-height:18px}
.chat-bar{background:var(--bg);border-bottom:1px solid var(--line)}
.chat-bar h1{font-size:var(--fs-head);font-weight:600;letter-spacing:-.01em}
.chat-bar .bt{padding:var(--s1) 0 var(--s2)}
#headBtn{min-height:30px;align-items:center}
/* 상태 줄: Linear 속성 칩(1px 선, 6px 둥글기) */
#headBtn .sub{display:inline-flex;width:auto;max-width:100%;margin-top:3px;padding:0 6px 0 4px;border:1px solid var(--line-2);border-radius:var(--r-s);background:var(--surface);color:var(--ink-3);font-size:var(--fs-foot);font-weight:500;min-height:22px}
#headBtn .sub .st{font-weight:500}

/* 목록: 전체 폭, 회색 묶음 머리, 촘촘한 행(최소 52px) */
#chatsPane{padding:0 0 var(--s6);gap:0}
#usagePane{padding:var(--s1) var(--s3) var(--s6);gap:var(--s2)}
.group{border-radius:0;border-left:0;border-right:0;border-top:0;background:transparent}
.group + .group{border-top:1px solid var(--line)}
.group > .row:first-child{background:transparent}
.row{min-height:56px;gap:var(--s3);padding:8px var(--s4) 8px var(--s4)}
.row:active,.sw > .row:active{background:var(--hover)}
.row + .row::before,.sw + .sw > .row::before{left:var(--s4);border-top-color:var(--line)}
.row .t{font-size:var(--fs-head);font-weight:500;letter-spacing:-.01em}
.row .m{font-size:var(--fs-foot);color:var(--ink-3);gap:5px}
.row .lt{font-size:var(--fs-sub);color:var(--ink-3)}
.row .go{color:var(--ink-3);width:16px;height:16px}
.row .go .ic{width:16px;height:16px}
.row.child{padding-left:42px;min-height:52px}
.row.child::after{left:26px;width:10px;border-left-width:1px;border-bottom-width:1px;border-color:var(--line-2);border-bottom-left-radius:var(--r-s)}
.row.child .t{color:var(--ink-2)}
.row.child + .row.child::before,.row.child::before,.sw + .sw > .row.child::before{left:42px}
.mark{width:28px;height:28px;border-radius:var(--r-m);background:var(--raise);border:1px solid var(--line)}
.mark .ic{width:18px;height:18px}
.row.child .mark{width:24px;height:24px;border-radius:50%}
.row.child .mark .ic{width:100%;height:100%}
.row.log{padding-top:10px;padding-bottom:10px}
.row.log .mark{margin-top:1px}
.row.log .tm{font-size:var(--fs-foot);color:var(--ink-3)}
.sw > .row{background:var(--bg)}
.st{font-weight:500;color:var(--ink-3)}
.st .ic{width:14px;height:14px}
.st.running{color:var(--run)}.st.done{color:var(--acc-text)}.st.failed{color:var(--bad)}.st.stopped{color:var(--ink-3)}
.row .live{font-weight:600;color:var(--run)}
.dotsep{background:var(--ink-3)}

/* 목록 위 한도 한 줄 */
.uline{flex:none;display:flex;flex-wrap:wrap;align-items:center;gap:2px var(--s3);width:100%;min-height:var(--tap);padding:var(--s1) calc(var(--s4) + 24px) var(--s1) var(--s4);position:relative;border:0;border-bottom:1px solid var(--line);background:transparent;color:var(--ink-2);font-size:var(--fs-foot);text-align:left}
.uline:active{background:var(--hover)}
.uline .k{color:var(--ink-3)}
.uline b{font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
.uline .warn b{color:var(--warn)}.uline .hit b{color:var(--bad)}
/* 좁은 폰에서 화살표만 다음 줄로 넘어가지 않게 오른쪽에 붙인다 */
.uline .go{position:absolute;right:var(--s4);top:50%;height:16px;margin-top:-8px;color:var(--ink-3)}
.uline .go .ic{width:16px;height:16px}
/* 목록 묶음 머리: 승인 대기, 실행 중, 지휘자와 작업자, 채팅 */
.hsec{flex:none;display:flex;align-items:center;gap:var(--s2);margin:0;padding:var(--s4) var(--s4) var(--s1);font-size:var(--fs-foot);font-weight:600;color:var(--ink-3)}
.hsec .n{font-weight:500;font-variant-numeric:tabular-nums}
.row.wait .mark{background:var(--acc-soft);border-color:transparent;color:var(--acc-text)}
.row.wait.danger .mark{background:var(--bad-soft);color:var(--bad)}
.fold{display:flex;align-items:center;gap:var(--s2);width:100%;min-height:var(--tap);padding:0 var(--s4);border:0;background:transparent;color:var(--ink-3);font-size:var(--fs-sub);font-weight:500;text-align:left}
.fold:active{background:var(--hover)}
.fold .ic{width:16px;height:16px}
.fold[aria-expanded=true] .icw{transform:rotate(90deg)}
.group .fold{padding-left:42px}
.past{margin-top:0}
.ic.ring{stroke-width:2}
.pushbanner{margin:var(--s2) var(--s3);border-radius:var(--r-l);background:var(--surface);border:1px solid var(--line-2);font-size:var(--fs-sub)}

/* 빈 화면: A 일러스트 160x120 */
.empty{padding:40px var(--s6)}
.empty .gx{width:160px;height:120px;color:var(--ink-3);margin-bottom:4px}
.empty h2{font-size:var(--fs-callout);font-weight:600}
.empty p{font-size:var(--fs-sub);color:var(--ink-3)}
.empty p.aside{border-radius:var(--r-l)}
.hint .gx{width:120px;height:90px}

/* 하단 탭: 떠 있는 유리 막대, 활성 칸은 hover 면 */
#tabs{margin:0 var(--s3) max(var(--sab),8px);padding:5px;border:1px solid var(--glass-line);border-radius:var(--r-xl);background:var(--glass);-webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%);box-shadow:var(--shadow-2);gap:2px}
/* 선택 삭제 바: 탭 바 자리에 같은 유리 띠, 빨간 버튼 하나 */
#pickbar{margin:0 var(--s3) max(var(--sab),8px);padding:5px;border:1px solid var(--glass-line);border-radius:var(--r-xl);background:var(--glass);-webkit-backdrop-filter:blur(20px) saturate(160%);backdrop-filter:blur(20px) saturate(160%);box-shadow:var(--shadow-2)}
#pickbar .btn{border-radius:var(--r-l)}
.pick{width:22px;height:22px}
.tab{min-height:48px;border-radius:var(--r-l);color:var(--ink-3);font-size:var(--fs-cap);font-weight:500;gap:3px}
.tab .ic{width:20px;height:20px}
.tab[aria-current=page]{color:var(--ink);background:var(--hover)}
.tab[aria-current=page]::before{display:none}
.tab .badge{top:3px;left:calc(50% + 6px);min-width:16px;height:16px;line-height:16px;font-size:var(--fs-cap);font-weight:700;background:var(--acc);color:var(--acc-ink);padding:0 4px}
#toast{bottom:calc(var(--sab) + 84px)}
#app.has-permbar #toast{bottom:calc(var(--sab) + 148px)}

/* 승인 띠: 인박스 한 줄(방패 + 건수, 오른쪽에 보기) */
.permbar{width:auto;margin:0 var(--s3) var(--s2);min-height:52px;padding:0 var(--s3);border:1px solid var(--line-2);border-radius:var(--r-l);background:var(--surface);color:var(--ink);font-size:var(--fs-sub);font-weight:600;box-shadow:var(--shadow-1)}
.permbar .icw{color:var(--acc-text)}
.permbar .go{display:inline-flex;align-items:center;gap:2px;color:var(--acc-text)}
.permbar .go .ic{width:16px;height:16px}
.permbar:active{background:var(--hover)}
.permbar .n{min-width:22px;height:22px;padding:0 6px;border-radius:var(--r-s);background:var(--acc-soft);color:var(--acc-text);font-size:var(--fs-foot);font-weight:700}
.permbar.gone{background:var(--surface);color:var(--ink);border:1px solid var(--line-2)}
.permbar.gone .t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.permbar.gone .icw{color:var(--bad)}
.permbar.gone .n{background:var(--bad-soft);color:var(--bad)}

/* 채팅: 내 메시지는 테두리 카드, 에이전트는 아바타 이름 줄 + 전체 폭 본문 */
#msgs{padding:var(--s3) var(--s3) var(--s2);gap:var(--s2)}
.msg{font-size:var(--fs-body);line-height:var(--lh-body)}
.msg.user{background:var(--me);color:var(--me-ink);border:1px solid var(--line-strong);border-radius:var(--r-l);padding:8px var(--s3)}
.mwrap.queued .msg.user{border:1px dashed var(--line-strong)}
.msg.notice{border-radius:var(--r-s);color:var(--ink-3);background:transparent;border-color:var(--line)}
.msg.error{border-width:1px;border-radius:var(--r-l);font-weight:500}
.who{gap:7px;font-size:var(--fs-sub);font-weight:600;color:var(--ink);margin-top:var(--s2)}
.who .mark{width:20px;height:20px;border-radius:50%}
.who .mark .ic{width:100%;height:100%}
.mt{font-size:var(--fs-cap);color:var(--ink-3)}
.code{background:var(--code);border-color:var(--line-2);border-radius:var(--r-m);font-size:var(--fs-code)}
.tool{min-height:30px;border-radius:0;background:transparent;border-top:1px solid var(--line);font-size:var(--fs-foot)}
.tool b{font-weight:600}
.tool.running .icw{color:var(--run)}.tool.done .icw{color:var(--ok)}
.toolgrp{border:1px solid var(--line);border-radius:var(--r-m);overflow:hidden;gap:0}
.toolgrp>button{border-radius:0;background:var(--panel);border:0;color:var(--ink-2);font-size:var(--fs-foot)}
.toolgrp.run>button .icw{color:var(--run)}
.toolgrp.fail{border-color:var(--bad)}
.toolgrp .tools{gap:0}
.md{gap:var(--s2);color:var(--ink)}
.md code.ic2{font-size:var(--fs-code);background:var(--raise);border-color:var(--line);border-radius:var(--r-xs);color:var(--ink)}
.md .cb{border-color:var(--line-2);border-radius:var(--r-m);background:var(--code)}
.md .cb .cbh{background:transparent;border-bottom-color:var(--line)}
.md .cb .lang{font:500 var(--fs-cap)/1 var(--mono);color:var(--ink-3)}
.md .cb .cb-copy{font-weight:500;color:var(--ink-2)}
.md .cb pre{font-size:var(--fs-code);color:var(--ink-2)}
.md li::marker{color:var(--ink-3)}
.md blockquote{border-left-width:2px;color:var(--ink-2)}
.md .tbl{border-radius:var(--r-m)}
.md th{background:var(--panel);font-weight:600}
.genimg img{border-radius:var(--r-m);border-color:var(--line-2)}
.m-img{border-radius:var(--r-m)}
.m-file,.att{border-width:1px;border-radius:var(--r-m)}
.mact button{color:var(--ink-3);font-weight:500}

/* 상태 띠 + 입력창: 한 장 카드 */
#strip{padding:0 var(--s4);font-weight:500;color:var(--ink-3)}
#strip .qbtn{min-height:30px;border:0;border-radius:var(--r-s);background:var(--acc-soft);color:var(--acc-text);font-weight:600}
#strip .qbtn::after{inset:-7px 0}
/* 외부 키보드의 입력 보조 막대가 바닥을 덮는 동안: 바닥 여백을 그만큼 키워 입력창·시트 버튼이 막대 위에 오게 한다 */
:root.hw{--sab:66px}
.low .chat-bar{display:none}
.low #msgs{padding-block:0}
#composer{margin:0 10px max(var(--sab),8px);padding:4px;gap:2px;align-items:flex-end;border:1px solid var(--line-strong);border-radius:var(--r-xl);background:var(--surface)}
.kb #composer{padding-bottom:4px;margin-bottom:6px}
#input{border:0;background:transparent;border-radius:var(--r-m);padding:11px var(--s2);font-size:var(--fs-input)}
#input:focus{border:0}
#input::placeholder{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#composer .icon-btn.round{border-radius:var(--r-m)}
#composer .send{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
#composer .send:disabled{background:var(--raise);border-color:transparent;color:var(--ink-3)}
#composer .send.queue{background:var(--acc);border-color:var(--acc);color:var(--acc-ink)}
#composer .stop{background:transparent;border:1px solid var(--line-strong);color:var(--ink)}
#attachBtn[aria-expanded=true]{background:var(--acc-soft);border-color:transparent;color:var(--acc-text)}
#mic[aria-pressed=true]{background:var(--bad-soft);border-color:transparent}
/* 두 줄: 글은 위에 전체 폭, 버튼은 아래. 왼쪽 끝 버튼 뒤를 밀어 마이크·보내기를 오른쪽에 둔다 */
#composer .inwrap{position:relative}
#composer.two{flex-wrap:wrap}
#composer.two .inwrap{order:-1;flex:1 0 100%}
#composer.two #modeChip:not([hidden]),#composer.two #attachBtn:has(+#modeChip[hidden]){margin-right:auto}
/* 실행 중: 중단은 왼쪽 첨부 옆에 고정하고 마이크·보내기는 오른쪽에 떨어뜨린다 */
#composer .stop{margin-left:var(--s1)}
#composer.two:has(#stop:not([hidden])) #attachBtn,#composer.two:has(#stop:not([hidden])) #modeChip{margin-right:0}
#composer.two #stop:not([hidden]){margin-right:auto}
/* 크게 쓰기 */
#bigBtn{position:absolute;right:0;top:0;color:var(--ink-3)}
#composer.tall #input{padding-right:46px}
#composer.big{position:absolute;inset:0;z-index:9;margin:0;padding:calc(var(--top) + var(--s1)) max(var(--s2),var(--sar)) max(var(--sab),8px) max(var(--s2),var(--sal));align-content:stretch;border:0;border-radius:0}
#composer.big .inwrap{height:calc(100% - var(--tap) - 2px)}
#composer.big #input{height:100%!important;max-height:none;padding-right:46px}
.kb #composer.big{margin:0;padding-bottom:var(--s1)}
/* 눕힌 작은 폰에 키보드까지 뜨면 한 줄로 둔다 */
.low #composer.two:not(.big){flex-wrap:nowrap}
.low #composer.two:not(.big) .inwrap{order:0;flex:1}
.att-menu{border-width:1px;border-radius:var(--r-l)}

/* 시트: 16px 둥글기, 가는 손잡이, 명령 메뉴형 선택 행 */
.sheet{border-radius:var(--r-xl) var(--r-xl) 0 0;border-top:1px solid var(--line-2);gap:var(--s3)}
.sheet .grab{width:36px;background:var(--line-2)}
.sheet h2{font-size:var(--fs-title3);font-weight:600;letter-spacing:-.01em}
.sheet .who2,.sheet .note,.sheet .notes li{color:var(--ink-3)}
.sheet .cnt{border-radius:var(--r-s);font-weight:600}
.sheet pre,.pcard pre{background:var(--code);border-radius:var(--r-m);font-size:var(--fs-code)}
.sheet .tool-name,.pcard .tool-name{font-size:var(--fs-foot);font-weight:600;border-radius:var(--r-s)}
.sheet .hd .mark,.pcard .hd .mark{width:32px;height:32px;border-radius:var(--r-m)}
.mgh{font-size:var(--fs-cap);font-weight:600;color:var(--ink-3);letter-spacing:.02em;margin:var(--s2) var(--s2) 0}
.mgrp{border:0;background:transparent;border-radius:0;gap:2px}
.mopt{min-height:48px;padding:0 var(--s3);border-radius:var(--r-m);font-size:var(--fs-callout);font-weight:500}
.mopt + .mopt{border-top:0}
.mopt[aria-checked=true]{background:var(--hover);color:var(--ink);font-weight:500}
.mopt .ck{color:var(--acc-text)}
.mopt:active{background:var(--hover)}
.mopt:focus-visible{outline-offset:-3px}
/* 설정 › 계정: 설정 목록처럼 둥근 테두리 하나에 얇은 줄. 줄은 모서리를 테두리 안쪽에 맞춘다 */
.mgrp.acct-list{border:1px solid var(--line-2);border-radius:var(--r-l);gap:0}
.acct-list .mopt{border-radius:0}
.acct-list .mopt + .mopt{border-top:1px solid var(--line-2)}
.acct-list .mopt:first-child{border-top-left-radius:calc(var(--r-l) - 1px);border-top-right-radius:calc(var(--r-l) - 1px)}
.acct-list .mopt:last-child{border-bottom-left-radius:calc(var(--r-l) - 1px);border-bottom-right-radius:calc(var(--r-l) - 1px)}
.ag{border-width:1px;border-radius:var(--r-l);background:var(--surface);min-height:64px}
.ag .t{font-size:var(--fs-callout);font-weight:600}
.ag .m{color:var(--ink-3)}
.ag .mark{width:32px;height:32px}
.q-item{border-radius:var(--r-m)}
.q-item::before{border-radius:var(--r-s);background:var(--acc-soft);color:var(--acc-text);font-weight:700}
#moremenu{border-color:var(--line-2);border-radius:var(--r-l);padding:4px}
#moremenu .mi{min-height:44px;border-radius:var(--r-m);font-size:var(--fs-callout);font-weight:500}
#moremenu .mi:active,#moremenu .mi:focus-visible{background:var(--hover)}
#moremenu .mi .meta{font-weight:500;color:var(--ink-3)}
#moremenu .mi.rules .meta{color:var(--acc-text)}
.cf-name{border-radius:var(--r-m)}
.snp-seg{border-radius:var(--r-m);border:1px solid var(--line);padding:3px;gap:3px}
.snp-seg button{border-radius:var(--r-s);font-weight:500;color:var(--ink-3)}
.snp-seg button[aria-selected=true]{background:var(--surface);color:var(--ink);box-shadow:var(--shadow-1),inset 0 0 0 1px var(--line-2)}
.snp-item{border-radius:var(--r-l);background:var(--surface)}
.snp-name{font-weight:600}
.snp-add{border-radius:var(--r-l);color:var(--ink-3)}

/* 승인 탭·카드: 다른 카드와 같은 회색 1px 선. 위험은 머리 아이콘과 허용 버튼(빨강)으로만 알린다 */
#permsPane{padding:var(--s1) var(--s3) var(--s8);gap:var(--s2)}
.sec{font-size:var(--fs-foot);font-weight:600;color:var(--ink-3);letter-spacing:.02em}
.sec .cnt2{border-radius:var(--r-s);background:var(--acc);color:var(--acc-ink)}
.pcard{border:1px solid var(--line-2);border-radius:var(--r-l);padding:var(--s3);gap:10px}
.pcard h3{font-size:var(--fs-callout);font-weight:600;letter-spacing:-.01em}
.pcard .who2{font-size:var(--fs-foot);color:var(--ink-3)}
.acts .btn{min-height:52px;font-size:var(--fs-callout)}
.warnbox{font-weight:500;font-size:var(--fs-foot);line-height:1.5}
.pnone,.pnote{border-width:1px;border-radius:var(--r-l);font-weight:500}
.hitem .row{min-height:60px}
.hitem .row .tg{font-size:var(--fs-sub)}

/* 한도·설정 카드 */
.ucard,.pushcard{border-radius:var(--r-l);padding:var(--s3) 14px;gap:var(--s3)}
.ucard .hd .n{font-size:var(--fs-callout);font-weight:600}
.ucard .hd .mark{width:28px;height:28px}
.tag{border-radius:var(--r-s);font-weight:600;padding:2px 8px}
.win .l{font-size:var(--fs-sub);font-weight:500}
.win .r{color:var(--ink-3)}
progress{height:6px}
/* 설정 탭 */
#setPane{padding:var(--s1) var(--s3) var(--s6);display:flex;flex-direction:column;gap:var(--s3)}
#setPane .hsec{padding:var(--s2) var(--s1) 0;margin-bottom:calc(-1 * var(--s1))}
.set-list{flex:none;border:1px solid var(--line);border-radius:var(--r-l);background:var(--surface);overflow:hidden}
.set-row{min-height:52px;padding:0 14px}
.set-row>.icw:first-child{color:var(--ink-2)}
.set-row .t{flex:1;font-weight:500}
.set-row .v{flex:0 1 auto;min-width:0;max-width:55%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-sub);color:var(--ink-3)}
.sub-bar{padding-left:var(--s1)}

/* 화면 탭 */
/* 낮은 화면(가로 모드·키보드가 뜬 작은 폰)에서 첨부 메뉴가 입력창을 화면 밖으로 밀지 않고 안에서 스크롤한다 */
#attachMenu:not([hidden]){flex:0 1 auto;min-height:0;overflow-y:auto}
#v-chat #composer{flex-shrink:0}
`
