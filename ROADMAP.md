# Saathi roadmap

**Phase 3.12 is ready for a live check. Follow-up emails passed the automated tests and a Windows card check. Voice and Gmail still need a live trial.**

**Attachment checks** are ready for a live trial with Sarvam Document AI. Local checks and optional uploads have automated coverage.

✅ done and tested · 🟡 built, needs your test · ⬜ not started

| Phase | Day | Goal | Progress |
|---|---|---|---|
| 1. Catch | 25 Dec | Saathi finds and saves promises | 6 of 6, complete |
| 2. Remind | 26 Dec | Saathi reminds you at the right time | 5 of 5, complete |
| 3. Do and prove | 27 Dec | Voice, email, approval, proof, more apps | 12 of 12, complete |
| 4. Polish | 28 Dec | Reliable and good-looking | 8 of 13, 1 awaiting a live check |
| 5. Show | 28-29 Dec | Installer, live page, README, video | 1 of 5 |
| 6. Submit | 29 Dec, evening | Submitted early | 0 of 3 |

## Phase 1: Catch (25 Dec)

- ✅ 1.1 App window, promise card and icon near the clock
- ✅ 1.2 Sarvam finds the task, person and deadline
- ✅ 1.3 Promises are saved and stay after a restart
- ✅ 1.4 Ctrl+Shift+Space works on the Windows laptop
- ✅ 1.5 Accuracy check with 24 messages in 7 languages
- ✅ 1.6 Slack catches promises automatically

**Finished when:** you send a Slack message and the card appears by itself.

## Phase 2: Remind (26 Dec)

- ✅ 2.1 Silent reminder card before the deadline
- ✅ 2.2 Snooze and mute for today
- ✅ 2.3 Saathi speaks the reminder in your language
- ✅ 2.4 Search and edit saved promises
- ✅ 2.5 Pause Slack reading with one click
- ✅ Extra: every reminder says who, where and what was promised

**Finished when:** a promise due soon reminds you by card and voice.

## Phase 3: Do and prove (27 Dec)

- ✅ 3.1 Talk with Saathi: after a reminder or with Ctrl+Alt+M, in a real conversation
- ✅ 3.2 Connect Gmail
- ✅ 3.3 Find the right file in folders you allow
- ✅ 3.4 Write the email, and change it by voice
- ✅ 3.5 Approve the exact email before it is sent, or keep it in Gmail drafts
- ✅ 3.6 Send it, then check Gmail's Sent folder
- ✅ 3.7 Show live steps with Cancel
- ✅ 3.8 Interrupt Saathi while it speaks. "Okay, okay" and background voices do not stop it
- ✅ 3.9 Faster answers, internet signal bars, and answers to follow-up questions
- ✅ 3.10 Offer promises from WhatsApp Desktop and Instagram Direct in Chrome through the same queue and card as Slack
- ✅ 3.11 Auto-done in Slack: after a message like "bhej diya", Saathi asks "Is this done?"
- ✅ 3.12 Write a kind reminder from Waiting for or by voice. Check the email before sending. Only a verified send adds a date, and the promise stays open. The database upgrade preserves older promises.

**Finished when:** the whole demo works 3 times in a row.

### 3.10 · Foreground chat detection

- **Built** four opt-in switches in Connections, a hidden Windows UI Automation reader, and the shared Remember / Not now card. The installer includes the PowerShell helper. No extra login.
- **Checked with made-up data** on Windows. Tests cover sender labels and position, ambiguous names, typing boxes, wrong pages, scrolling, switching chats, off and locked states, crashes, timeouts and cancellation. A synthetic accessibility tree also exercised the Windows row filters.
- **Live check still needed** on both apps. With a permitted test chat in front, let the old rows settle, leave a test promise unsent, then send it. Expect a single card only after sending. Check both directions, switch chats, scroll, lock Windows and turn each switch off. Verify Not now leaves no saved task and Remember stores no chat excerpt.
- **Limits** include short messages, identical wording, interrupted views, inaccessible layouts and ambiguous alignment. Use the selection shortcut when automatic detection misses something. Gmail inbox detection remains future work.
- 🟡 LinkedIn in Chrome uses the existing helper and review card. Synthetic tests cover the measured floating window, full messaging, focus selection, sender groups, scroll, exclusions and the unreadable-chat warning. Check the real name and time layout, editor and full-page list on Windows before release. Use a permitted test conversation.
- 🟡 Discord Desktop uses the same consent, hidden helper and review queue. Automated checks cover the two measured row shapes, private and server rules, focus restrictions, unsent text, sender learning, exclusions and scrolling. Still verify the exact sender labels, timing and grouping with permitted live test messages.

### Gmail Sent promises

- Implemented opt-in polling, text cleanup, recipient matching, review cards, restart tracking and reconnect handling. Still needs a live Gmail and Sarvam check.

## Phase 4: Polish (28 Dec)

- ✅ 4.0 New design with characters and cards that fit their content (done early, 25 Dec)
- ⬜ 4.1 Run the demo 20 times and fix what fails
- ⬜ 4.2 Three friends try it
- ⬜ 4.3 Clear error messages
- ⬜ 4.4 Accuracy check with 100 messages
- ⬜ 4.5 Freeze features
- ✅ 4.6 Work in the background: a Disable button, a quiet start, and a tray icon you can hide
- ✅ 4.7 Connections tab, and a Settings menu with clear names
- ✅ 4.8 Morning brief at the time the user chooses
- ✅ 4.9 Choose your own shortcuts
- ✅ 4.10 Connect Sarvam, Slack and Gmail in the welcome screen, or maybe later
- ✅ 4.11 Connect Gmail with one click
- 🟡 4.12 Warn about a mismatched attachment before sending. Check locally first, ask before enabling Sarvam Document AI and let the user send immediately.
- ✅ 4.13 Press to talk, press again to send, with live words in Hinglish. The microphone never opens by itself.

## Phase 5: Show (28-29 Dec)

- ✅ 5.1 Windows installer, with a welcome screen for new users and a Talk button
- ⬜ 5.2 Live page with a demo and a download button
- ⬜ 5.3 Final README and diagram
- ⬜ 5.4 Two-minute demo video
- ⬜ 5.5 One page of feedback for Sarvam

## Phase 6: Submit (29 Dec, evening)

- ⬜ 6.0 Confirm the deadline in Discord. It may be 12 AM on 30 December, which is the night of the 29th
- ⬜ 6.1 Check that no keys or private chats are in the repo
- ⬜ 6.2 Submit early and share the journey post

## Every day

- Hackathon checkpoint before 11:59 PM
- Commit and push
- Test on the Windows laptop
- Send a project update and one or two social posts

- Website preview in `website/index.html` uses Alia as the sample user and advances the simulated walkthrough every four seconds. No email is sent.
