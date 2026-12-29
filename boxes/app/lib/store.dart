/// Data and sync. The screen shows the last state the server sent plus changes not yet sent,
/// so scanning works with no signal and is sent later.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'models.dart';

class ApiException implements Exception {
  ApiException(this.status, this.message);
  final int status;
  final String message;
  @override
  String toString() => message;
}

/// "example.com/boxes" -> "https://example.com/boxes". Plain http is only accepted in debug builds.
String normalizeServer(String input) {
  var s = input.trim().replaceAll(RegExp(r'/+$'), '');
  s = s.replaceAll(RegExp(r'/(api\.php|index\.html)$'), '');
  s = s.replaceAll(RegExp(r'/gear$'), '/boxes'); // the web app's address works too
  if (s.isEmpty) throw ApiException(0, 'Enter the server address');
  if (!s.contains('://')) s = 'https://$s';
  final uri = Uri.tryParse(s);
  if (uri == null || uri.host.isEmpty) throw ApiException(0, "That doesn't look like a web address");
  if (uri.scheme != 'https' && !(kDebugMode && uri.scheme == 'http')) {
    throw ApiException(0, 'The server address must start with https://');
  }
  return s;
}

String newId() {
  final r = Random.secure();
  return List.generate(16, (_) => r.nextInt(256).toRadixString(16).padLeft(2, '0')).join();
}

/// Short code printed on labels this app makes.
String newLabelCode() {
  const letters = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  final r = Random.secure();
  return List.generate(8, (_) => letters[r.nextInt(letters.length)]).join();
}

class Store extends ChangeNotifier {
  Store({http.Client? client, FlutterSecureStorage? secure})
      : _http = client ?? http.Client(),
        _secure = secure ?? const FlutterSecureStorage();

  final http.Client _http;
  final FlutterSecureStorage _secure;
  late SharedPreferences _prefs;

  String server = '';
  String? _token;
  Map<String, dynamic> _base = {};
  List<Map<String, dynamic>> _pending = [];
  Data data = Data.empty();

  String status = '';
  bool online = true;
  bool _busy = false;
  Timer? _poll;
  Timer? _soon;

  bool get signedIn => _token != null;
  bool get loaded => _base.isNotEmpty;
  int get unsent => _pending.length;

  Future<void> load() async {
    _prefs = await SharedPreferences.getInstance();
    server = _prefs.getString('server') ?? '';
    try {
      _token = await _secure.read(key: 'token');
    } catch (_) {
      _token = null; // e.g. restored from a backup onto another phone
    }
    try {
      _base = jsonDecode(_prefs.getString('base') ?? '{}') as Map<String, dynamic>;
      _pending = (jsonDecode(_prefs.getString('pending') ?? '[]') as List).cast<Map<String, dynamic>>();
    } catch (_) {
      _base = {};
      _pending = [];
    }
    _rebuild();
  }

  void _rebuild() {
    final d = Data.fromJson(_base);
    for (final op in _pending) {
      d.apply(op);
    }
    data = d;
  }

  Future<void> _persist() async {
    await _prefs.setString('base', jsonEncode(_base));
    await _prefs.setString('pending', jsonEncode(_pending));
  }

  /// Applies changes on screen at once and sends them in the background.
  void commit(List<Map<String, dynamic>> ops) {
    if (ops.isEmpty) return;
    _pending.addAll(ops);
    for (final op in ops) {
      data.apply(op);
    }
    _persist();
    notifyListeners();
    _soon?.cancel();
    _soon = Timer(const Duration(milliseconds: 200), sync);
  }

