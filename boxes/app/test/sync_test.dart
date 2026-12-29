// The app's data layer against the real server (boxes/server/api.php on a throwaway SQLite database).
import 'dart:io';

import 'package:boxtrack/location.dart';
import 'package:boxtrack/models.dart';
import 'package:boxtrack/store.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

class Flaky extends http.BaseClient {
  final _real = http.Client();
  bool offline = false;
  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) {
    if (offline) throw const SocketException('offline');
    return _real.send(request);
  }
}

Future<void> until(bool Function() ready) async {
  for (var i = 0; i < 200 && !ready(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 25));
  }
  expect(ready(), isTrue);
}

void main() {
  late Directory dir;
  late Process php;
  const server = 'http://127.0.0.1:8765/boxes';

  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    HttpOverrides.global = null; // the test binding blocks real requests; this test wants them
    dir = Directory.systemTemp.createTempSync('boxtrack');
    Directory('${dir.path}/checklist').createSync();
    Directory('${dir.path}/boxes').createSync();
    File('../server/api.php').copySync('${dir.path}/boxes/api.php');
    final hash = (await Process.run('php', ['-r', "echo password_hash('owner-pw', PASSWORD_DEFAULT);"])).stdout as String;
    File('${dir.path}/checklist/config.php').writeAsStringSync("<?php return ['dsn' => 'sqlite:${dir.path}/db.sqlite', 'db_user' => '', 'db_pass' => '', 'password_hash' => '$hash', 'token_secret' => 's'];");
    php = await Process.start('php', ['-S', '127.0.0.1:8765', '-t', dir.path]);
    await Future<void>.delayed(const Duration(milliseconds: 800));
  });
  tearDownAll(() {
    php.kill();
    dir.deleteSync(recursive: true);
  });

  Future<Store> phone(Flaky net) async {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    final s = Store(client: net);
    await s.load();
    return s;
  }

  test('owner and a member share boxes, scans made offline arrive later, removal signs out', () async {
    final ownerNet = Flaky(), memberNet = Flaky();
    final owner = await phone(ownerNet);
    await expectLater(owner.signIn(server, name: 'Sam', password: 'wrong'), throwsA(isA<ApiException>()));
    await owner.signIn(server, name: 'Sam', password: 'owner-pw');
    await until(() => owner.loaded);
    expect(owner.data.isOwner, isTrue);

    final box = owner.addBox('Red case', code: '0012345678905', color: 0xFFE53935);
    owner.commit([
      {'op': 'part.add', 'id': 'p1', 'v': {'name': 'LiPo battery', 'category': '', 'qty': 4, 'created': 1}},
    ]);
    owner.setItem(box, 'p1', 3);
    await until(() => owner.unsent == 0);
    expect(owner.data.boxForCode('0012345678905')!.title, 'Red case');

    final code = await owner.invite('Alex');
    final member = await phone(memberNet);
    await member.signIn(server, code: code);
    await until(() => member.loaded);
    expect(member.data.isOwner, isFalse);
    expect(member.data.whereIs('p1').values.single, 3);
    final label = member.data.codes.keys.firstWhere((c) => labelCode(c) != null);
    expect(member.data.boxForCode(label.replaceFirst('127.0.0.1', 'elsewhere.example'))?.id, box, reason: 'labels survive a change of address');

    memberNet.offline = true;
    final scan = member.addScan(box, lat: 61.2181, lng: -149.9003);
    member.setScan(scan, place: 'Hangar 2', note: 'Loaded');
    await until(() => !member.online);
    expect(member.unsent, 2);
    expect(member.data.lastSeen(box)!.place, 'Hangar 2', reason: 'shown before it is sent');

    memberNet.offline = false;
    await member.sync();
    await until(() => member.unsent == 0);
    await owner.sync();
    final seen = owner.data.lastSeen(box)!;
    expect([seen.place, seen.note, owner.data.personName(seen.person)], ['Hangar 2', 'Loaded', 'Alex']);

    await owner.revoke(owner.data.people.values.firstWhere((p) => p.name == 'Alex').id);
    member.addScan(box);
    await until(() => !member.signedIn);
    expect(member.unsent, 1, reason: 'kept until they sign in again');
    owner.dispose();
    member.dispose();
  });

  test('addresses are short and do not repeat the city', () {
    expect(shortAddress(number: '621', road: 'W 6th Ave', street: '621 W 6th Ave Suite A, Anchorage, AK 99501, USA', city: 'Anchorage'), '621 W 6th Ave, Anchorage');
    expect(shortAddress(street: '621 W 6th Ave, Anchorage, AK 99501, USA', city: 'Anchorage'), '621 W 6th Ave, Anchorage');
    expect(shortAddress(city: '', region: 'Alaska'), 'Alaska');
    expect(shortAddress(), isNull);
  });

  test('server addresses and invites', () {
    expect(normalizeServer(' example.com/boxes/ '), 'https://example.com/boxes');
    expect(normalizeServer('https://example.com/boxes/api.php'), 'https://example.com/boxes');
    expect(() => normalizeServer(''), throwsA(isA<ApiException>()));
    expect(parseInvite(inviteQr('https://a.example/boxes', 'AAAA-BBBB-CCCC'))?.code, 'AAAA-BBBB-CCCC');
    expect(parseInvite('https://a.example/boxes/?b=ABCD2345'), isNull);
    expect(labelCode('https://a.example/boxes/?b=ABCD2345'), 'ABCD2345');
  });
}
