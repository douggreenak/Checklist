# Gear

Keeps track of gear, the kits it makes up (DJI drone, FPV drone, …) and the boxes it travels in. One system in two
parts: this web app, and the [Gear phone app](../boxes/README.md) for scanning box labels. It is separate from the
[Checklist app](../web/README.md) and does not change it.

| Desktop | Phone |
|---|---|
| ![A kit on desktop](../docs/gear-desktop.png) | <img src="../docs/gear-phone.png" width="240" alt="A kit on a phone"> |

## Using it

- **Add parts** by typing in the box and pressing Enter. `2x LiPo battery #Power` sets quantity and category.
  Paste a list to add one part per line.
- **Make a kit** (Shift N), name it, press Enter, and start typing. Parts you already have are suggested.
- **Pack** by checking parts off. You're warned when a shared part is already packed in another kit, or a kit
  needs more than you own.
- **Import lists** (`I`) brings Checklist lists in as kits, box contents or plain parts: one per list, all into
  one, or into a kit or box you have. Quantities like `2x` are read, repeats add up, and importing a list again
  only adds what is new. The lists themselves are not touched.
- **Boxes** (`G B`) shows where each box was last scanned. Open one for its trail, contents, history and label.
  Select parts and press `B` to put them in a box. **Map** (`G M`) shows them all.
- **Send to Checklist** turns a kit into a checklist that shows up on your phone. Sending again updates that
  list and keeps check marks and tasks you added by hand.
- Nothing asks "are you sure?": use Undo (Ctrl Z).

## Keyboard shortcuts

Press `?` in the app for this list.

| Key | Action |
|---|---|
| `Ctrl/⌘ K` | Jump to any kit, part or action |
| `1`–`9`, `[` `]` | Open kit, previous / next kit |
| `g` `l`, `g` `b`, `g` `m` | All parts, boxes, map |
| `i` | Import Checklist lists |
| `b` | Put selected parts in a box |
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
- Data is in `gear_*` tables, and boxes in `box_*` tables behind `../boxes/server/api.php`, which accepts the same
  sign-in. Both are created on first use. Map pictures come from OpenStreetMap.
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
