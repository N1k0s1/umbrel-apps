# Life Store on your Mac and iPhone

Two small apps that show the pages of your own Life Store. They hold no data themselves: everything stays on your server. Both need to be able to reach it, so if you use Tailscale, it has to be on.

## Mac

**Install it**

1. Open Terminal and run `xcode-select --install`. If it says the tools are already installed, carry on.
2. In this folder, run `bash apps/mac/install.sh`. It builds the app, puts it in the Applications folder inside your home folder, and opens it.
3. Sign in with your Life Store password. If `~/.config/life-store/url` exists, the address comes from there. If not, the app asks once.

You can also download `LifeStore-mac.zip` from the releases page (Apple silicon only). macOS will refuse to open it the first time, because it is not signed by a paid developer. Go to System Settings, Privacy & Security, and choose Open Anyway.

**What it does**

| Keys | |
|---|---|
| Cmd 1 to 7 | Home, People, Needs reply, Reminders, Money, Journal, Knowledge |
| Cmd K, Cmd J | Search, Ask |
| Cmd [ and Cmd ] | Back, forward. Swiping with two fingers works too |
| Cmd R, Cmd F | Reload, find in the page |
| Cmd +, Cmd -, Cmd 0 | Bigger, smaller, normal size |

- The menu bar shows how many people are waiting for a reply plus how many reminders are due. Its menu says which sources have stopped, and has Sync Now. That covers the sources your server fetches, not the ones the Mac agent sends.
- Closing the window leaves it in the menu bar. Cmd Q quits it.
- To start it with your Mac, choose Life Store, Open at Login. It starts in the menu bar without opening a window.
- Files you download go to Downloads. macOS asks once whether that is all right.
- To use another address, change `~/.config/life-store/url` and open the app again. If the app asked you for the address, run `defaults delete store.life.app address` instead.

To update it, run the install script again. Nothing expires.

## iPhone (iOS 17 or later)

Apple only lets apps from outside its store run for 7 days at a time, unless you pay for a developer account. **SideStore** is a free app that installs them and renews them for you.

**Set up SideStore once.** You need a computer, a cable and Wi-Fi. Follow [SideStore's own guide](https://docs.sidestore.io/docs/installation/prerequisites), because the steps change. In short:

1. Install iloader on the Mac, plug in the iPhone, sign in with your Apple Account and choose Install SideStore.
2. On the iPhone, trust yourself under Settings, General, VPN & Device Management, and turn on Developer Mode under Privacy & Security.
3. Install the VPN app the guide names and turn it on. It does not send your traffic anywhere: it lets the phone install apps on itself.

**Then install Life Store.**

1. An iPhone runs one VPN at a time, so turn Tailscale off and SideStore's VPN on.
2. In SideStore, add this source, then install Life Store from it. The address works once the first version has been released:
   `https://raw.githubusercontent.com/N1k0s1/umbrel-apps/main/apps/ios/source.json`
   Or download `LifeStore.ipa` from the releases page in Safari, and add that file under My Apps.
3. Turn Tailscale back on, open Life Store, and type the address you use in Safari, such as `umbrel.local:9900`.

**What it does**

- Shows the pages full screen. Pull down to reload, and swipe from the left edge to go back.
- Adds receipts from the camera, your photos or Files. Files you download open the share sheet.
- Opens other sites in Safari.
- To change the address, go to Settings, Apps, Life Store, or use Change address when it cannot connect.

**What it does not do**

- It does not sync Apple Reminders. The Mac still does. Your phone and your Mac know the same reminder by different ids, so syncing from both would show everything twice.
- It sends no notifications. Reminders you make in Life Store still alert you through Apple's own Reminders app.

## What stops after 7 days

**Mac:** nothing.

**iPhone:** Life Store stops opening 7 days after it was last renewed, and so does SideStore. Your data, your address and your sign-in are kept. The same pages still work in Safari, and your reminders still alert.

- **To renew:** connect to Wi-Fi, turn SideStore's VPN on (Tailscale off), open SideStore, go to My Apps and refresh. Then turn Tailscale back on. SideStore also tries by itself, but only while its VPN is on, so do not rely on it. Once a week works.
- **If SideStore itself has expired**, plug the phone into the computer and install it again with iloader. Do not delete Life Store first, or it will ask for the address and password again.
- A free Apple Account allows 3 of these apps at once, and SideStore is one of them.

## If it cannot connect

- Check that Tailscale is on, then choose Try again.
- An address without https has to be one on your home network or Tailscale: a number such as `192.168.1.5` or `100.64.0.1`, a short name, or a name ending in `.local` or `.ts.net`. Apple's rules block the rest.

## For whoever works on this

| Path | What |
|---|---|
| `VERSION` | One version for both apps. Raising it on `main` makes a release |
| `shared/` | Reading the address, links, files and lost connections. Used by both |
| `mac/` | The Mac app. `build.sh <folder>` needs only Apple's Command Line Tools |
| `ios/` | The iPhone app. `check.sh` checks it without Xcode, `build.sh <folder>` needs Xcode |
| `test.sh` | Tests for `shared/` |

- `LIFE_STORE_URL=http://127.0.0.1:18099 "Life Store.app/Contents/MacOS/Life Store"` opens the Mac app on another address. The admin token in `~/.config/life-store/admin-token` is only ever sent to the address in the `url` file beside it. Without it, the menu bar uses the sign-in from the window.
- GitHub builds both on every push that touches them. On `main`, a new version is released as `apps-<version>`, and `ios/source.json` is written and committed.
- `ios/LifeStore/Phone.swift` holds the reminders sync, switched off, with what has to change first.
