# Notes for agents: boxes and the Gear phone app

- Read `README.md`; on a Mac, the remaining work is in `docs/IOS.md`.
- Keep `app/lib/models.dart` (`apply`) and `server/api.php` (`applyOp`) in step, and run both test suites.
- The repository is public: no passwords, server logins or signing keys in files or issues.
- On the Linux server, run Android builds under a memory cap:
  `systemd-run --user --scope -p MemoryMax=6G -p MemorySwapMax=512M flutter build apk --release`
- The Gear web app has its own copy of the box ops in `../gear/web/src/store.js` (`applyBox`): keep it in step too,
  and run `npm test` there.
- Gear releases (web and phone) are tagged `gear-vX.Y.Z` with `--latest=false`: the Checklist Android app's update
  check reads the latest release.
