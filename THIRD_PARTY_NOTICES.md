# Third-party notices

Maero's own code is licensed under Apache-2.0 (see `LICENSE`). The components below keep their own licenses.

## Installed by npm

These are not stored in this repository. `npm ci` downloads them, and each package comes with its own terms. The list covers the packages the app uses at run time, taken from `package-lock.json`. Type definitions and development tools are left out.

The packaged app includes the full license text of each package in `Maero.app/Contents/Resources/licenses/NPM-LICENSES.txt`. To make the same file from source, run `node scripts/collect-licenses.mjs <file>`.

Main components:

| Component | License | Copyright |
|---|---|---|
| Electron (includes Chromium and Node.js) | MIT, and others listed in its `LICENSES.chromium.html` | Electron contributors, GitHub Inc. |
| React | MIT | Meta Platforms, Inc. and affiliates |
| xterm.js | MIT | The xterm.js authors, SourceLair Private Company, Christopher Jeffrey |
| node-pty | MIT | Christopher Jeffrey and others listed in its license |
| electron-updater | MIT | Loopline Systems |
| sherpa-onnx | Apache-2.0 | Xiaomi Corporation and the sherpa-onnx contributors |
| ONNX Runtime (inside the sherpa-onnx package) | MIT | Microsoft Corporation |
| Lucide | ISC | Lucide Icons and Contributors |
| Pretendard | OFL-1.1 | Kil Hyung-jin and others listed in its license. Reserved Font Name "Pretendard" |
| JetBrains Mono | OFL-1.1 | The JetBrains Mono Project Authors |

### 0BSD

`tslib 2.9.1`

### Apache-2.0

`class-variance-authority 0.7.1`, `sherpa-onnx-darwin-arm64 2.0.4`, `sherpa-onnx-node 2.0.4`

### BlueOak-1.0.0

`graceful-fs 4.2.12`, `sax 1.8.1`

### BSD-3-Clause

`d3-ease 3.0.2`

### ISC

`@ungap/structured-clone 1.4.0`, `cliui 6.0.0`, `d3-color 3.1.1`, `d3-dispatch 3.0.2`, `d3-drag 3.0.1`, `d3-interpolate 3.0.2`, `d3-selection 3.0.1`, `d3-timer 3.0.2`, `d3-transition 3.0.2`, `d3-zoom 3.0.1`, `get-caller-file 2.0.5`, `lucide-react 1.94.0`, `require-main-filename 2.0.0`, `semver 7.8.6`, `set-blocking 2.0.0`, `which-module 2.0.1`, `y18n 4.0.3`, `yargs-parser 18.1.3`

### MIT

