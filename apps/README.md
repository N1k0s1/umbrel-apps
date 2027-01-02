# Sauron on your iPhone and Mac

One app for both, written in SwiftUI with its own screens. It talks to Sauron on your own server and keeps nothing but your sign-in and any words not saved yet. It needs to reach your server, so if you use Tailscale, it has to be on.

Home, Briefing, Ask, People, Keep in touch, Events, Reminders, Needs reply, Goals, Journal, Notes, Money, Trips, Map, Your year, Saved posts, Monthly report, Links, Search and charts. Pages that need a newer Sauron than yours say so, and the rest still work.

## iPhone (iOS 18 or later)

Apple only lets apps from outside its store run for 7 days at a time, unless you pay for a developer account. **SideStore** is a free app that installs them and renews them for you.

**Set up SideStore once.** You need a computer, a cable and Wi-Fi. Follow [SideStore's own guide](https://docs.sidestore.io/docs/installation/prerequisites), because the steps change. In short:

1. Install iloader on the Mac, plug in the iPhone, sign in with your Apple Account and choose Install SideStore.
2. On the iPhone, trust yourself under Settings, General, VPN & Device Management, and turn on Developer Mode under Privacy & Security.
3. Install the VPN app the guide names and turn it on. It does not send your traffic anywhere: it lets the phone install apps on itself.

**Then install Sauron.**

1. An iPhone runs one VPN at a time, so turn Tailscale off and SideStore's VPN on.
2. In SideStore, add this source, then install Sauron from it:
   `https://raw.githubusercontent.com/N1k0s1/umbrel-apps/main/apps/ios/source.json`
   Or put `Sauron.ipa` in Files on the phone, and add it with the plus under My Apps.
3. Turn Tailscale back on, open Sauron, and type the address you use in Safari, such as `umbrel.local:9900`, then your password.

**Also there**

- Press and hold the icon for the briefing, writing about today, reminders and Ask.
- Siri and Shortcuts: "Sauron briefing", "Add a reminder in Sauron", "Add to my Sauron journal".
- Settings has a lock that asks for Face ID.
- `sauron://open/briefing` and the like open a page, so a push can too. Set it as the address for links in Sauron's settings.

## Mac (macOS 15 or later)

1. With Xcode installed, run `bash apps/native/build.sh mac ~/Applications` in this folder. Or download `Sauron-mac.zip` from the releases page, and choose Open Anyway under System Settings, Privacy & Security the first time.
2. Sign in with your Sauron password. If `~/.config/life-store/url` exists, the address comes from there.

Cmd 1 to 9 go to the main pages, Cmd K goes anywhere, Cmd R refreshes. The sailboat in the menu bar shows how much is waiting. Nothing expires.

## What stops after 7 days

**Mac:** nothing.

**iPhone:** Sauron stops opening 7 days after it was last renewed, and so does SideStore. Your data, your address and your sign-in are kept. The web pages still work in Safari, and your reminders still alert.

- **To renew:** connect to Wi-Fi, turn SideStore's VPN on (Tailscale off), open SideStore, go to My Apps and refresh. Then turn Tailscale back on. SideStore also tries by itself, but only while its VPN is on, so do not rely on it. Once a week works.
- **If SideStore itself has expired**, plug the phone into the computer and install it again with iloader. Do not delete Sauron first, or it will ask for the address and password again.
- A free Apple Account allows 3 of these apps at once, and SideStore is one of them.

## If it cannot connect

- Check that Tailscale is on, then choose Try again.
- An address without https has to be one on your home network or Tailscale: a number such as `192.168.1.5` or `100.64.0.1`, a short name, or a name ending in `.local` or `.ts.net`. Apple's rules block the rest.

## For whoever works on this

| Path | What |
|---|---|
| `VERSION` | One version for both. Raising it on `main` makes a release |
| `native/Sauron` | The app. `Core` is what the pages share, `Views` the pages. A new file is picked up by itself |
| `native/build.sh` | `iphone` makes an unsigned `Sauron.ipa`, `mac` makes `Sauron.app` |
| `native/try` | `server.mjs` is a server of made-up people, `run.sh` goes through the app on a simulated iPhone |
| `ios/source.sh`, `ios/source.json` | What SideStore reads |
| `mac`, `ios/LifeStore`, `shared` | The first versions, which showed the web pages. No longer built |

- `SAURON_URL`, `SAURON_PASSWORD` and `SAURON_OPEN` open the app on another server and page. On a Mac, `SAURON_SHOT=file.png` draws one page into a file and stops. `-hold 14` keeps short messages up for that many seconds, for a slow machine that is testing.
- One of each part, in `Core`: `Seg` changes the view of a page, `Filters` and `FilterMenu` show only some of it, `More` holds what is not the main thing, `Box` is for typing in, and `Sheet` puts the title on the left with the main button beside it. Words straight on the sky need `.backed()`, or they cannot be read at dusk.
- Words are 12, 14, 16, 20, 28 or 40, and never smaller than 12. `Icon`, `hue` and `gist` say which picture, colour and preview something gets, so it is the same everywhere.
- Answers are read by name through `J`, so a field that is missing is empty and never an error. Changes go through `Sauron.act`, which gives Undo and refreshes the page.
- GitHub builds both on every push that touches them. On `main`, a new version is released as `apps-<version>`, and `ios/source.json` is written and committed.
