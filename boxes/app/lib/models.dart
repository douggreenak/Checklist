/// The data as the server sends it, and how a not-yet-sent change alters it (mirrors boxes/server/api.php).
library;

import 'dart:convert';

class Box {
  Box(this.id, this.name, this.color, this.notes, this.archived, this.created);
  final String id;
  String name;
  int color;
  String notes;
  bool archived;
  final int created;
  String get title => name.trim().isEmpty ? 'Unnamed box' : name.trim();
}

class Scan {
  Scan(this.id, this.box, this.at, this.lat, this.lng, this.acc, this.place, this.note, this.person);
  final String id, box, person;
  final DateTime at;
  final double? lat, lng, acc;
  String place, note;
  bool get located => lat != null && lng != null;
}

class Part {
  Part(this.id, this.name, this.category, this.qty);
  final String id, name, category;
  final int qty;
}

class Kit {
  Kit(this.id, this.name, this.color);
  final String id, name;
  final int color;
}

class Person {
  Person(this.id, this.name, this.role, this.revoked);
  final String id, name, role;
  final bool revoked;
}

class Link {
  Link(this.kit, this.part, this.qty);
  final String kit, part;
  final int qty;
}

double? _num(dynamic v) => (v as num?)?.toDouble();

class Data {
  Data.empty();

  factory Data.fromJson(Map<String, dynamic> j) {
    final d = Data.empty();
    Iterable<Map<String, dynamic>> rows(String k) => ((j[k] as List?) ?? const []).cast<Map<String, dynamic>>();
    final me = j['me'] as Map<String, dynamic>?;
    d.myId = me?['id'] as String? ?? '';
    d.myName = me?['name'] as String? ?? '';
    d.isOwner = me?['role'] == 'owner';
    for (final b in rows('boxes')) {
      d.boxes[b['id']] = Box(b['id'], b['name'], b['color'], b['notes'], b['archived'] == 1, b['created']);
    }
    for (final c in rows('codes')) {
      d.codes[c['code']] = c['box'];
    }
    for (final i in rows('items')) {
      (d.items[i['box']] ??= {})[i['part']] = i['qty'];
    }
    for (final s in rows('scans')) {
      d.scans[s['id']] = Scan(s['id'], s['box'], DateTime.fromMillisecondsSinceEpoch(s['at']), _num(s['lat']), _num(s['lng']),
          _num(s['acc']), s['place'], s['note'], s['person']);
    }
    for (final p in rows('parts')) {
      d.parts[p['id']] = Part(p['id'], p['name'], p['category'], p['qty']);
    }
    for (final k in rows('kits')) {
      d.kits.add(Kit(k['id'], k['name'], k['color']));
    }
    for (final l in rows('links')) {
      d.links.add(Link(l['kit'], l['part'], l['qty']));
    }
    for (final p in rows('people')) {
      d.people[p['id']] = Person(p['id'], p['name'], p['role'], p['revoked'] == 1);
    }
    return d;
  }

  String myId = '', myName = '';
  bool isOwner = false;
  final Map<String, Box> boxes = {};
  final Map<String, String> codes = {};
  final Map<String, Map<String, int>> items = {};
  final Map<String, Scan> scans = {};
  final Map<String, Part> parts = {};
  final List<Kit> kits = [];
  final List<Link> links = [];
  final Map<String, Person> people = {};

  void apply(Map<String, dynamic> op) {
    final v = (op['v'] as Map?)?.cast<String, dynamic>() ?? const <String, dynamic>{};
    final id = op['id'] as String?;
    _history = null;
    switch (op['op']) {
      case 'box.add':
        boxes.putIfAbsent(id!, () => Box(id, v['name'], v['color'], v['notes'] ?? '', false, v['created']));
      case 'box.set':
        final b = boxes[id];
        if (b == null) return;
        b.name = v['name'] ?? b.name;
        b.color = v['color'] ?? b.color;
        b.notes = v['notes'] ?? b.notes;
        b.archived = v['archived'] == null ? b.archived : v['archived'] == true || v['archived'] == 1;
      case 'code.add':
        if (boxes.containsKey(op['box'])) codes[op['code']] = op['box'];
      case 'code.del':
        codes.remove(op['code']);
      case 'item.set':
        final m = items[op['box']] ??= {};
        final qty = v['qty'] as int;
        if (qty > 0 && boxes.containsKey(op['box']) && parts.containsKey(op['part'])) {
          m[op['part']] = qty;
        } else {
          m.remove(op['part']);
        }
      case 'part.add':
        parts.putIfAbsent(id!, () => Part(id, v['name'], v['category'] ?? '', v['qty'] ?? 1));
      case 'scan.add':
        if (!boxes.containsKey(op['box'])) return;
        scans.putIfAbsent(
            id!,
            () => Scan(id, op['box'], DateTime.fromMillisecondsSinceEpoch(v['at']), _num(v['lat']), _num(v['lng']), _num(v['acc']),
                v['place'] ?? '', v['note'] ?? '', myId));
      case 'scan.set':
        final s = scans[id];
        if (s == null) return;
        s.place = v['place'] ?? s.place;
        s.note = v['note'] ?? s.note;
      case 'scan.del':
        if (isOwner || scans[id]?.person == myId) scans.remove(id);
    }
  }

  Map<String, List<Scan>>? _history;

  /// A box's scans, newest first.
  List<Scan> history(String boxId) {
    if (_history == null) {
      _history = {};
      for (final s in scans.values.toList()..sort((a, b) => b.at.compareTo(a.at))) {
        (_history![s.box] ??= []).add(s);
      }
    }
    return _history![boxId] ?? const [];
  }

  Scan? lastSeen(String boxId) => history(boxId).firstOrNull;
  Scan? lastLocated(String boxId) => history(boxId).where((s) => s.located).firstOrNull;
  String personName(String id) => people[id]?.name ?? (id == myId ? myName : 'Someone');

  /// Boxes not archived, most recently scanned first.
  List<Box> get activeBoxes {
    int when(Box b) => lastSeen(b.id)?.at.millisecondsSinceEpoch ?? b.created;
    return boxes.values.where((b) => !b.archived).toList()..sort((a, b) => when(b).compareTo(when(a)));
  }

  /// The box a scanned code belongs to. Labels also match by their short code, whatever address they carry.
  Box? boxForCode(String raw) {
    final code = raw.trim();
    var id = codes[code];
    if (id == null) {
      final short = labelCode(code);
      if (short != null) {
        id = codes.entries.where((e) => labelCode(e.key) == short).firstOrNull?.value;
      }
    }
    return boxes[id];
  }

  /// Where the copies of a part are: box -> quantity.
  Map<Box, int> whereIs(String partId) => {
        for (final e in items.entries)
          if (e.value[partId] != null && boxes[e.key] != null && !boxes[e.key]!.archived) boxes[e.key]!: e.value[partId]!,
      };
}

/// The short code inside one of our label links ("https://…/?b=ABCD2345"), or null.
String? labelCode(String s) => RegExp(r'[?&]b=([A-Z0-9]{8})$').firstMatch(s)?.group(1);

/// The contents of the QR code the owner shows to add a person.
String inviteQr(String server, String code) => jsonEncode({'boxtrack': 1, 'server': server, 'code': code});

({String server, String code})? parseInvite(String raw) {
  try {
    final j = jsonDecode(raw) as Map<String, dynamic>;
    if (j['boxtrack'] != 1) return null;
    return (server: j['server'] as String, code: j['code'] as String);
  } catch (_) {
    return null;
  }
}
