import 'dart:async';

import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';

import 'store.dart';

/// Keeps a recent position while scanning, so each scan is logged instantly.
class Locator {
  StreamSubscription<Position>? _sub;
  Position? _last;

  /// Why there is no location, in words for the user; null when it works.
  String? problem;

  Future<bool>? _asking;

  /// Everyone who needs permission waits on the same question; asking twice at once fails.
  Future<bool> _allowed() => _asking ??= _ask().whenComplete(() => _asking = null);

  Future<bool> _ask() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      problem = 'Location is turned off, so scans have no place on the map.';
      return false;
    }
    var p = await Geolocator.checkPermission();
    if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
    if (p == LocationPermission.denied || p == LocationPermission.deniedForever) {
      problem = 'BoxTrack is not allowed to use location. Turn it on in the phone settings.';
      return false;
    }
    problem = null;
    return true;
  }

  Future<void> start() async {
    try {
      if (!await _allowed()) return;
      await _sub?.cancel();
      _sub = Geolocator.getPositionStream(locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: 5))
          .listen((p) => _last = p, onError: (_) {});
    } catch (_) {
      problem = 'Location is not available on this phone.';
    }
  }

  Future<void> stop() async {
    await _sub?.cancel();
    _sub = null;
  }

  Future<Position?> current() async {
    final last = _last;
    if (last != null && DateTime.now().difference(last.timestamp).inSeconds < 60) return last;
    try {
      if (!await _allowed()) return null;
      return _last = await Geolocator.getCurrentPosition(
          locationSettings: const LocationSettings(accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 6)));
    } catch (_) {
      // Indoors with no fix: use the last known position only if it is fresh.
      try {
        final p = await Geolocator.getLastKnownPosition();
        if (p != null && DateTime.now().difference(p.timestamp).inMinutes < 3) return p;
      } catch (_) {}
      return null;
    }
  }
}

/// "621 W 6th Ave, Anchorage". Phones differ in what they fill in, and "street" is often the whole address.
String? shortAddress({String? number, String? road, String? street, String? city, String? region}) {
  String clean(String? s) => s?.trim() ?? '';
  var line = clean(road).isEmpty ? clean(street).split(',').first : '${clean(number)} ${clean(road)}'.trim();
  final town = clean(city).isEmpty ? clean(region) : clean(city);
  if (line == town) line = '';
  final out = [line, town].where((s) => s.isNotEmpty).join(', ');
  return out.isEmpty ? null : out;
}

/// A short street address for a position, using the phone's own geocoder.
Future<String?> placeName(double lat, double lng) async {
  try {
    final marks = await Geocoding().placemarkFromCoordinates(lat, lng).timeout(const Duration(seconds: 8));
    if (marks.isEmpty) return null;
    final m = marks.first;
    return shortAddress(number: m.subThoroughfare, road: m.thoroughfare, street: m.street, city: m.locality, region: m.administrativeArea);
  } catch (_) {
    return null;
  }
}

/// Logs a box as being here, now. The address is filled in a moment later.
Future<String> logHere(Store store, Locator locator, String boxId, {String note = ''}) async {
  final p = await locator.current();
  final id = store.addScan(boxId, lat: p?.latitude, lng: p?.longitude, acc: p?.accuracy, note: note);
  if (p != null) {
    unawaited(placeName(p.latitude, p.longitude).then((name) {
      if (name != null) store.setScan(id, place: name);
    }));
  }
  return id;
}

/// Addresses that could not be looked up while offline are filled in later.
Future<void> fillMissingPlaces(Store store) async {
  final missing = store.data.scans.values.where((s) => s.person == store.data.myId && s.located && s.place.isEmpty).take(5).toList();
  for (final s in missing) {
    final name = await placeName(s.lat!, s.lng!);
    if (name == null) return;
    store.setScan(s.id, place: name);
  }
}
