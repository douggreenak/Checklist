import 'package:flutter/material.dart';

import 'location.dart';
import 'screens/home.dart';
import 'screens/login.dart';
import 'store.dart';
import 'ui.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final store = Store();
  await store.load();
  runApp(BoxTrackApp(store));
}

class BoxTrackApp extends StatefulWidget {
  const BoxTrackApp(this.store, {super.key});
  final Store store;
  @override
  State<BoxTrackApp> createState() => _BoxTrackAppState();
}

class _BoxTrackAppState extends State<BoxTrackApp> with WidgetsBindingObserver {
  final _navigator = GlobalKey<NavigatorState>();
  late bool _signedIn = widget.store.signedIn;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    widget.store.addListener(_changed);
    widget.store.start();
  }

  void _changed() {
    if (widget.store.signedIn == _signedIn) return;
    // Signed in or out: drop any open screens so the right first screen shows.
    _navigator.currentState?.popUntil((r) => r.isFirst);
    setState(() => _signedIn = widget.store.signedIn);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      widget.store.start();
      fillMissingPlaces(widget.store);
    } else if (state == AppLifecycleState.paused) {
      widget.store.stop();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    widget.store.removeListener(_changed);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: 'BoxTrack',
        navigatorKey: _navigator,
        debugShowCheckedModeBanner: false,
        theme: appTheme(Brightness.light),
        darkTheme: appTheme(Brightness.dark),
        home: _signedIn ? HomeScreen(widget.store) : LoginScreen(widget.store),
      );
}
