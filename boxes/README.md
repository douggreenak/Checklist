# BoxTrack

A phone app (Android and iPhone) for scanning labels on boxes and bags and keeping a log of where each one was,
when, and who scanned it, with a map. Separate from the Checklist app. It shares the database with the
[Gear](../gear/README.md) web app, so a box can hold parts from your gear list.

## Using it

- **Scan** (the big button): point at a label. The box is logged with time and place. Keep scanning to do a
  whole truckload. Add a note or undo from the list underneath.
- **A new label or barcode** asks whether to make a new box or stick it on one you have.
- **Boxes** are listed by most recently seen. Search finds a box by name, place, or a part inside it.
- **A box** shows where it is, its trail on a map, its contents (with a check-off mode) and its history.
  "It's here now" logs it without scanning.
- **Map** shows where every box was last seen.
- **Kits** (made in the Gear web app) show which box each part is in, and what isn't in any box.
- **Labels:** print one from a box, or all of them from Settings.
- **Offline:** scans are saved on the phone and sent when there is signal.

## People

- The **owner** signs in with the Checklist password and their name.
- To add someone, open **Settings → Add a person**. They press **Scan my invite** (or type the code).
- **Remove** signs their phone out; their past scans stay in the log.

Anyone you invite can see and edit boxes and add parts to the gear list. They cannot open Checklist or the Gear
web app, invite people, or delete other people's scans.

## Parts

| Folder | What |
|---|---|
| `server/` | `api.php`: deployed to `boxes/` on the web host, reads `../checklist/config.php` |
| `app/` | Flutter app |
| `docs/IOS.md` | Building and shipping the iPhone app on a Mac |

## Build and test

Flutter 3.50.4 (stable).

```
php server/tests/api_test.php            # server, throwaway SQLite database
cd app && flutter pub get
flutter test                             # screens, plus the app's sync code against the real server (needs php)
flutter build apk --release              # signs with ~/.config/boxtrack/key.properties if present
```

Debug builds accept an `http://` server for testing; release builds require `https://`.

`app/android/gradle.properties` keeps the build's memory small on purpose. Flutter's default (8 GB heap) pushed
the Linux server into swap and it had to be rebooted.

Deploy the server: upload `server/api.php`, `server/.htaccess` and `server/index.html` to `public_html/boxes/`.

## Privacy

Location is read only while scanning or when you press "It's here now". Map pictures come from OpenStreetMap,
and street addresses from the phone's own map service, so those services see the areas looked up.