  Future<Map<String, dynamic>> _call(String action, {Object? body, String? base}) async {
    final uri = Uri.parse('${base ?? server}/api.php?action=$action');
    final headers = {
      if (_token != null) 'Authorization': 'Bearer $_token',
      if (body != null) 'Content-Type': 'application/json',
    };
    http.Response res;
    try {
      res = await (body == null ? _http.get(uri, headers: headers) : _http.post(uri, headers: headers, body: jsonEncode(body)))
          .timeout(const Duration(seconds: 20));
    } catch (_) {
      throw ApiException(0, "Can't reach the server. Check your connection.");
    }
    Map<String, dynamic>? out;
    try {
      out = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {}
    if (res.statusCode != 200 || out == null) {
      throw ApiException(res.statusCode, out?['error'] as String? ?? 'Server error (${res.statusCode}). Is the address right?');
    }
    return out;
  }

  Future<void> signIn(String address, {String? code, String? name, String? password}) async {
    final url = normalizeServer(address);
    _token = null;
    final r = await _call('login', base: url, body: code != null ? {'code': code} : {'name': name, 'password': password});
    if (url != server) {
      _base = {};
      _pending = [];
      _rebuild();
      await _persist();
    }
    server = url;
    _token = r['token'] as String;
    await _prefs.setString('server', server);
    await _secure.write(key: 'token', value: _token);
    notifyListeners();
    start();
  }

  Future<void> signOut() async {
    stop();
    _token = null;
    _base = {};
    _pending = [];
    _rebuild();
    await _secure.delete(key: 'token');
    await _persist();
    notifyListeners();
  }

  /// The session ended (revoked or password changed): ask to sign in again, keeping unsent scans.
  Future<void> _expire() async {
    stop();
    _token = null;
    await _secure.delete(key: 'token');
    notifyListeners();
  }

  void start() {
    stop();
    if (!signedIn) return;
    _poll = Timer.periodic(const Duration(seconds: 10), (_) => sync());
    sync();
  }

  void stop() {
    _poll?.cancel();
    _soon?.cancel();
  }

  Future<void> sync() async {
    if (_busy || !signedIn) return;
    _busy = true;
    var again = false;
    try {
      Map<String, dynamic>? fresh;
      if (_pending.isNotEmpty) {
        final batch = _pending.take(200).toList();
        try {
          fresh = await _call('ops', body: {'ops': batch});
          _pending.removeRange(0, min(batch.length, _pending.length));
        } on ApiException catch (e) {
          if (e.status != 400) rethrow;
          _pending.removeRange(0, min(batch.length, _pending.length)); // never accepted: don't get stuck
          fresh = await _call('state');
        }
        again = _pending.isNotEmpty;
      } else if (!loaded || (await _call('rev'))['rev'] != _base['rev']) {
        fresh = await _call('state');
      }
      if (!signedIn) return;
      final changed = fresh != null || !online || status.isNotEmpty;
      online = true;
      status = '';
      if (fresh != null) {
        _base = fresh;
        _rebuild();
        await _persist();
      }
      if (changed) notifyListeners();
    } on ApiException catch (e) {
      if (e.status == 401) {
        await _expire();
      } else if (online || status != e.message) {
        online = e.status != 0;
        status = e.status == 0 ? '' : e.message;
        notifyListeners();
      }
    } finally {
      _busy = false;
    }
    if (again) unawaited(sync());
  }

  /// Owner only: returns the new person's access code, shown once.
  Future<String> invite(String name) async {
    final r = await _call('invite', body: {'name': name});
    unawaited(sync());
    return r['code'] as String;
  }

  Future<void> revoke(String personId) async {
    await _call('revoke', body: {'id': personId});
    await sync();
  }

  /* ---------- common changes ---------- */

  /// Makes a box with its own label code, plus [code] if it was made by scanning an existing barcode.
  String addBox(String name, {String? code, required int color}) {
    final id = newId();
    commit([
      {'op': 'box.add', 'id': id, 'v': {'name': name, 'color': color, 'notes': '', 'created': DateTime.now().millisecondsSinceEpoch}},
      {'op': 'code.add', 'box': id, 'code': '$server/?b=${newLabelCode()}'},
      if (code != null) {'op': 'code.add', 'box': id, 'code': code},
    ]);
    return id;
  }

  String addScan(String boxId, {double? lat, double? lng, double? acc, String note = ''}) {
    final id = newId();
    commit([
      {
        'op': 'scan.add',
        'id': id,
        'box': boxId,
        'v': {'at': DateTime.now().millisecondsSinceEpoch, 'lat': lat, 'lng': lng, 'acc': acc, 'place': '', 'note': note},
      }
    ]);
    return id;
  }

  void setScan(String id, {String? place, String? note}) => commit([
        {
          'op': 'scan.set',
          'id': id,
          'v': {'place': ?place, 'note': ?note},
        }
      ]);

  void deleteScan(String id) => commit([
        {'op': 'scan.del', 'id': id}
      ]);

  void setBox(String id, Map<String, dynamic> values) => commit([
        {'op': 'box.set', 'id': id, 'v': values}
      ]);

  void setItem(String boxId, String partId, int qty) => commit([
        {'op': 'item.set', 'box': boxId, 'part': partId, 'v': {'qty': qty}}
      ]);

  @override
  void dispose() {
    stop();
    super.dispose();
  }
}
