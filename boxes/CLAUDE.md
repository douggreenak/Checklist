# BoxTrack notes for agents

- Read `README.md`; on a Mac, the remaining work is in `docs/IOS.md`.
- Keep `app/lib/models.dart` (`apply`) and `server/api.php` (`applyOp`) in step, and run both test suites.
- The repository is public: no passwords, server logins or signing keys in files or issues.
- On the Linux server, run Android builds under a memory cap:
  `systemd-run --user --scope -p MemoryMax=6G -p MemorySwapMax=512M flutter build apk --release`
- Releases for this app are tagged `boxes-vX.Y.Z` with `--latest=false`: the Checklist Android app's update check
  reads the latest release.
