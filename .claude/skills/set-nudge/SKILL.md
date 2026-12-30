---
name: set-nudge
description: Set up Nudge on this computer (macOS or Windows) — build and install it from this repo, connect the person's own Slack, ClickUp and Google Calendar, and get past the known traps (Slack scopes in the wrong section, Google's public iCal address, Workspace accounts that macOS can't add, the Windows build's symlink and SmartScreen stops). Also the first stop when Nudge misbehaves after setup. Use for /set-nudge, "set up nudge", "install nudge", "connect slack/clickup/calendar to nudge", "nudge calendar not working".
---

# /set-nudge

Get Nudge running for the person at this computer (macOS or Windows), with
**their own** accounts.
Work through the steps in order, checking each one before moving on. Each
step ends with a check you run yourself.

## Ground rules (read first)

- **Never type, paste or read a token or secret for the person.** They paste
  Slack/ClickUp tokens and choose the Google client file themselves, inside
  Nudge. Don't print token values; check only that one is saved and works.
- **Never reuse someone else's token.** A Slack user token acts as whoever
  created it: their DMs, replies sent under their name. Everyone makes their own.
- Nudge keeps all its data in `~/Library/Application Support/pulse-desktop/`
  on a Mac and `%APPDATA%\pulse-desktop\` on Windows. Its log is
  `nudge.log` there. **Read the log before guessing.** Every
  connection writes a line you can check.
- Don't change Slack app settings, approve OAuth screens, or accept Google
  terms on the person's behalf. Tell them which button to press and wait.

## 1. Build and install

**Detect the platform first.** Run `node -p process.platform`: `darwin` is
macOS (1a), `win32` is Windows (1b). If it is anything else, stop: Nudge
only builds for those two.

### 1a. macOS

Needs macOS 14+ and Node 20+. Run `uname -m`: `arm64` is Apple silicon,
`x86_64` is Intel. From the repo root:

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

On an Intel Mac use `--x64` and `dist/mac/` instead. To update later:
`git pull`, then repeat these steps. Settings and tokens survive.

**Check:** the green blob is in the menu bar and on the screen edge, and
`nudge.log` ends with `[app] start … packaged=true`.

### 1b. Windows

The Windows build is set up but, per the README, has **not been tried on a
real Windows machine yet**. Say so, and treat the first run as a test.

Needs Windows 10 or 11 (64-bit) and Node 20+. It is an NSIS installer
(x64 only). Two ways to build it:

- **On this PC**, from the repo root:

  ```bash
  npm install
  npm run pack:win
  ```

  Run it from a terminal opened with "Run as administrator", or with
  Developer Mode on (Settings → System → For developers). Otherwise it stops
  with "Cannot create symbolic link".
- **On GitHub**, in a repo they can run Actions on: Actions → **Windows
  build** → **Run workflow**, then download the `nudge-windows-installer`
  artifact from the finished run. This route needs neither admin nor
  Developer Mode, and it ships the Visual C++ runtime that smart search needs.

The installer is `dist/Nudge-Setup-<version>-x64.exe`. The person runs it
themselves. It is not signed, so SmartScreen warns about an unknown
publisher; they choose **More info → Run anyway** if they trust the build.
To update later, build a new installer and run it again. Settings and tokens
survive.

Differences from the Mac:

- The hotkey that opens Nudge is **Ctrl+Alt+P**; search is **Ctrl+F**.
- There is no "Mac calendar" route. Use Google sign-in (step 4).
- If smart search fails on a build made on the PC itself, install the
  Microsoft Visual C++ 2015-2022 runtime (x64).

**Check:** Nudge is in the system tray and on the screen edge, and
`%APPDATA%\pulse-desktop\nudge.log` ends with `[app] start … packaged=true`.

## 2. Slack (their own user token)

Nudge needs a **User OAuth Token (`xoxp-…`)** from the workspace's
`claude-bot` Slack app (ID `A0B4BA83YP2`). A bot token (`xoxb-`), an
app-level token (`xapp-`) or the signing secret will not work.

1. **Get added as a collaborator.** Someone already on the app adds them at
   api.slack.com/apps → claude-bot → Collaborators. The workspace is at
   Slack's 10-app limit, so **don't create a new app**; it can't be installed.
2. **Check the scopes:** OAuth & Permissions → **User token scopes** (the
   *second* table) must include `search:read`, `im:read`, `im:history`,
   `mpim:read`, `mpim:history` (group DMs),
   `users:read` and `chat:write`. They already do; only add any that are
   missing.
   - Trap: the first table is **Bot token scopes**. Adding scopes there does
     nothing for Nudge, and plain `search:read` is only offered in the
     user table.
3. **Reinstall to DigiStay** (top of that page), then **Allow**.
   - It asks for a **channel for webhook**. Any quiet channel is fine:
     nothing posts there, and it does not affect slack-bot.
   - Reinstalling does not break the bot token or anyone else's token.
4. Copy the **User OAuth Token** shown at the top. In Nudge open settings
   (⚙) → **connect / update slack & clickup**, paste it into **Slack user
   token**, and save.

**Check:** `nudge.log` shows `[slack] ok: connected as @<their handle>`.
If the handle is someone else's, they copied another person's token. Have
them reinstall the app themselves.

## 3. ClickUp

1. In ClickUp, **switch to the workspace they actually work in first**. A
   token only sees the workspaces of the account that created it.
2. Settings → Apps → **API Token** → copy the `pk_…` token.
3. Paste it into **ClickUp API token** on the same Nudge screen and save.

**Check:** `nudge.log` shows `[clickup] identity resolved: …` naming the
right workspace. After a restart, `clickupMentions` shows "reading recent
comments — N tasks to go" for a few minutes. That's the first scan, and
it's normal.

## 4. Google Calendar (meeting alarms)

**Use the Google sign-in route.** The other two routes usually fail at
digistay.ai, for these reasons:

| Route | What happens at digistay.ai |
|---|---|
| "Public address in iCal format" | Returns **404**. It only works if the calendar is made public. Nudge warns when this address is pasted. |
| "Secret address in iCal format" | **Missing.** The Workspace admin has switched it off. |
| Mac calendar (macOS Internet Accounts; Mac only) | Adding the Google Workspace account to macOS gets blocked: Google asks for a `g.co/sc` security code, and "try another way" also fails. Nudge can read the Mac calendar, but there's nothing in it. |

**Google sign-in:**

1. They need the **Nudge OAuth client file** (`client_secret_….json`) from
   whoever set up the Google Cloud project (project "Pulse", in the
   digistay.ai organisation, Calendar API on, audience **Internal**, so
   only digistay.ai accounts can sign in). It is not in the repo; get it
   sent directly. Don't open or print its contents.
2. In Nudge open the **cal** tab → **already set up? choose the downloaded
   client file** → pick the file.
3. The browser opens Google's sign-in. They sign in with **their own**
   digistay.ai account and allow read-only calendar access.

**Check:** `nudge.log` shows `[calendar] connected with Google sign-in — N
events in the next 7 days`, and the cal tab lists their meetings.

**How meeting alarms behave** (so nobody files these as bugs):
- Rings 1 minute before the start (settings → meetings), and system
  notifications must be allowed for Nudge (macOS: System Settings →
  Notifications; Windows: Settings → System → Notifications).
- Rings even if they opened or dismissed the meeting earlier. Only
  **join now** or **dismiss** on the *ringing* alarm stops it.
- If missed, it re-rings every 30 seconds until 3 minutes after the start,
  then every 2 minutes until the meeting ends (at most 30 minutes in).
- Earlier versions let a click the night before silence the next day's
  alarm. If someone reports a missed alarm, check they're on the latest
  code (`git pull` + rebuild).

## 5. Finish

- Settings → **try the widget** → press each button. The bot should
  move and show "hi! you have …".
- Settings → colours: pick the theme and bot colours they like.
- Mute noisy Slack channels with **[m] mute #channel** on a message.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Widget gone | Nudge isn't running. macOS: `pgrep -f Nudge.app`, then `open -a /Applications/Nudge.app`. Windows: `tasklist /fi "imagename eq Nudge.exe"`, then start Nudge from the Start menu. Read the end of `nudge.log` to see when it stopped. |
| First click on the widget does nothing | Old build: macOS used the click to bring the app forward. Fixed. Update. |
| Slack "open" shows "Launching DigiStay" | Old build; it now opens Slack in the browser. Update. |
| `<@U…>` instead of names in Slack | Old build, or the token lacks `users:read`. |
| `[slack] … missing_scope` | A user scope is missing (step 2). Add it, reinstall, paste the new token. |
| `no space left on device` in the log | The disk is full, so Nudge can't save. Free up space. |
| Nothing rings at all | Check settings: sound, ring on new, macOS notifications. Check the system's notification settings for Nudge (step 4). |
