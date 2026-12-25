---
name: set-nudge
description: Set up Nudge (built as Pulse.app) on this Mac — build and install it from this repo, connect the person's own Slack, ClickUp and Google Calendar, and get past the known traps (Slack scopes in the wrong section, Google's public iCal address, Workspace accounts that macOS can't add). Also the first stop when Nudge misbehaves after setup. Use for /set-nudge, "set up nudge", "install nudge", "connect slack/clickup/calendar to nudge", "nudge calendar not working".
---

# /set-nudge

Get Nudge running for the person at this Mac, with **their own** accounts.
Work through the steps in order, checking each one before moving on. Each
step ends with a check you run yourself.

## Ground rules (read first)

- **Never type, paste or read a token or secret for the person.** They paste
  Slack/ClickUp tokens and choose the Google client file themselves, inside
  Nudge. Don't print token values; check only that one is saved and works.
- **Never reuse someone else's token.** A Slack user token acts as whoever
  created it: their DMs, replies sent under their name. Everyone makes their own.
- Nudge keeps all its data in `~/Library/Application Support/pulse-desktop/`.
  Its log is `pulse.log` there. **Read the log before guessing.** Every
  connection writes a line you can check.
- Don't change Slack app settings, approve OAuth screens, or accept Google
  terms on the person's behalf. Tell them which button to press and wait.

## 1. Build and install

Needs macOS 14+ and Node 20+. From the repo root:

```bash
npm install
npm run build
npx electron-builder --mac --arm64 --dir -c.mac.identity=null --publish never
codesign --force -s - dist/mac-arm64/Pulse.app/Contents/Resources/pulse-calendar
codesign --force --deep -s - dist/mac-arm64/Pulse.app
osascript -e 'quit app "Pulse"'
ditto dist/mac-arm64/Pulse.app /Applications/Pulse.app
open /Applications/Pulse.app
```

On an Intel Mac use `--x64` and `dist/mac/` instead. To update later:
`git pull`, then repeat these steps. Settings and tokens survive.

**Check:** the green blob is in the menu bar and on the screen edge, and
`pulse.log` ends with `[app] start … packaged=true`.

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

**Check:** `pulse.log` shows `[slack] ok: connected as @<their handle>`.
If the handle is someone else's, they copied another person's token. Have
them reinstall the app themselves.

## 3. ClickUp

1. In ClickUp, **switch to the workspace they actually work in first**. A
   token only sees the workspaces of the account that created it.
2. Settings → Apps → **API Token** → copy the `pk_…` token.
3. Paste it into **ClickUp API token** on the same Nudge screen and save.

**Check:** `pulse.log` shows `[clickup] identity resolved: …` naming the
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
| Mac calendar (macOS Internet Accounts) | Adding the Google Workspace account to macOS gets blocked: Google asks for a `g.co/sc` security code, and "try another way" also fails. Nudge can read the Mac calendar, but there's nothing in it. |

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

**Check:** `pulse.log` shows `[calendar] connected with Google sign-in — N
events in the next 7 days`, and the cal tab lists their meetings.

**How meeting alarms behave** (so nobody files these as bugs):
- Rings 1 minute before the start (settings → meetings), and macOS
  notifications must be allowed for Pulse.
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
| Widget gone | Nudge isn't running (`pgrep -f Pulse.app`). Run `open -a /Applications/Pulse.app`, then read the end of `pulse.log` to see when it stopped. |
| First click on the widget does nothing | Old build: macOS used the click to bring the app forward. Fixed. Update. |
| Slack "open" shows "Launching DigiStay" | Old build; it now opens Slack in the browser. Update. |
| `<@U…>` instead of names in Slack | Old build, or the token lacks `users:read`. |
| `[slack] … missing_scope` | A user scope is missing (step 2). Add it, reinstall, paste the new token. |
| `no space left on device` in the log | The Mac's disk is full, so Nudge can't save. Free up space. |
| Nothing rings at all | Check settings: sound, ring on new, macOS notifications. Check System Settings → Notifications → Pulse. |
