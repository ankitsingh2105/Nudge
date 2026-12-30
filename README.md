# Nudge

**A little bot on your computer that tells you what needs you.**

Nudge lives in your menu bar and on the edge of your screen. When a Slack
message, a ClickUp mention, a meeting or a task needs you, the bot hops,
rings and says so — one click takes you straight there.

<p align="center"><a href="https://ankitsingh2105.github.io/Nudge/"><img src="docs/demo-poster.png" alt="Watch the Nudge demo video" width="640"></a><br><b></b></p>

| Slack | ClickUp | Tasks |
|---|---|---|
| <img src="docs/slack.png" width="280"> | <img src="docs/clickup.png" width="280"> | <img src="docs/tasks.png" width="280"> |

| Timer | Calendar | Smart search |
|---|---|---|
| <img src="docs/timer.png" width="280"> | <img src="docs/calendar.png" width="280"> | <img src="docs/search.png" width="280"> |

| Trending | Artifacts | Settings |
|---|---|---|
| <img src="docs/trending.png" width="280"> | <img src="docs/artifacts.png" width="280"> | <img src="docs/settings.png" width="280"> |

<sub>Screenshots use made-up demo data (`--demo`), except the trending list, which is the real public one. Demo narration voice: ElevenLabs.</sub>

Everything runs on your own computer. Your tokens, tasks and calendar sign-in are
stored in `~/Library/Application Support/pulse-desktop/` (Mac) or
`%APPDATA%\pulse-desktop\` (Windows), never in this folder,
so sharing the code shares none of them.

## Features

**Smart search** (⌕, ⌘F, or Ctrl+F on Windows)
- Ask in plain words: "what did Maya say about the 1:1s"
- A name narrows to that person; the rest is matched by meaning, not keywords
- Searches everything Nudge has kept, plus a one-time 6-month backfill of Slack and ClickUp — not just the 14-day feed
- Runs fully on your computer with a small bundled model (all-MiniLM-L6-v2); nothing is sent anywhere
- Optional written answer above the results ("Maya said that …" or "no message found …"): add your own Anthropic, Gemini or OpenAI key in settings. Off by default; when on, each search sends the question and its top matches to that provider

**Slack**
- Your @mentions and DMs in one feed, with names instead of user IDs
- Reply from Nudge, threaded under the message, sent as you
- Open any message straight in Slack in the browser
- Mute a channel with one click; unmute it in settings
- Team attendance roll-calls are filtered out automatically

**ClickUp**
- Comments that @mention you, and tasks assigned to you
- Reply to a mention from Nudge, or open the task in ClickUp

**Meetings (Google Calendar)**
- Rings one minute before every meeting, whatever you clicked earlier
- Keeps ringing if you miss it: every 30 seconds, then every 2 minutes
- Join the call in one click from the alarm

**Tasks**
- Quick local to-dos with a start time and a duration
- Alarm when a task is due, with snooze, extend and done

**Timer**
- A stopwatch with laps, and a countdown timer with presets, a typed length (`90`, `1:30`, `45s`, `1h30m`) and an optional label
- Both keep running in the menu bar with the panel shut, and across a quit; the countdown rings like a task alarm when it reaches zero

**Trending**
- Today's top GitHub and Hugging Face repositories
- A reminder at 10:00 and 11:00 every day to look at them

**Artifacts**
- Save links you want to keep, with a title

**The widget**
- A small animated bot that sits on the edge of your screen
- Says what needs you ("hi! you have a meet to join") and moves like an alarm
- One click opens Nudge on the tab the alert was about
- Drag it to any edge; choose its colour and the theme colour in settings

**Everything else**
- Lives in the menu bar (system tray on Windows); ⌥⌘P (Ctrl+Alt+P on Windows) opens it from anywhere
- Light and dark theme
- System notifications and sounds, each can be turned off
- Runs only on your computer: your tokens and data never leave it

## Build and install (macOS)

For Windows, see [Windows](#windows) below.

Needs macOS 14 or later and Node 20 or later (`node -v`).

```bash
npm install
npm run build
npx electron-builder --mac --arm64 --dir -c.mac.identity=null --publish never
```

On an Intel Mac, use `--x64` instead of `--arm64`; the app then lands in
`dist/mac/` instead of `dist/mac-arm64/`.

Sign the app for this Mac (it is not signed with an Apple developer ID), then
copy it to Applications:

```bash
codesign --force -s - dist/mac-arm64/Nudge.app/Contents/Resources/pulse-calendar
codesign --force --deep -s - dist/mac-arm64/Nudge.app
osascript -e 'quit app "Nudge"'
ditto dist/mac-arm64/Nudge.app /Applications/Nudge.app
open /Applications/Nudge.app
```

## Windows

Status: the Windows build is set up but has **not been tried on a real Windows
machine yet**. Expect rough edges, and treat the first run as a test.

To build the installer (Windows 10 or 11, 64-bit, Node 20 or later), either:

- on a Windows PC run `npm install`, then `npm run pack:win`; or
- on GitHub open Actions → **Windows build** → **Run workflow**, and download
  the installer from the finished run.

The build on your own PC must be run from a terminal opened with "Run as
administrator", or with Windows Developer Mode switched on (Settings → System →
For developers). Without one of those the build stops with "Cannot create
symbolic link", because a tool it downloads to set the app icon contains
symbolic links, which Windows only lets administrators create. The GitHub route
needs neither.

The installer is `dist/Nudge-Setup-<version>-x64.exe`. It is not signed, so
Windows SmartScreen will warn about an unknown publisher on first run.

What is different from the Mac:

- There is no "through this Mac" calendar route. Connect the calendar with
  Google sign-in or the iCal link instead.
- The hotkey that opens Nudge is Ctrl+Alt+P.
- Smart search needs the Microsoft Visual C++ 2015-2022 runtime (x64). The
  GitHub build ships it inside the app. A build made on your own PC does not,
  so if smart search fails there, install that runtime from Microsoft.

## Getting updates

Nudge does not update itself. To get the latest version, pull the code and run
the build and install steps again:

```bash
git pull
```

Your settings, tokens and tasks survive a reinstall.

## Connecting your accounts

In Claude Code, open this repo and run **/set-nudge**: it walks you through
installing Nudge and connecting everything below, including the calendar
traps.

Each person connects their own accounts. Never share a token: it would show
your messages to someone else and let them reply as you.

- **Slack** — needs your own User OAuth Token (`xoxp-…`) from the
  `claude-bot` Slack app. Ask its owner to add you as a collaborator, then on
  api.slack.com/apps → claude-bot → OAuth & Permissions press
  **Reinstall to DigiStay** (any quiet channel for the webhook question), allow
  it, and copy the **User OAuth Token**. Paste it in Nudge → settings (⚙) →
  **connect / update slack & clickup**.
- **ClickUp** — your personal API token (`pk_…`): ClickUp → Settings → Apps →
  API Token. Paste it in the same place.
- **Google Calendar** — in the cal tab choose "choose the downloaded client
  file", pick the Nudge OAuth client file (ask whoever set up the Google Cloud
  project for it), and sign in with your own digistay.ai Google account.

## Developing

```bash
npm run dev      # run from source with hot reload
npm test         # unit tests
npm run typecheck
```

`build/native/pulse-calendar` (the Mac calendar reader) is committed, so Xcode
is not needed. To rebuild it after changing `native/pulse-calendar.swift`, run
`npm run build:native` (needs the Xcode command-line tools).
