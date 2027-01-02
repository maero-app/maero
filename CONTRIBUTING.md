# Contributing to Maero

[한국어](#한국어)

Thanks for helping. Issues and pull requests are welcome in English or Korean.

## Before you start

- For a security problem, don't open an issue. Follow [SECURITY.md](SECURITY.md).
- For a bug, include your macOS version, the agent you used, and the steps to reproduce it. Remove passwords, tokens, and private chats from logs and screenshots.
- For a larger change, open an issue first so we can agree on the approach.

## Setup

You need a Mac, Node.js 22.12 or later, and the Xcode command line tools. To build the KoASR-Nano and TinyASR dictation helpers you also need CMake and Rust 1.85 or later. Without them, those two engines are left out and everything else works.

```bash
npm ci
npm run dev
```

## Checks

Run these before you open a pull request:

```bash
npm run typecheck
npm run arch
npm test
```

The phone screen tests need Google Chrome in `/Applications`. Without it, they are skipped, not failed. To use another Chrome or Chromium, set `CHROME_BIN` to its path.

`npm run test:browser` tests agent control of the built-in browser. Run it if you changed browser code.

`node scripts/live-switch.mjs 1,2,3,4` checks AI switching with the real Claude Code, Codex, and Antigravity CLIs. It is optional. **It uses your own plan's usage** and leaves test chats in each CLI's history. It never runs as part of `npm test`.

## Rules for the code

- `src/renderer` never imports from `src/main` or from Node. It talks to the main process only through the typed API in `src/preload`.
- `src/shared` doesn't import from other layers. Circular imports are not allowed. `npm run arch` checks all of this.
- Keep Electron's protections on: `contextIsolation`, `sandbox`, and no `nodeIntegration`. Validate every IPC input in the main process.
- Treat web pages and other apps' content as untrusted. Don't weaken approvals, and don't let a secret value reach an agent, a log, or an error message. Add a test when you touch this code.
- Never read, copy, or print the sign-in files of Claude Code, Codex, Gemini, or other tools.
- The UI has no emoji. Use `lucide-react` icons. Use the color and size tokens in `src/renderer/src/styles.css`.
- Text shown to people needs both Korean and English (`src/shared/i18n`).
- In tests and docs, use made-up values only: `example.com`, `/Users/me`, `100.64.0.1`.

## License

By contributing, you agree that your work is licensed under [Apache-2.0](LICENSE). Don't add code, fonts, images, or sounds unless their license allows it, and list them in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## 한국어

이슈와 PR은 한국어로 써도 됩니다.

- 보안 문제는 이슈로 올리지 말고 [SECURITY.md](SECURITY.md)를 따라 주세요.
- 버그는 macOS 버전, 쓰던 에이전트, 다시 일으키는 순서를 적어 주세요. 로그와 화면에서 비밀번호, 토큰, 개인 대화는 지워 주세요.
- 큰 변경은 먼저 이슈로 방향을 맞춰 주세요.
- PR 전에 `npm run typecheck`, `npm run arch`, `npm test`를 돌려 주세요. 폰 화면 시험은 `/Applications`에 Google Chrome이 있어야 돌고, 없으면 건너뜁니다. 다른 크롬은 `CHROME_BIN`에 경로를 적습니다.
- 받아쓰기 엔진 KoASR-Nano와 TinyASR 도우미를 빌드하려면 CMake와 Rust 1.85 이상이 필요합니다. 없으면 두 엔진만 빠집니다.
- 화면에 나오는 글은 한국어와 영어를 함께 넣고, 이모지는 쓰지 않습니다.
- 승인과 비밀값 보호를 약하게 만드는 변경은 받지 않습니다.
- 보낸 코드는 Apache-2.0으로 배포됩니다.
