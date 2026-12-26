# Saathi

**You promise. Saathi delivers.**

A Windows desktop assistant that remembers the promises you make in chats, in any Indian language. Built for the Sarvam Year-End Hackathon, Stop Procrastinating track.

## What works today

- **Slack:** promises are caught automatically in the chats you tick. See [how to connect](docs/slack.md)
- **Any other app:** select a message and press **Ctrl+Shift+Space**
- Sarvam 105B finds the task, person and deadline
- Check or edit the card, then click **Remember**
- Promises stay on your computer after a restart
- **Reminders:** a quiet card 2 hours before, another 30 minutes before that can speak in your language, and a last one at the deadline. Snooze or mute any time
- Every promise shows who it is for, where you made it and what was said, and the voice says it too
- **Talk to Saathi:** answer after a spoken reminder, or press **Ctrl+Alt+M** at any time. Say "ho gaya", "10 minute baad", "aaj kya pending hai?" "ye kisko bhejna hai?" or "yaad rakhna, ...". Saathi stays open, listens again and remembers what you were talking about
- **Emails:** say "uske liye mail ready karo, formal style mein" or click **Write email**. Saathi finds the file, writes the email and shows it. Change it by typing or by voice. It is sent only when you click **Send**, and then checked in Gmail. See [how to connect](docs/gmail.md)
- Search and edit saved promises, and pause Slack with one click
- Separate lists for what you promised and what you are waiting for

Next: interrupting Saathi while it speaks. See [ROADMAP.md](ROADMAP.md).

## Run it

You need Windows 10 or 11, [Node.js](https://nodejs.org) 22.13 or newer, and a [Sarvam](https://dashboard.sarvam.ai) API key.

```bash
npm install
npm run build
npm start
```

Open **Settings** in Saathi and paste your key.

## Accuracy

`npm run eval` checks 24 short messages in English, Hindi, Hinglish, Odia, Tamil, Bengali and Marathi, including requests, jokes and trick messages. On 25 December, the last two complete runs of `sarvam-105b` got 24 and 22 right; answers vary a little between runs. The code double-checks each answer: a promise needs a quote that really appears in the message, and the speaker is read from the chat itself where possible. You always confirm before anything is saved.

## Privacy

- Saathi reads a selection only at the moment you press the shortcut. It does not log typing. If an app does not share its selected text, Saathi may briefly use copy (Ctrl+C) to read it.
- Slack access only reads, and only the chats you tick, from the moment you tick them.
- Selected text, and new messages in ticked Slack chats with a little context, are sent to Sarvam. So are the words of a spoken reminder. Promises are stored in a local SQLite database.
- The microphone is on only while the card shows "Listening". The sentence is sent to Sarvam and is not saved.
- Saathi searches for attachments only in folders you add. File names go to Sarvam when it writes an email, but never the files.
- Emails are sent only by a click on Send. Neither the model nor your voice can send one.
- The Sarvam key, Slack token and Gmail login are encrypted by Windows and never written to the code.

## Develop

| Command | What it does |
|---|---|
| `npm run dev` | Run with live reload |
| `npm test` | Unit tests |
| `npm run typecheck` | Type check |
| `npm run eval` | Accuracy check with the real model. Needs `SARVAM_API_KEY` and spends credits |

`src/core` holds the logic, `src/main` the Windows side, `src/renderer` the screens.

Planning and small API checks were done before the build. AI coding tools were used to write this project.
