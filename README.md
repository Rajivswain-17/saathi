# Saathi

**You promise. Saathi delivers.**

A Windows desktop assistant that remembers the promises you make in chats, in any Indian language. Built for the Sarvam Year-End Hackathon, Stop Procrastinating track.

## What works today

- Select a message in any app and press **Ctrl+Shift+Space**
- Sarvam 105B finds the task, person and deadline
- Check or edit the card, then click **Remember**
- Promises stay on your computer after a restart
- Separate lists for what you promised and what you are waiting for

Next: automatic capture from Slack, reminders, voice, and email with approval and proof. See [SPEC.md](SPEC.md).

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
- The selected text is sent to Sarvam. Promises are stored in a local SQLite database.
- The API key is encrypted by Windows and never written to the code.

## Develop

| Command | What it does |
|---|---|
| `npm run dev` | Run with live reload |
| `npm test` | Unit tests |
| `npm run typecheck` | Type check |
| `npm run eval` | Accuracy check with the real model. Needs `SARVAM_API_KEY` and spends credits |

`src/core` holds the logic, `src/main` the Windows side, `src/renderer` the screens.

Planning and small API checks were done before the build. AI coding tools were used to write this project.
