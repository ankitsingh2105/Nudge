---
name: nudge-setup
description: Install Nudge (the menu-bar bot for Slack, ClickUp, meetings, tasks and timers) on this computer and connect the person's own accounts. Clones the source, builds and installs the app, then walks through Slack, ClickUp and Google Calendar, checking each step in Nudge's log. Use for /nudge-setup, "set up nudge", "install nudge", "update nudge", "connect slack/clickup/calendar to nudge", or when Nudge misbehaves after setup.
---

# /nudge-setup

Get Nudge running for the person at this computer, with **their own**
accounts. Work through the steps in order. Each step ends with a check you
run yourself; do not move on until it passes.

Source: https://github.com/ankitsingh2105/Nudge · Site: https://nudgedesktop.netlify.app

## Ground rules (read first)

- **Never type, paste, read or print a token or secret.** The person pastes
  their Slack and ClickUp tokens and their Google client details into Nudge
  themselves. You only check that a connection works.
- **Never reuse someone else's token.** A Slack user token acts as whoever
  created it: their DMs, and replies sent under their name.
- Don't create accounts or apps, approve OAuth screens, or accept terms for
  the person. Say which button to press and wait for them.
- Nudge keeps its data in `~/Library/Application Support/pulse-desktop/`
  on a Mac and `%APPDATA%\pulse-desktop\` on Windows. Its log is
  `nudge.log` in that folder. **Read the end of the log before guessing.**
  Read nothing else in that folder; the other files hold the person's
  tokens and data.
- There is no installer to download. Nudge is built from source, which takes
  a few minutes and downloads the npm packages and a small search model.

## 0. Before you start

1. Ask which computer this is if you can't tell: macOS (step 1) or Windows
   (the Windows section at the end).
2. Check the tools: `node -v` must be 20 or later, and `git --version` must
   work. On a Mac, `sw_vers -productVersion` must be 14 or later. If
   something is missing, tell the person what to install and stop.
3. Find the code. Ask where it is or where to put it (default `~/Nudge`).
   - If that folder has a `package.json` with `"productName": "Nudge"`, use
     it and run `git pull` there.
   - If the folder exists and holds something else, ask for another folder.
     Never delete or empty a folder to make room.
   - Otherwise clone into it, putting their folder in place of `~/Nudge`:

```bash
git clone https://github.com/ankitsingh2105/Nudge.git ~/Nudge
```

Run every later command from inside that folder.

## 1. Build and install (macOS)

Run `uname -m`. `arm64` is Apple silicon; `x86_64` is Intel.

Apple silicon, from the repo folder:

```bash
npm install
npm run build
npx electron-builder --mac --arm64 --dir -c.mac.identity=null --publish never
codesign --force -s - dist/mac-arm64/Nudge.app/Contents/Resources/pulse-calendar
codesign --force --deep -s - dist/mac-arm64/Nudge.app
osascript -e 'quit app "Nudge"'
ditto dist/mac-arm64/Nudge.app /Applications/Nudge.app
open /Applications/Nudge.app
```

On an Intel Mac, use `--x64` instead of `--arm64`, and `dist/mac/` instead
of `dist/mac-arm64/` in the three lines that name it.

Notes:

- The app is signed for this Mac only (it has no Apple developer ID), which
  is what the two `codesign` lines do. Don't skip them.
- `osascript -e 'quit app "Nudge"'` closes a copy that is already running.
  It is harmless on a first install.
- Never delete `/Applications/Nudge.app` to "start clean"; `ditto` copies
  over it.

**Check:** `codesign --verify --deep --strict /Applications/Nudge.app`
prints nothing, the green blob is in the menu bar and on the screen edge,
and `nudge.log` ends with a line like `[app] start v… packaged=true`.

## 2. Slack

Nudge needs the person's own **User OAuth Token** (`xoxp-…`). A bot token
(`xoxb-`), an app-level token (`xapp-`) or a signing secret will not work.

1. In Nudge, open settings (⚙) → **connect / update slack & clickup**.
2. Press **create the slack app ↗**. It opens Slack's "create an app" page
   with the right permissions already filled in. They pick their workspace
   and press **Create**.
3. They press **Install to Workspace**, then **Allow**. Some workspaces need
   an admin to approve the app first; if so, they ask their admin and come
   back.
4. Under **OAuth & Permissions** they copy the **User OAuth Token** and
   paste it into **Slack user token** in Nudge, then save.

**Check:** `nudge.log` shows `[slack] identity resolved: @<their handle>`.
If the handle is someone else's, they pasted another person's token.

Right after saving, the screen may show ✗ next to slack and the log
`[slack] error: group DMs need the mpim:read and mpim:history user scopes`.
That is expected with the app made in step 2 and does not mean the token
failed: mentions and one-to-one DMs work. It only means group DMs are not
covered.

If the log shows `missing_scope`, a permission is missing under **User
token scopes** (the second table on OAuth & Permissions, not the bot one).
Add it, reinstall the app, and paste the new token.

Group DMs are optional. To get them, they add `mpim:read` and
`mpim:history` under **User token scopes**, reinstall the app, and paste
the new token.

## 3. ClickUp

1. In ClickUp, **switch to the workspace they actually work in first**. A
   token only sees the workspaces of the account that created it.
2. Press **open clickup api settings ↗** in Nudge (ClickUp → Settings →
   Apps → API Token) and copy the `pk_…` token.
3. Paste it into **ClickUp API token** on the same Nudge screen and save.

**Check:** `nudge.log` shows `[clickup] identity resolved: …` naming the
right workspace. The first scan of recent comments takes a few minutes;
that is normal.

Skip steps 2 or 3 if the person doesn't use that service. Nudge works with
either, both or neither.

## 4. Google Calendar (meeting alarms)

Open the **calendar** tab in Nudge. Route a is shown first. Routes b and c
are behind **two other ways (many companies switch these off)**; on Windows
it reads "one other way" and the secret address is lettered b. Try them in
this order.

**a · sign in with google** (works for most people). Google has no
ready-made sign-in for a personal app, so the person makes one once, about
five minutes in their browser. The calendar tab lists the steps and each
button opens the right page: create a project, enable the Google Calendar
API, set up the Google Auth Platform, and create a client of type
**Desktop app**. They then either paste the Client ID and Client secret
into Nudge, or press Download JSON and use **already set up? choose the
downloaded client file**. Finally they press **sign in with google** and
allow read-only calendar access.

- Don't open or print the downloaded client file.
- Nudge's own steps are written for a work account with audience
  **Internal**. If Internal is not offered, the project is not inside their
  company's organisation; they pick the company as the organisation when
  creating the project. A personal Gmail account has no Internal choice,
  and Nudge's steps do not cover that case; use route b or c instead.
- An error that mentions a `"Desktop app"` client or a `"Web application"`
  client means the client was made with the wrong type. Make a new one of
  type Desktop app.

**b · through this mac** (Mac only). They press **open internet accounts**
and add their Google account (Add Account → Google), then press **use this
mac's calendar** and choose **Allow Full Access**. Some companies block adding a work
account to macOS.

**c · secret address**. In Google Calendar: Settings → their name under
"Settings for my calendars" → Integrate calendar → **Secret address in iCal
format**. Not the Public address above it, which only works for a public
calendar. Many companies switch the secret address off.

**Check:** the calendar tab lists their meetings for the next 7 days. For
route a, `nudge.log` shows `[calendar] connected with Google sign-in — N
events in the next 7 days`.

How meeting alarms behave, so nobody reports these as bugs:

- Nudge rings one minute before the start by default. Settings has
  **ring before a calendar meeting** (on or off) and **first ring** (how
  long before).
- The first button on a ringing alarm reads **join now** when the meeting
  has a call link, otherwise "open in calendar" or "ok". That button or
  **dismiss** stops the alarm.
- A missed alarm rings again every 30 seconds, then every 2 minutes, until
  30 minutes after the start or the end of the meeting, whichever is first.

## 5. Finish

- Settings → **try the widget**: press each button. The bot should move and
  say "hi! you have …".
- Settings → colours: pick the theme and bot colours.
- Smart search (⌕, ⌘F, or Ctrl+F on Windows) works on this computer with no setup. A written
  answer above the results is optional and off by default: it needs the
  person's own Anthropic, Gemini or OpenAI key, pasted by them in settings,
  and then sends each question and its top matches to that provider. Say so
  before they turn it on.
- ⌥⌘P opens Nudge from anywhere (Ctrl+Alt+P on Windows).

## Updating

Nudge does not update itself. In the repo folder run `git pull`, then
repeat step 1. Settings, tokens and tasks survive a reinstall.

## Windows

Needs Windows 10 or 11 (64-bit) and Node 20 or later. From the repo folder:

```bash
npm install
npm run pack:win
```

- Run it from a terminal opened with "Run as administrator", or with
  Windows Developer Mode switched on. Otherwise the build stops with
  "Cannot create symbolic link".
- Or build it on GitHub in their own fork: Actions → Windows build → Run
  workflow, then download the installer from the finished run.
- The installer is `dist/Nudge-Setup-<version>-x64.exe`. It is not signed,
  so Windows SmartScreen warns about an unknown publisher on first run. The
  person decides whether to run it; don't click through the warning for
  them.
- The hotkey is Ctrl+Alt+P. Calendar routes are Google sign-in and the
  secret address; there is no "through this Mac" route.
- Smart search needs the Microsoft Visual C++ 2015-2022 runtime (x64). The
  GitHub build includes it; a build made on their own PC does not.

The person runs the installer themselves. **Check:** `nudge.log` in
`%APPDATA%\pulse-desktop\` ends with a line like `[app] start v…
packaged=true`. Steps 2 to 5 are then the same as on a Mac.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| Blob is gone | Nudge isn't running. Run `open -a /Applications/Nudge.app`. The last timestamp in `nudge.log` is roughly when it stopped. |
| "Nudge is damaged" or it won't open | The `codesign` lines were skipped or failed. Run both again on the built app, then `ditto` it again. |
| `npm run build` fails at fetch-model | The search model download failed. Check the network and run it again. |
| `@U04AB…` or a bare `U…` id instead of a name in Slack | The token lacks `users:read`. Add the user scope, reinstall, paste the new token. |
| `[slack] … missing_scope` | See step 2. |
| ClickUp shows nothing | The token belongs to another workspace. See step 3. |
| Nothing rings | For Slack and ClickUp check settings: **sound** (off by default), **wave the badge**, and notifications. For meetings check **ring before a calendar meeting**. Then the system's notification settings for Nudge. |
