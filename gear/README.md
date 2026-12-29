# Gear

A web app for keeping track of gear and grouping it into kits (DJI drone, FPV drone, …). One part can be in
several kits. It lives in its own folder, next to the [Checklist web app](../web/README.md), and does not change it.

| Desktop | Phone |
|---|---|
| ![A kit on desktop](../docs/gear-desktop.png) | <img src="../docs/gear-phone.png" width="240" alt="A kit on a phone"> |

## Using it

- **Add parts** by typing in the box and pressing Enter. `2x LiPo battery #Power` sets quantity and category.
  Paste a list to add one part per line.
- **Make a kit** (Shift N), name it, press Enter, and start typing. Parts you already have are suggested.
- **Pack** by checking parts off. You're warned when a shared part is already packed in another kit, or a kit
  needs more than you own.
- **Send to Checklist** turns a kit into a checklist that shows up on your phone. Sending again updates that
  list and keeps check marks and tasks you added by hand.
- Nothing asks "are you sure?": use Undo (Ctrl Z).

## Keyboard shortcuts

Press `?` in the app for this list.

| Key | Action |
|---|---|
| `Ctrl/⌘ K` | Jump to any kit, part or action |
| `1`–`9`, `[` `]` | Open kit, previous / next kit |
| `g` `l` | All parts |
| `/` | Search this list |
| `↑` `↓` / `j` `k` | Move |
| `Space` | Pack (in a kit) or select |
| `x`, `Shift ↑↓` | Select several |
| `Enter` / `e` | Edit |
| `a` | Add to a kit |
| `+` `-` | Quantity |
| `Delete` | Remove from kit / delete part |
| `n`, `Shift N` | New part, new kit |
| `r` `s` `u` `o` | In a kit: rename, send, unpack all, options |
| `Ctrl/⌘ Z`, `Ctrl/⌘ Shift Z` | Undo, redo |
| `Esc` | Close, clear, back |

## How it works

- Sign in with the Checklist password. `server/api.php` reads the database settings from
  `../checklist/config.php`, so there is nothing extra to configure.
- Data is in new `gear_parts`, `gear_kits`, `gear_links` and `gear_meta` tables, created on first use.
- Every change shows immediately, is queued in the browser, and is sent in the background, so a lost
  connection doesn't lose work. (Reloading the page still needs a connection.)

## Build, test, deploy

```
cd web && npm install
(cd ../../web && npm install)   # the tests also build the checklist web app
npm test                        # builds a throwaway site with an empty database; never touches real data
cd ..
SFTP_TARGET=user@host SFTP_KEY=~/.ssh/key ./deploy.sh
```
