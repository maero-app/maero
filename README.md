# Maero

[한국어](README.ko.md)

**Run AI coding agents on your Mac, and approve what matters from your phone.**

Maero is a macOS desktop app for working with Claude Code, Codex, and Gemini in one place. Agents can split up work and use a browser. They are told to ask you before sensitive steps, and you can answer on your Mac or on your phone.

It comes with a built-in browser, so there is nothing extra to install. You can also install [ego lite](https://lite.ego.app/) yourself and choose it instead.

> Preview software. Agents can run commands and change files on your Mac. Start with a folder you have backed up.

## What it does

- **Chat with agents.** Use Claude Code, Codex, and Gemini side by side, each with its own sign-in. Attach files and images.
- **Split bigger work.** An orchestrator hands tasks to several agents, shows them as a graph, and collects the results.
- **Change the AI mid-chat.** Continue a chat or an orchestration with Claude, GPT, or Gemini. See [Changing the AI or account](#changing-the-ai-or-account).
- **Organize by project.** Each project is a folder with its own chats. You can move a chat to another project in the list without changing its working folder.
- **Use the browser.** Agents work in the built-in browser, or in ego lite if you choose it. You can watch, take over, and hand control back.
- **Control Mac apps.** Off by default. With [Open Computer Use](https://www.npmjs.com/package/open-computer-use) installed separately, agents can read and operate other Mac apps, and some parts of Maero itself. See [Letting agents operate Maero](#letting-agents-operate-maero).
- **Choose how much agents ask.** Pick Bypass, Auto, or Manual for everything or for one chat. Approval cards appear on your Mac, and on your phone once you connect it. See [Approvals](#approvals).
- **See what is running.** Subagents and background commands show up in the chat and the graph. Fold panes you don't need, and get a Mac notification when an approval is waiting.
- **Follow along on your phone.** A web app shows your chats and requests, with push notifications and an optional Face ID lock.
- **Move fast.** Press ⌘K to find a project or chat, and **Send now** to reach an agent without waiting for its turn to end. See [Shortcuts](#shortcuts).
- **See what your Mac is doing.** The status bar shows CPU and memory use. Open it to see which chat is using them.
- **Use slash commands.** Type `/` in the message box, on your Mac or your phone. See [Slash commands](#slash-commands).
- **Connect another Mac.** Use the chats on your other Mac from this one, or let one Mac's agents hand work to the other. See [Connecting another Mac](#connecting-another-mac).
- **Dictate.** Speech is turned into text on your Mac with the engine you choose: Whisper, KoASR-Nano, TinyASR, or Apple's on-device recognition.
- **Talk with agents.** Voice chat listens, answers aloud, and hands work to a chat, on your Mac or your phone. Korean only for now, and off by default. See [Voice chat](#voice-chat).
- **Control the Mac by voice.** With hands-free on, voice chat opens apps, sites, and folders, changes the volume, and works in other Mac apps for you. See [Hands-free](#hands-free).
- **Also included:** a terminal, one place to see and switch accounts, usage display, and your own rules for every session.

The app is available in English and Korean. Some status messages in dictation, and the instructions Maero gives to agents, are Korean only.

Grok and Muse can be turned on in settings if you have your own account. Muse has not been tested with a real account.

## Requirements

- A Mac with Apple silicon. There is no build for Intel Macs.
- macOS 13 or later. Development and testing happen on macOS 27; older versions have not been tested.
- At least one of these, installed and signed in:
  - [Claude Code](https://code.claude.com/docs)
  - [Codex CLI](https://github.com/openai/codex)
  - [Antigravity CLI](https://antigravity.google/) for Gemini
- Optional: [ego lite](https://lite.ego.app/download)
- For voice chat: macOS 26 or later, and Claude Code

Usage counts toward your own plan or API account with each provider.

## Install

1. Download the `.dmg` for Apple silicon from [Releases](https://github.com/maero-app/maero/releases).
2. Open it and drag Maero to your Applications folder.
3. Install and sign in to at least one of the agent tools above. Maero does not include them, and it shows the install command for any that are missing.

## Build from source

You need Node.js 22.12 or later and the Xcode command line tools.

```bash
git clone https://github.com/maero-app/maero.git
cd maero
npm ci
npm run build
npm start
```

## First steps

The first time you open Maero, it walks you through three steps: choose a language, check that your agent tools are installed and signed in, and see a few short cards on how it works. You can skip all of it. To see it again, use **Help › Show how it works**, **Settings › General** (How it works), or **Settings › Accounts & AI** (Check your setup). Maero checks sign-in only through each tool's own status command and does not read sign-in files.

1. Maero looks for the agent tools in your `PATH`, then in the Homebrew folders, `~/.local/bin`, and the usual npm, nvm, fnm, Volta, Bun, pnpm, mise, and asdf folders. If yours are somewhere else, set `MAERO_CLAUDE_BIN`, `MAERO_CODEX_BIN`, `MAERO_AGY_BIN`, or `MAERO_GEMINI_BIN` to the full path.
2. Agents work in `~/Documents/Maero` unless you choose another folder. Maero creates it when it is first needed. Change the default in **Settings › General**.
3. Agents start with the built-in browser. ego lite is used only if you choose it in **Settings › Advanced**, even when it is installed. A browser setting saved by 0.1.3 or earlier is kept.
4. If there is something agents should follow in every chat, write it as an absolute rule in **Settings › Rules**, on your Mac or a connected phone. Rules apply to chats you open after you save. Agents are told the rules, but Maero does not enforce them.
5. Start a chat, or create an orchestrator for bigger work.

## Changing the AI or account

**AI.** Open the model menu next to the message box, pick Claude, GPT, or Gemini, and then a model. The change happens after the current turn and any background commands finish. If you change an orchestrator's AI, its workers follow from their next instruction, except workers that were created for a specific AI. Maero never changes the AI by itself.

- The new AI can't read the old AI's session, so Maero sends it a written summary of the chat so far. Long chats are shortened. **That text goes to the company behind the AI you choose.**
- If the new AI can't continue, Maero goes back to the previous one and keeps your message.

**Default models.** Choose the model and reasoning effort that new chats start with, for each AI, under **New chat defaults** in **Settings › Accounts & AI**, on your Mac or a connected phone. A model set for a project comes first, and chats you already have keep theirs.

**Accounts.** **Settings › Accounts & AI** lists Claude, GPT, and Gemini. Open one to see its accounts, their usage, and the one in use. Choosing an account applies to every chat with that AI, from each chat's next message. A Claude chat with background commands switches after they finish. If its current account is at its limit, messages you send wait in the queue and then go to the new account. To switch without waiting, choose **Stop commands and switch now** above the message box. Maero never picks an account on its own. The past history of those chats goes to the new account, and an admin of a company or team account may be able to see it. The Antigravity CLI supports one sign-in, so Gemini accounts can't be switched with it. Switching between two GPT accounts has not been tried with real accounts.

You can do both from a connected phone. If the app lock is on, the phone asks for Face ID.

## Using ego lite

ego lite is a separate app from another company, with its own terms. Maero does not include it. Install it from the [official page](https://lite.ego.app/download), or with Homebrew, and then choose it under **Browser agents use** in **Settings › Advanced**:

```bash
brew install --cask ego-lite
```

On first launch, ego lite offers to import Chrome data and installs skills in your agent folders.

## Connecting your phone

Open the remote panel, turn on remote access, and scan the QR code. Remote access is off by default. There are two usual ways to connect:

- **Tailscale.** Works away from home. Tailscale must be on for both devices.
- **Same Wi-Fi.** Maero serves HTTPS with its own certificate, which you install on your phone.

The default port is 4787.

If Maero misbehaves, tap **Settings › Restart maero on the Mac** on your phone. It shows what will be interrupted and asks once. If Maero on the Mac is closed or completely frozen, you have to open it on the Mac. On the Mac, choose **Restart maero** in the command palette.

Only iPhone has been tried.

## Connecting another Mac

Two Macs running Maero can connect over Tailscale. Work always runs on the Mac that owns the chat, and the two chat lists stay separate.

1. On the Mac you want to reach, turn on remote access. Then open **Settings › Phone › Connect another Mac** and copy the link. It works once, within 5 minutes. Anyone who has the link can use that Mac's chats, so don't share it.
2. Paste the link in the same place on this Mac. The other Mac appears in the list on the left.

You can then read its chats, send messages, start and stop chats, and answer approvals that Maero can tell are low risk. Everything else is **off until you turn it on for that Mac**, in **Settings › Phone** (device list) on the Mac being reached:

| Switch | What it allows |
|---|---|
| View files | See and download files in registered projects. Hidden and secret files are left out. |
| Terminal | Open and use terminals. This gives **full control of that Mac**. |
| Take work | The other Mac's agents can start chats in your projects and collect the results. Work runs in Auto at most, even if your default is Bypass. |
| Risky approvals | Approvals such as running commands or touching files outside the project can also be allowed from the other Mac. |

Turning on any of the last three asks for Touch ID or your Mac password. While **Risky approvals** is off, chats the other Mac opens, and work it adds a message to, run in Auto at most, even if this Mac is set to Bypass. You can always deny from either Mac.

To hand off work, also turn on **Let this Mac’s AI hand off work** on the Mac that sends it. Then tell a new orchestration which Mac and project to use.

Saved passwords, PINs, and values shown only to you can't be entered or seen from another Mac. To disconnect, remove the Mac from the device list. This has been tested with simulated connections, not yet with two real Macs.

## Slash commands

Type `/` to see the commands you can use in this chat. In Claude chats the list includes the commands and skills Claude Code reports, such as `/compact` and `/clear`. In every chat, `/model`, `/usage`, and `/status` open the matching screen in Maero. Commands that need a terminal or change the CLI's own settings are left out.

The list from Claude Code appears after the first message in a folder. While a long chat is being compacted, Maero shows that and how long it has taken.

## Shortcuts

See and change every shortcut in **Settings › Shortcuts**.

| Default | What it does |
|---|---|
| Control+Option+M | Bring Maero to the front from any app, and hide it again |
| ⌘K | Find a project, a chat, or a command |
| ⌘, | Open settings |

The first one works in every app and is on by default. Turn it off in **Settings › Shortcuts** if another app uses the same keys.

## Dictation

```bash
brew install whisper-cpp
```

The default engine is Whisper. The first use downloads a speech model of about 1.6 GB.

Choose another engine in **Settings › Voice**. The others don't need Homebrew, and the change applies from your next dictation, on your Mac and your phone.

| Engine | Download | Notes |
|---|---|---|
| Whisper | 1.6 GB | Uses your vocabulary list as hints |
| KoASR-Nano | 528 MB | Made for Korean |
| TinyASR | 40 MB | Made for Korean. The smallest |
| Apple | None | Shows text while you speak |

If no engine can convert what you said, Maero keeps the recording in `~/Library/Application Support/Maero/dictation-failed` (the latest 20).

If your phone's recording can't be converted, install `ffmpeg` with Homebrew. Most phones don't need it.

## Voice chat

Voice chat needs macOS 26 or later and **speaks and understands Korean only** for now. On older versions the menu is dimmed.

1. Turn it on in **Settings › Voice**, or click the voice chat icon at the top right.
2. Read the terms of the speech model and agree. Maero then downloads about 129 MB. If you skip this, answers appear as text only.
3. Speak. Short questions are answered right away. Work goes to the chat you are viewing, and a short summary is read to you when it is done. Say "멈춰" (stop) to stop work in progress.

On your phone, open a chat and tap the voice button. Your Mac has to be on, with voice chat turned on. The Mac and the phone can't use it at the same time.

Speech recognition and the voice both run on your Mac, and recordings are not kept. The text of what you say goes to Claude and counts toward your plan.

The speech model has its own license with use restrictions (OpenRAIL-M).

### Hands-free

Hands-free lets you control other Mac apps by speaking during voice chat. It is **off every time Maero opens**. Turn it on with the switch in the voice chat bar, or say "핸즈프리 켜 줘". On your phone, use the switch on the voice chat screen and confirm. It turns off when the phone's voice chat ends.

- **Works right away:** opening an app, a website, or a common folder, and changing the volume. For example, "계산기 열어 줘" or "볼륨 30으로 맞춰 줘".
- **Needs Mac app control:** everything else, such as "메모 앱에 우유 사기라고 적어 줘". Install [Open Computer Use](https://www.npmjs.com/package/open-computer-use), turn on Mac app control in **Settings › Advanced**, and allow the engine **Accessibility** and **Screen & System Audio Recording** in macOS System Settings. If something is missing, Maero tells you what it is.
  - Scrolling, going back or forward, switching tabs, play and pause, and pressing a button whose name appears only once happen right away, without the AI. For example, "아래로 내려 줘", "다음 탭", or "장바구니 눌러 줘". Buttons such as send, delete, pay, and sign in are never pressed this way.
- **Never controlled:** terminals, Keychain and password apps, other agent apps, and Maero itself.
- **To stop:** say "멈춰", or turn hands-free off.

The text of the app screens it works in goes to Claude and counts toward your plan. When Mac app control is also on, Maero reads the text of the frontmost app while you speak, so it can respond faster. If you asked it to work in an app, that text goes to Claude; otherwise it is discarded without being sent. The apps listed above as never controlled are not read. The rules in [Approvals](#approvals) apply here too, but Maero's code does not enforce them.

## Letting agents operate Maero

When **Mac app control** is on, an agent can also click and type in Maero's own window, for example to open a chat, use a terminal tab, or change the zoom. Hands-free voice control can't do this.

While an agent is operating the screen, Maero refuses anything only you should do: allowing an approval, changing approval modes, rules, accounts, or device access, entering or showing saved passwords, adding or deleting the Apple push key, deleting the voice model, installing an update, and quitting. Your own clicks on those are refused too until the agent finishes. Denying a request always works. A message the agent sends this way is marked as written by AI, and it can't raise that chat above the agent's own approval mode.

## Saved passwords

Agents can fill a password into a web page without seeing it. The value stays in the macOS keychain. There is no screen for adding one yet, so use Terminal. The command asks for the value after you run it:

```bash
security add-generic-password -U -s io.github.maero-app.maero.secrets -a EXAMPLE_PASSWORD -j "What it is for" -w
```

`EXAMPLE_PASSWORD` is the name you tell the agent. Use capital letters, digits, and underscores.

Each password is limited to certain sites.

- The list starts empty, and the password is **tied to the first site it is filled on**. After that, Maero refuses other sites and tells the agent why. It does not ask the first time, so give an agent the name only for work on the right site, or add the site beforehand.
- See, add, and remove sites in **Settings › Advanced › Sites for saved secrets**. Agents and phones can't change the list.
- Only the exact address counts. If a service signs you in at several addresses, add each one or write `*.example.com`. Domains where different people own the subdomains, such as `github.io`, can't be allowed as a whole.

## Entering a PIN yourself

When a page asks for a PIN, the agent can hand that step to you. A card opens on your Mac and on your connected phone, and Maero taps the page where you tapped. This also works for on-screen keypads that shuffle their digits. The agent is told only whether you finished, canceled, or ran out of time. Maero doesn't save the digits.

Some payment pages go through right after the last digit. Agents are told to get your approval first, but Maero's code does not enforce it.

## Showing a value only to you

You can ask an agent to show a saved password, a command's output, or the code for connecting a new phone "in a popup". The value appears on a card in the Maero window or on your connected phone after you select **Show**. The agent is told only whether you saw it. If you copy the value, Maero clears it from the clipboard after 60 seconds, unless you have copied something else.

This keeps the value out of the chat. It does not stop an agent from running the same command and reading the output itself.

## Approvals

An approval card appears in two cases only: the agent's own CLI asks for permission, or the agent calls Maero's approval tool. Maero does not read commands or buttons and decide to stop them.

**Modes.** Set the default in **Settings › Approvals**. Use the menu next to the message box to change one chat. On a connected phone, use the mode button at the top of a chat, or **Settings › Approvals**. Only turning on Bypass asks you to confirm. Workers follow their orchestrator.

| Mode | What happens |
|---|---|
| Bypass | The CLI runs everything without asking, including deleting files, running commands, and sending data out. One wrong step can't be undone. Use it only for work you could afford to lose. |
| Auto (default) | The CLI decides for itself. Claude Code asks when it thinks it should. Codex and Gemini workers can't ask while running, so they send no permission cards. |
| Manual | Claude Code asks for every permission it would normally ask for. Codex works as in Auto. Gemini skips anything it would have to ask about. |

**Protection differs by AI.** The same mode does not give the same protection.

| | Claude Code | Codex (GPT) | Gemini |
|---|---|---|---|
| Permission cards from the CLI | Yes, in Auto and Manual | No | No for chats and workers. An orchestrator you switched to Gemini can send them |
| Reading sensitive folders such as SSH keys and browser profiles | Up to the CLI's permission mode | Blocked, if your Codex version supports it | Blocked by a macOS sandbox. The block has not been checked with the real CLI |

If you want to be asked more often, use Claude Code in Manual. A Gemini orchestrator has been tried with Antigravity CLI, not with the older Gemini CLI.

Maero's own tools (browser, Mac apps, saved passwords, moving files to the Trash) don't trigger a CLI permission card in any mode.

**Things to ask about first.** Every message carries one line telling the agent to get your approval right before payments and transfers, entering your Mac password, sending or posting messages, `git push`, and permanent deletion. You can turn each item off in **Settings › Approvals**. This is an instruction to the AI. **Maero's code does not enforce it**, so an agent that ignores or misreads it won't be stopped.

**Deleting files.** Agents have a tool that moves files in the project to the Trash, where you can get them back. `rm` is not blocked, and **files removed with `rm` are gone for good**. Keep backups or use Git.

## Safety

- Approvals reduce mistakes, but they do not isolate the agents. Agents that can run shell commands have your user account's access.
- Web pages can contain instructions meant to mislead agents. Review requests before you allow them.
- Control of other Mac apps is off by default. Turn it on in the status bar only when you need it.
- Hands-free acts on any voice the microphone picks up. Turn it off when other people or a TV can be heard.

[SECURITY.md](SECURITY.md) explains what Maero does and does not protect against, and how to report a problem privately.

## Privacy

Chats and settings are stored on your Mac, in `~/Library/Application Support/Maero`. Prompts and files you share with an agent go to that agent's provider under its terms. Phone notifications pass through your phone's push service.

If you change the AI or account of a chat, its past conversation goes to the new provider or account.

A signed app checks GitHub for a new version when it opens and once a day, and downloads it in the background. GitHub can see your IP address and your Mac's language. Maero does not send your current version, chats, settings, or a device ID. Nothing is installed until you choose **Restart**, and you can turn off automatic updates in **Settings › General › Updates**. An app run from source does not check.

An iPhone app is in preparation and is not available yet. Its privacy policy is in [PRIVACY.md](PRIVACY.md).

## Not included yet

- A screen for saving passwords. Use the Terminal command in [Saved passwords](#saved-passwords).
- A build for Intel Macs, and a Windows or Linux version.
- A native phone app. The phone uses a web app, and only iPhone has been tried.
- Voice chat in languages other than Korean.
- Approval cards from Codex and Gemini workers.

## Help

Questions and bug reports go to GitHub Issues. See [SUPPORT.md](SUPPORT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The code is licensed under [Apache-2.0](LICENSE). Other components keep their own licenses, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Maero is an independent project. It is not affiliated with, endorsed by, or sponsored by Anthropic, OpenAI, Google, CitroLabs, xAI, or Meta. Product names belong to their owners.
