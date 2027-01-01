# Sauron

It was called Life Store until 1.8.1. The app id, the image, the Mac helpers and the folders keep that name, because changing them would lose data or permissions.

One private Postgres database that collects your digital life, keeps itself up to date, and lets an assistant such as Claude search it. It runs on your own umbrelOS box.

## What it collects

| From the cloud | From your Mac | From your iPhone | One-off imports |
|---|---|---|---|
| Gmail, Google Calendar, Google Drive | Browsing (Chromium browsers and Safari) | Apple Health, through Health Auto Export | Apple Health and Apple Music history |
| Any IMAP mailbox, any ICS calendar, Instagram through a daily export to Google Drive | App use | | LinkedIn, Facebook |
| GitHub, coding time | iMessage, WhatsApp, call log | | Discord, Telegram, ChatGPT |
| Slack, Discord servers, Teams, Granola, Notion | Apple Notes, Reminders, Contacts, Books and highlights, Podcasts, Voice Memos | | Google Takeout: searches, activity, Gemini, YouTube |
| New Zealand banks through Akahu, Wise | Photo dates and places, Apple Music | | Bank CSV and OFX files |
| Jellyfin, Home Assistant arrivals and switches, Personal OS people, Zepp watches | File names, note folders, Claude Code and Codex chats | | School results, Slack text exports |

Collecting only ever reads. The inbox and the calendar can also change things at Google, once you allow it for an account, and only while you are signed in yourself. It stores no attachments, passwords or whole photos: only a small picture of a face for people you choose one for, or that Umbrel Photos has found. Uber receipts are picked out of your email.

## Setting up

**The quick way, on a Mac:** install the app, create a "Manage this app" token on its setup page, then run

    ./agent/setup.sh http://<your umbrel>:38591

It asks for that token once, then creates the other tokens, installs the Mac agent, opens the permission screen, and registers the store with Claude Code. Connect accounts afterwards with `node agent/connect.mjs`, which lists everything that can be connected.

**By hand:**

1. Install **Sauron** from this app store and open it. The password is on the app's page in umbrelOS.
2. **Accounts:** pick a source under "Connect something".
3. **Mac:** create a "Send data in" token, then run `agent/install.sh http://<your umbrel>:38591 <token>`. Turn on **Life Store Agent** under Full Disk Access. Options such as folders to index and sites to leave out are in `~/Library/Application Support/LifeStore/config.json`.
4. **iPhone:** in Health Auto Export, add a REST API automation with the address and header the token page shows, in JSON format.
5. **Claude:** create an "Ask questions" token and run the command it shows.

Use your Tailscale address, not the public internet. The connection is plain HTTP and relies on your private network for encryption.

## Privacy

- The database is only reachable inside the app. Assistants use a role that cannot write, or see sign-ins or raw records.
- Sign-ins are encrypted at rest. Tokens are stored as hashes, one per device.
- Browsing skips sign-in and banking pages, and removes query strings. AI chats have keys and passwords removed on the Mac before sending. Both are filters, so neither is perfect.
- Whatever an assistant looks up is sent to the company that runs it.

To look after or extend it, see [AGENTS.md](AGENTS.md).

## Credits

Place names are from [GeoNames](https://www.geonames.org), under CC BY 4.0.
