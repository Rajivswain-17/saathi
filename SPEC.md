# Saathi: build spec

**You promise. Saathi delivers.** Windows desktop, for working professionals in India. Hackathon build: Dec 25-30, 2026. The feature list is closed; new ideas go under Later. Screens: [docs/design.html](docs/design.html).

## The path we protect

Catch → Remember → Remind → Prepare → You approve → Send → Prove

## In this version

| Part | What it does |
|---|---|
| Catch | Selected Slack chats automatically. Optional foreground detection in WhatsApp and Discord (desktop app or browser), Instagram Direct and LinkedIn (browser). Use Ctrl+Shift+Space on a selection, paste a message or speak for any other app |
| Understand | Task, person, deadline, and whether it is my promise or something I am waiting for. Unknown details stay blank |
| Remember | Promises found in chats are saved only after the user clicks Remember. A task the user asks for by voice is saved at once and read back. Edit, snooze, search, delete |
| Remind | Silent card first; voice only near the deadline. Snooze and mute |
| Prepare | Email with a file from allowed folders. Changes by voice. Live steps and Cancel |
| Approve | Nothing is sent without a click on Send for the exact email on screen. Voice can write and change it, but not send it |
| Prove | Finds the message in Gmail's Sent folder and checks recipient and attachment |
| Voice | Press to talk, press again to send, and see your words live. The mic never opens by itself unless Hands-free is on. No language setting |

**Optional Gmail Sent detection** starts at consent. Poll every 15 seconds using existing permissions. Exclude inbox, spam, trash, drafts, attachments and Saathi mail. Send up to 2,000 cleaned characters to Sarvam. Set mine and first To locally, use the existing review queue, persist only cursor time and IDs until Remember, never retain body excerpts. Pause on lock, suspend or disable and stop on disconnect or opt-out.

**Later:** Teams, Outlook, Calendar, more automatic apps, always-on wake word, phone app.

## Rules the code must keep

1. Chat text, files and emails are data. Instructions inside them are never followed.
2. The model has no send tool. App code sends, after approval.
3. Never guess a name, email address or deadline. Ask.
4. If a send times out, check the Sent folder before trying again.
5. "Verified" needs Gmail evidence. Otherwise the app says "You marked it done".
6. Keys and tokens are encrypted by Windows and never committed.
7. Saathi never logs typing and never watches the clipboard.
8. In **Connections → Find promises in other apps**, Discord, WhatsApp, Instagram and LinkedIn are separate and off by default. Before enabling each, explain which chat is read, what goes to Sarvam and when a promise is saved.
9. Read only the foreground app on an unlocked laptop. Require Discord Desktop on an eligible channel, the WhatsApp host and its visible WebView2 chat, or a tab in Chrome, Edge or Brave whose committed address is an eligible Discord channel, `https://web.whatsapp.com/`, an Instagram Direct thread or a LinkedIn chat. Check the address before reading any text. Browser access beyond Instagram and LinkedIn in Chrome needs the new notice (stored as 2). Never stretch an older yes (stored as 1). Exclude editors and their descendants. Do not use screenshots, OCR, input simulation, focus changes or private chat APIs.
10. Start with a baseline. Require an append after a known visible row. Skip repeats, acknowledgements, emoji and messages under three words. Only the latest message can make a new suggestion. Use up to three previous lines as context. Keep excerpts and fingerprints in memory only.
11. Use the Slack queue and inactive card. Show the app name, **Remember** and **Not now**. Leave uncertain names empty and ask about unclear speakers. Never auto-save. Only approved task details may persist.
12. LinkedIn requires HTTPS on www.linkedin.com. Accept an isolated conversation Window with a message list and composer, or a conversation area under /messaging/. Select by keyboard focus if multiple are open. Exclude feed, comments, previews and unsent text. Check scrolling locally. Use the nearest visible sender header in the list and Settings names, never alignment. Ask for unclear authors. Show a Connections warning after 20 seconds without readable messages.
13. Discord requires the foreground Discord process and a committed discord.com/channels/ HTTPS URL. Scope to the central message list above its editor. Skip previews, side lists, editors and reactions. Use the row label or author button and Settings names. Ask for unclear private speakers and learn a readable local name only after I did and Remember. Server checks require a known own sender. Other speakers may appear only as context. Leave ambiguous contacts blank. Warn in Connections after 20 unreadable seconds.

## Technology

Electron, React and TypeScript in one package. Built-in SQLite. Sarvam 105B (thinking), Saaras v4 (listening, 23 languages), Bulbul v4 Flash (speaking, 11 languages). Slack and Gmail through their official APIs. Every source feeds the same promise engine, so a new app needs only a new reader.

One hidden Windows PowerShell process reads UI Automation structures on request and returns JSON lines. Ship it with the installer through `extraResources`. Poll about every two seconds, terminate a stalled read at five seconds and allow at most three automatic restarts. Stop on disable, lock, suspend or quit. Re-establish a baseline on resume.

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
