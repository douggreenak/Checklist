# Checklist

<img src="docs/icon.png" width="96" align="right" alt="Checklist app icon">

A simple Android checklist app built for big, easy taps.

**[Download the latest APK](https://github.com/douggreenak/Checklist/releases/latest)** – on your phone, open it and allow "install unknown apps" for your browser.

- **Multiple colored lists** – a home screen of lists with progress bars (like Microsoft To Do); tap a list to open it, rename it by tapping its title, and pick its color (12 presets or any custom hue) from the ⋮ menu
- **Just buttons** – the check circle marks a task done (or not done); no swipe gestures to trigger by accident
- **Completed tasks** – done tasks move into a collapsible "Completed" section with a count you can show or hide
- **Large buttons** – 64dp check and delete buttons, a 72dp "Add" button
- **Enter opens the next box** – press Enter after typing a task and a new one opens below it, ready to type
- **Instant delete** – the red ✕ removes it right away, no "are you sure?" popup
- **Custom themes** – Settings (⚙ on the home screen) lets you choose System / Light / Dark, a theme color that tints the whole app, and a pure-black dark mode
- **Password protected and synced** – sign in with a password; your lists are stored in a MySQL/MariaDB database through a small PHP API (see [`server/`](server/README.md)), so they sync between devices and aren't public. They're also cached on the phone so the app works offline
- **Works offline** – every change is saved on the device as you make it and sent when there's a connection again (on Android even if the app has been closed). The newest edit wins, by when it was made. The web version also opens with no connection. Signing in for the first time and changing the password need a connection.
- **Update check** – Settings → About → Check for updates looks at the GitHub releases, and a banner on the lists screen appears when a newer version is out
- Everything is saved automatically

| | Lists | A list (completed shown) |
|---|---|---|
| Light | ![](app/src/test/snapshots/images/com.example.checklist_LightScreenshots_home.png) | ![](app/src/test/snapshots/images/com.example.checklist_LightScreenshots_list.png) |
| Dark | ![](app/src/test/snapshots/images/com.example.checklist_DarkScreenshots_home.png) | ![](app/src/test/snapshots/images/com.example.checklist_DarkScreenshots_list.png) |

### Settings and themes

| Settings (light) | Settings (dark, teal, pure black) | Pink theme |
|---|---|---|
| ![](app/src/test/snapshots/images/com.example.checklist_LightThemeScreenshots_settingsLight.png) | ![](app/src/test/snapshots/images/com.example.checklist_ThemeScreenshots_settingsDarkBlack.png) | ![](app/src/test/snapshots/images/com.example.checklist_LightThemeScreenshots_homeLightPink.png) |

## Web version

The same app runs in any browser, signed in with the same password and synced with the phone app (see [`web/`](web/README.md)).
It uses Material 3 Expressive: bold type, big rounded shapes that morph on hover and press, and a color
scheme generated from each list's color.

| Phone | Desktop (dark) | Settings |
|---|---|---|
| ![Web on a phone](docs/web-home.png) | ![Web on desktop](docs/web-desktop-dark.png) | ![Web settings](docs/web-settings.png) |

## Gear and kits

A separate web app for tracking equipment and grouping it into kits, with packing check-off, keyboard shortcuts
and one-click "send to Checklist". See [`gear/`](gear/README.md).

## Gear phone app

Scan labels on boxes and bags and see where each one has been, on Android and iPhone. Part of Gear; see
[`boxes/`](boxes/README.md).

## Build and test

```
./gradlew assembleDebug          # APK in app/build/outputs/apk/debug/
./gradlew testDebugUnitTest      # unit tests + screenshot rendering
./gradlew recordPaparazziDebug   # regenerate the README screenshots
./gradlew connectedDebugAndroidTest  # UI tests (needs emulator/device)
```

Screenshots are rendered on the JVM with [Paparazzi](https://github.com/cashapp/paparazzi), so no emulator is needed. CI (GitHub Actions) runs the unit tests, builds the APK, and runs the UI tests on an emulator.

## Credits

Icons are [Material Symbols](https://fonts.google.com/icons) (Rounded) by Google, licensed under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The web version uses the
[Roboto Flex](https://fonts.google.com/specimen/Roboto+Flex) font (SIL Open Font License) and Google's
[material-color-utilities](https://github.com/material-foundation/material-color-utilities) (Apache 2.0).
