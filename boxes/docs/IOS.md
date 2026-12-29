# iPhone app: what to do on the Mac

The code is shared with Android and is finished. CI compiles it for iOS without signing
(`.github/workflows/boxes.yml`). **Nobody has run it on an iPhone yet.** Track progress on the GitHub issue
"Boxes: build and ship the iPhone app".

## You need

- A Mac with Xcode, signed in to the Apple Developer account
- Flutter **3.50.4** (stable): `git clone -b 3.50.4 https://github.com/flutter/flutter.git ~/development/flutter`
- CocoaPods, if Flutter asks for it
- An iPhone on iOS 15 or later

## Build and run

```
git clone https://github.com/douggreenak/Checklist.git && cd Checklist/boxes/app
flutter pub get
flutter test
open ios/Runner.xcworkspace
```

In Xcode: **Runner target → Signing & Capabilities** → pick your Team. The bundle id is
`io.github.douggreenak.boxtrack`; change it there if Apple says it is taken. Then, with the phone plugged in:

```
flutter run --release
```

Already set up: camera and location permission texts in `ios/Runner/Info.plist`, app icon, name, and the
export-compliance flag (only standard HTTPS).

## Check on a real iPhone

- [ ] Sign in by scanning an invite, and by typing a code
- [ ] Camera permission, then location permission ("While Using")
- [ ] Scan several boxes; each shows a sensible street address
- [ ] A label held in view is logged once
- [ ] Flashlight button
- [ ] Map tab and a box's trail
- [ ] Print labels (AirPrint) and scan a printed one
- [ ] Airplane mode: scan, then reconnect and confirm it appears on another phone
- [ ] Dark mode and large text

## TestFlight

1. In [App Store Connect](https://appstoreconnect.apple.com) create an app with the bundle id above.
2. `flutter build ipa`, then upload `build/ios/ipa/*.ipa` with the Transporter app (or Xcode → Organizer).
3. Add testers under TestFlight. External testers need a short Apple review first; give the reviewer an
   access code made in the app (Settings → Add a person), with a few example boxes.

For each new upload, raise the build number in `pubspec.yaml` (`version: 1.0.0+2`).

## Notes for whoever continues

- State and sync: `lib/store.dart`, `lib/models.dart`. The server is `boxes/server/api.php`; every change is an
  "op" applied the same way on both sides, so keep the two in step.
- `flutter analyze` reports that `package:flutter/material.dart` is moving to `material_ui`. It builds and works;
  migrating is optional for now.
- The Android signing key stays on the Linux server. The iPhone build does not need it.