`@floating-ui/core 1.8.1`, `@floating-ui/dom 1.8.1`, `@floating-ui/react-dom 2.1.10`, `@floating-ui/utils 0.2.13`, `@radix-ui/react-accessible-icon 1.2.5`, `@radix-ui/react-accordion 1.3.6`, `@radix-ui/react-alert-dialog 1.2.6`, `@radix-ui/react-arrow 1.1.21`, `@radix-ui/react-aspect-ratio 1.2.4`, `@radix-ui/react-avatar 1.3.5`, `@radix-ui/react-checkbox 1.4.6`, `@radix-ui/react-collapsible 1.2.6`, `@radix-ui/react-collection 1.2.4`, `@radix-ui/react-compose-refs 1.1.7`, `@radix-ui/react-context 1.3.2`, `@radix-ui/react-context-menu 2.5.1`, `@radix-ui/react-dialog 1.3.6`, `@radix-ui/react-direction 1.2.2`, `@radix-ui/react-dismissable-layer 1.2.5`, `@radix-ui/react-dropdown-menu 2.3.1`, `@radix-ui/react-focus-guards 1.2.2`, `@radix-ui/react-focus-scope 1.3.5`, `@radix-ui/react-form 0.3.5`, `@radix-ui/react-hover-card 1.3.1`, `@radix-ui/react-id 1.1.7`, `@radix-ui/react-label 2.1.21`, `@radix-ui/react-menu 2.3.1`, `@radix-ui/react-menubar 1.3.1`, `@radix-ui/react-navigation-menu 1.4.6`, `@radix-ui/react-one-time-password-field 0.2.6`, `@radix-ui/react-password-toggle-field 0.2.6`, `@radix-ui/react-popover 1.4.1`, `@radix-ui/react-popper 1.5.1`, `@radix-ui/react-portal 1.3.1`, `@radix-ui/react-presence 1.1.15`, `@radix-ui/react-primitive 2.2.4`, `@radix-ui/react-progress 1.2.5`, `@radix-ui/react-radio-group 1.5.6`, `@radix-ui/react-roving-focus 1.2.6`, `@radix-ui/react-scroll-area 1.4.5`, `@radix-ui/react-select 2.5.1`, `@radix-ui/react-separator 1.2.4`, `@radix-ui/react-slider 1.7.1`, `@radix-ui/react-slot 1.5.4`, `@radix-ui/react-switch 1.4.6`, `@radix-ui/react-tabs 1.2.6`, `@radix-ui/react-toast 1.3.6`, `@radix-ui/react-toggle 1.2.5`, `@radix-ui/react-toggle-group 1.2.6`, `@radix-ui/react-toolbar 1.2.6`, `@radix-ui/react-tooltip 1.5.1`, `@radix-ui/react-use-callback-ref 1.1.7`, `@radix-ui/react-use-controllable-state 1.3.4`, `@radix-ui/react-use-effect-event 0.0.7`, `@radix-ui/react-use-escape-keydown 1.1.8`, `@radix-ui/react-use-is-hydrated 0.1.5`, `@radix-ui/react-use-layout-effect 1.1.6`, `@radix-ui/react-use-previous 1.1.6`, `@radix-ui/react-use-size 1.1.8`, `@radix-ui/react-visually-hidden 1.2.17`, `@radix-ui/utils 0.0.6`, `@xterm/addon-fit 0.11.0`, `@xterm/xterm 6.0.0`, `@xyflow/react 13.1.0`, `@xyflow/system 1.0.2`, `ansi-regex 5.0.1`, `ansi-styles 4.3.0`, `bail 2.0.2`, `builder-util-runtime 9.7.0`, `camelcase 5.3.1`, `ccount 2.0.1`, `character-entities 2.0.2`, `character-entities-html4 2.1.0`, `character-entities-legacy 3.0.0`, `character-reference-invalid 2.0.1`, `classcat 5.0.5`, `clsx 2.1.1`, `cmdk 1.1.1`, `color-convert 2.0.1`, `color-name 1.1.4`, `comma-separated-tokens 2.0.3`, `csstype 3.2.4`, `debug 4.4.3`, `decamelize 1.2.0`, `decode-named-character-reference 1.3.0`, `dequal 2.0.3`, `detect-node-es 1.1.0`, `devlop 1.1.0`, `dijkstrajs 1.0.3`, `electron-updater 6.8.11`, `emoji-regex 8.0.0`, `escape-string-regexp 5.0.0`, `estree-util-is-identifier-name 3.0.0`, `extend 3.0.2`, `find-up 4.1.0`, `fs-extra 10.1.0`, `get-nonce 1.0.1`, `hast-util-to-jsx-runtime 2.3.7`, `hast-util-whitespace 3.0.0`, `html-url-attributes 3.0.1`, `inline-style-parser 0.2.9`, `is-alphabetical 2.0.1`, `is-alphanumerical 2.0.1`, `is-decimal 2.0.1`, `is-fullwidth-code-point 3.0.0`, `is-hexadecimal 2.0.1`, `is-plain-obj 4.1.0`, `js-yaml 4.3.3`, `jsonfile 6.2.1`, `lazy-val 1.0.5`, `locate-path 5.0.0`, `lodash.escaperegexp 4.1.2`, `lodash.isequal 4.5.0`, `longest-streak 3.1.0`, `markdown-table 3.1.0`, `mdast-util-find-and-replace 3.0.5`, `mdast-util-from-markdown 2.1.0`, `mdast-util-gfm 3.1.0`, `mdast-util-gfm-autolink-literal 2.1.2`, `mdast-util-gfm-footnote 2.1.0`, `mdast-util-gfm-strikethrough 2.0.1`, `mdast-util-gfm-table 2.0.1`, `mdast-util-gfm-task-list-item 2.0.1`, `mdast-util-mdx-expression 2.0.1`, `mdast-util-mdx-jsx 3.2.2`, `mdast-util-mdxjs-esm 2.0.1`, `mdast-util-phrasing 4.1.0`, `mdast-util-to-hast 13.2.2`, `mdast-util-to-markdown 2.2.6`, `mdast-util-to-string 4.0.0`, `micromark 4.0.3`, `micromark-core-commonmark 2.0.4`, `micromark-extension-gfm 3.0.0`, `micromark-extension-gfm-autolink-literal 2.1.0`, `micromark-extension-gfm-footnote 2.1.0`, `micromark-extension-gfm-strikethrough 2.1.0`, `micromark-extension-gfm-table 2.1.2`, `micromark-extension-gfm-tagfilter 2.0.0`, `micromark-extension-gfm-task-list-item 2.1.0`, `micromark-factory-destination 2.0.1`, `micromark-factory-label 2.0.1`, `micromark-factory-space 2.1.0`, `micromark-factory-title 2.0.1`, `micromark-factory-whitespace 2.0.1`, `micromark-util-character 2.1.1`, `micromark-util-chunked 2.0.1`, `micromark-util-classify-character 2.0.1`, `micromark-util-combine-extensions 2.0.1`, `micromark-util-decode-numeric-character-reference 2.0.2`, `micromark-util-decode-string 2.0.1`, `micromark-util-edit-map 1.0.0`, `micromark-util-encode 2.0.1`, `micromark-util-html-tag-name 2.0.1`, `micromark-util-normalize-identifier 2.0.1`, `micromark-util-resolve-all 2.0.1`, `micromark-util-sanitize-uri 2.0.1`, `micromark-util-subtokenize 2.1.0`, `micromark-util-symbol 2.0.1`, `micromark-util-types 2.0.3`, `ms 2.1.3`, `node-addon-api 7.1.1`, `node-pty 1.1.0`, `p-limit 2.3.0`, `p-locate 4.1.0`, `p-try 2.2.0`, `parse-entities 4.0.2`, `path-exists 4.0.0`, `pngjs 5.0.0`, `property-information 7.2.0`, `qrcode 1.5.4`, `radix-ui 1.9.1`, `react 19.3.1`, `react-compiler-runtime 1.0.0`, `react-dom 19.3.1`, `react-markdown 10.1.0`, `react-remove-scroll 2.7.2`, `react-remove-scroll-bar 2.3.9`, `react-style-singleton 2.2.3`, `remark-gfm 4.0.1`, `remark-parse 11.0.0`, `remark-rehype 11.1.2`, `remark-stringify 11.0.0`, `require-directory 2.1.1`, `scheduler 0.28.0`, `sonner 2.0.8`, `space-separated-tokens 2.0.2`, `string-width 4.2.3`, `stringify-entities 4.0.5`, `strip-ansi 6.0.1`, `style-to-object 2.0.2`, `tailwind-merge 3.7.3`, `tiny-typed-emitter 2.1.0`, `trim-lines 3.0.1`, `trough 2.2.0`, `unified 11.0.5`, `unist-util-is 6.0.1`, `unist-util-position 5.0.0`, `unist-util-stringify-position 4.0.0`, `unist-util-visit 5.2.0`, `unist-util-visit-parents 6.1.0`, `universalify 2.0.1`, `use-callback-ref 1.3.3`, `use-sidecar 1.1.3`, `vfile 6.0.3`, `vfile-message 4.0.4`, `wrap-ansi 6.2.0`, `ws 8.23.4`, `yargs 15.4.1`, `zustand 5.1.0`, `zwitch 2.0.4`

