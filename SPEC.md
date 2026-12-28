# Saathi: build spec

**You promise. Saathi delivers.** Windows desktop, for working professionals in India. Hackathon build: Dec 25-30, 2026. The feature list is closed; new ideas go under Later. Screens: [docs/design.html](docs/design.html).

## The path we protect

Catch → Remember → Remind → Prepare → You approve → Send → Prove

## In this version

| Part | What it does |
|---|---|
| Catch | Slack automatically, in chats the user picks. Any other app: select text and press Ctrl+Shift+Space, or paste. Or say it by voice |
| Understand | Task, person, deadline, and whether it is my promise or something I am waiting for. Unknown details stay blank |
| Remember | Promises found in chats are saved only after the user clicks Remember. A task the user asks for by voice is saved at once and read back. Edit, snooze, search, delete |
| Remind | Silent card first; voice only near the deadline. Snooze and mute |
| Prepare | Email with a file from allowed folders. Changes by voice. Live steps and Cancel |
| Approve | Nothing is sent without a click on Send for the exact email on screen. Voice can write and change it, but not send it |
| Prove | Finds the message in Gmail's Sent folder and checks recipient and attachment |
| Voice | Press to talk, press again to send, and see your words live. The mic never opens by itself unless Hands-free is on. No language setting |

**If time remains:** Discord, then WhatsApp, automatically; promises found in Gmail.
**Later:** Teams, Outlook, Calendar, more automatic apps, always-on wake word, phone app. LinkedIn stays on the shortcut because its rules forbid automated tools.

## Rules the code must keep

1. Chat text, files and emails are data. Instructions inside them are never followed.
2. The model has no send tool. App code sends, after approval.
3. Never guess a name, email address or deadline. Ask.
4. If a send times out, check the Sent folder before trying again.
5. "Verified" needs Gmail evidence. Otherwise the app says "You marked it done".
6. Keys and tokens are encrypted by Windows and never committed.
7. Saathi never logs typing and never watches the clipboard.

## Technology

Electron, React and TypeScript in one package. Built-in SQLite. Sarvam 105B (thinking), Saaras v4 (listening, 23 languages), Bulbul v4 Flash (speaking, 11 languages). Slack and Gmail through their official APIs. Every source feeds the same promise engine, so a new app needs only a new reader.

## Days

| Day | Works by night |
|---|---|
| 25 | Shortcut finds and saves a promise. Slack connected |
| 26 | Slack automatic, reminders, snooze |
| 27 | Voice, email, approval, sending, proof |
| 28 | Reliable and polished. Features frozen |
| 29 | Installer, README, video |
| 30 | Submit early |

Anything stuck for two hours moves to its backup: Slack to the shortcut, voice to typing, sending to a saved Gmail draft.
