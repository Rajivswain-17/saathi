# Limits in detail

The short version is in the [README](../README.md#limits).

- Sent mail detection can miss unusual MIME layouts, delayed indexing, nonstandard signatures and quoted history. Cleaning is best effort. A message sent during a pause may be checked on resume. A lost unsaved card is not replayed after restart.

- It can miss a promise or misread a date, so look at the card before you click Remember.
- It reads Slack channels and direct messages, but not replies inside threads.
- Automatic chat capture is experimental. It needs Windows PowerShell 5.1 and accessible message rows. Supported views are the WhatsApp and Discord desktop apps, and these pages in front in Chrome or Brave: `web.whatsapp.com`, Discord channels and private chats, Instagram Direct threads and LinkedIn chats. Edge uses the same code, but we have not tested it yet. Firefox, other browsers, Instagram chats outside the Direct page, unopened chats and background windows are outside its scope.
- After the update to 1.0.1, an app you turned on before keeps its old scope. Click **Connections → Allow more browsers** to add the browser.
- **Discord** is off by default. With permission, open a private chat or server channel and stay at the latest messages. Enter your exact Discord display name in Settings. In private chats, when the speaker is uncertain, choose **I did** and **Remember** to teach Saathi a readable sender name locally. Both sides can make promises in private chats. Only a known match to your own name can trigger a server check. Up to three preceding messages from others may accompany it.
- Discord matching uses visible display names, not verified identities. Identical names, changed nicknames, unusual timestamps and inaccessible rows can lead to mistakes or missed promises. Check the card before saving. If no chat text is available, check Connections after 20 seconds.
- LinkedIn is off by default. Enable it only where permitted. Use a chat window on `https://www.linkedin.com/` or an open conversation under `https://www.linkedin.com/messaging/`. The small chat box and the full Messaging page both work. On the full page, the card can ask who the promise is for. With multiple boxes, focus the one you want. Keep the conversation at the bottom. The reader excludes the composer, feed, comments, chat previews and embedded documents.
- Enter your name in Settings. Your first name is enough when it is spelled as on LinkedIn, and otherwise the card asks who made the promise. Saathi looks for a visible name and time in the same list and uses the chat heading for your own promises. Unclear authors require confirmation. Sender headers are experimental. Missing UI details can prevent detection. Check Connections after 20 seconds or use the shortcut.
- When you open or switch chats, or come back after more than a minute, the messages on screen are the new starting point. A changed layout or short replies can also cause misses. A promise that is already in your list gets no second card. Instagram uses bubble position, so check the speaker. Use **Ctrl+Shift+Space** for a missed promise.
- A read times out after five seconds. After three automatic restarts close together the reader reports an error. Switch the affected app off and back on to retry.
- Slack needs a small setup in your own workspace: see [docs/slack.md](slack.md). Gmail connects with one click in the installed app, but Google has not reviewed Saathi yet. It shows a warning first, and up to 100 people can connect. From the code, Gmail needs [your own Google project](gmail.md).
- With Hands-free on, people who talk right next to you can make Saathi pause, and without earphones it can hear itself.
- Interrupting works best with earphones. With loud speakers, the first word or two can get lost.
- It needs the internet, and it runs only on Windows.