### OFL-1.1

`@fontsource-variable/jetbrains-mono 5.3.1`, `@fontsource-variable/pretendard 5.2.2`

### Python-2.0

`argparse 2.0.1`

## Stored in this repository

| Component | File | License | Copyright |
|---|---|---|---|
| Silero VAD | `native/voice/silero_vad.onnx` | MIT | Silero Team |
| Claude, OpenAI, and Gemini logo paths from Lobe Icons (`@lobehub/icons-static-svg` 1.107.0), unchanged | `src/shared/agent-logos.ts` | MIT | LobeHub |

License texts for Silero VAD, Lobe Icons, and ONNX Runtime are in `licenses/`.

## Built into the dictation helpers

`helpers/koasr` and `helpers/tinyasr` are built from these sources by `scripts/build-dictation-engines.mjs`, which pins the commits. The sources are not changed.

| Component | Commit | License | Copyright |
|---|---|---|---|
| [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) | `fcdf11ce` (v0.6.0) | MIT | The transcribe.cpp authors |
| ggml (inside transcribe.cpp) | same | MIT | The ggml authors |
| miniz (inside transcribe.cpp) | same | MIT | RAD Game Tools, Valve Software, Rich Geldreich, Tenacious Software LLC |
| Silero VAD (inside transcribe.cpp) | same | MIT | Silero Team |
| [TinyASR](https://github.com/dkaraush/tinyasr) | `82df8aaa` | Apache-2.0 | The TinyASR authors |
| Rust standard library (inside the TinyASR helper) | the version used to build | MIT or Apache-2.0 | The Rust Project contributors |

License texts are in `licenses/`. The Apache-2.0 text is the same as Maero's own.

## Downloaded when you choose a dictation engine

These models are not part of Maero. Maero downloads them from Hugging Face when you press Download in settings or first dictate with that engine.

| Model | Source | License |
|---|---|---|
| KoASR-Nano 450M (Q8 GGUF, about 528 MB) | `minpeter/koasr-nano-450m-gguf` | Apache-2.0 |
| TinyASR Korean (about 40 MB, with Silero VAD) | `TelegramMessenger/TinyASR` | Apache-2.0 (Silero VAD: MIT) |
| Whisper large-v3-turbo (about 1.6 GB) | `ggerganov/whisper.cpp` | MIT |

According to its model card, TinyASR was trained primarily on [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) by ESPnet, a corpus of Creative Commons-licensed YouTube audio. The model card gives its license as [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); the dataset page is tagged CC BY 4.0 and says the audio was originally released under CC BY 3.0.

## Downloaded when you agree

Voice chat uses the Supertonic 3 speech model by Supertone Inc. (int8 build from the sherpa-onnx project, about 129 MB). It is not part of Maero. Maero downloads it from the sherpa-onnx releases on GitHub only after you accept its terms. The model is under the **OpenRAIL-M** license, which limits how it may be used. The full text is in `licenses/SUPERTONIC-3-LICENSE.txt` and is shown before the download.

## Installed separately by you

Maero can use these programs, but does not include them: Claude Code, Codex CLI, Gemini CLI, Antigravity CLI, Grok, Muse, ego lite, Open Computer Use, whisper.cpp, and Tailscale. Their own terms apply.

## Trademarks

Claude, Codex, Gemini, ego lite, and other product names belong to their owners. They are used only to say what Maero works with.
