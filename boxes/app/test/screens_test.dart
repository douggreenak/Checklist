// Screens with sample data and no server.
import 'dart:convert';

import 'package:boxtrack/main.dart';
import 'package:boxtrack/screens/box.dart';
import 'package:boxtrack/screens/labels.dart';
import 'package:boxtrack/screens/map.dart';
import 'package:boxtrack/store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:pdf/pdf.dart';
import 'package:shared_preferences/shared_preferences.dart';

final now = DateTime.now().millisecondsSinceEpoch;
Map<String, dynamic> scan(String id, String box, int minutesAgo, double lat, String place) =>
    {'id': id, 'box': box, 'at': now - minutesAgo * 60000, 'lat': lat, 'lng': -149.9, 'acc': 5, 'place': place, 'note': '', 'person': 'me'};

final sample = {
  'rev': '1.1',
  'me': {'id': 'me', 'name': 'Sam', 'role': 'owner'},
  'boxes': [
    {'id': 'b1', 'name': 'Red case', 'color': 0xFFE53935, 'notes': '', 'archived': 0, 'created': 1},
    {'id': 'b2', 'name': 'Blue bag', 'color': 0xFF1E7BE0, 'notes': '', 'archived': 0, 'created': 2},
  ],
  'codes': [],
  'items': [
    {'box': 'b1', 'part': 'p1', 'qty': 2},
  ],
  'scans': [scan('s1', 'b1', 5, 61.20, 'Hangar 2'), scan('s2', 'b1', 3000, 61.30, 'Garage'), scan('s3', 'b2', 60, 61.25, 'Truck')],
  'people': [
    {'id': 'me', 'name': 'Sam', 'role': 'owner', 'revoked': 0},
  ],
  'parts': [
    {'id': 'p1', 'name': 'LiPo battery', 'category': 'Power', 'qty': 4},
    {'id': 'p2', 'name': 'Goggles', 'category': 'Video', 'qty': 1},
  ],
  'kits': [
    {'id': 'k1', 'name': 'FPV drone', 'color': 0xFFE8710A},
  ],
  'links': [
    {'kit': 'k1', 'part': 'p1', 'qty': 2},
    {'kit': 'k1', 'part': 'p2', 'qty': 1},
  ],
};

void main() {
  setUp(() => showMapTiles = false);

  Future<Store> open(WidgetTester tester, {bool signedIn = true, Size size = const Size(390, 800)}) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    SharedPreferences.setMockInitialValues({'server': 'https://example.com/boxes', 'base': jsonEncode(sample)});
    FlutterSecureStorage.setMockInitialValues(signedIn ? {'token': 't'} : {});
    final store = Store(client: MockClient((_) async => http.Response('nope', 500)));
    await store.load();
    await tester.pumpWidget(BoxTrackApp(store));
    addTearDown(store.stop);
    await tester.pump(const Duration(seconds: 1));
    return store;
  }

  Future<void> finish(WidgetTester tester, Store store) async {
    store.stop();
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 10));
  }

  testWidgets('sign-in screen offers the invite scan first', (tester) async {
    final store = await open(tester, signedIn: false);
    expect(find.text('Scan my invite'), findsOneWidget);
    await tester.tap(find.text("I'm the owner"));
    await tester.pump();
    expect(find.text('Checklist password'), findsOneWidget);
    await finish(tester, store);
  });

  testWidgets('boxes show where they were last seen, and search looks inside them', (tester) async {
    final store = await open(tester);
    expect(find.text('Hangar 2'), findsOneWidget);
    expect(find.text('5 min ago'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'lipo');
    await tester.pump();
    expect(find.text('Red case'), findsOneWidget);
    expect(find.text('Blue bag'), findsNothing);
    expect(find.textContaining('Has LiPo battery ×2'), findsOneWidget);
    await finish(tester, store);
  });

  testWidgets('a box shows contents and its log, and can be checked', (tester) async {
    final store = await open(tester, size: const Size(390, 1400));
    await tester.tap(find.text('Red case'));
    await tester.pumpAndSettle();
    expect(find.byType(BoxScreen), findsOneWidget);
    expect(find.text('Garage'), findsOneWidget);
    await tester.tap(find.text('Check'));
    await tester.pump();
    expect(find.text('1 still to find'), findsOneWidget);
    await tester.tap(find.byType(Checkbox));
    await tester.pump();
    expect(find.text('Everything is here ✓'), findsOneWidget);
    await finish(tester, store);
  });

  testWidgets('kits say which box each part is in and what is missing', (tester) async {
    final store = await open(tester);
    await tester.tap(find.text('Kits'));
    await tester.pumpAndSettle();
    expect(find.text('1 of 2 parts are in boxes'), findsOneWidget);
    await tester.tap(find.text('FPV drone'));
    await tester.pumpAndSettle();
    expect(find.text('2 in Red case'), findsOneWidget);
    expect(find.text('Not in any box'), findsOneWidget);
    await finish(tester, store);
  });

  testWidgets('map has a pin per place and the trail is oldest first', (tester) async {
    final store = await open(tester);
    expect(pins(store.data).length, 2);
    expect(trailStops(store.data, 'b1').map((s) => s.place), ['Garage', 'Hangar 2']);
    await tester.tap(find.text('Map'));
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    await finish(tester, store);
  });

  testWidgets('new box from the list, and nothing overflows on a small phone', (tester) async {
    final store = await open(tester, size: const Size(320, 568));
    await tester.tap(find.byTooltip('New box'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField).last, 'Tool bag');
    await tester.tap(find.text('Create'));
    await tester.pumpAndSettle();
    expect(find.text('Tool bag'), findsOneWidget);
    expect(store.data.codes.values, contains(store.data.boxes.values.firstWhere((b) => b.name == 'Tool bag').id));
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Settings'));
    await tester.pumpAndSettle();
    expect(find.text('Add a person'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await finish(tester, store);
  });

  test('label sheet is a PDF', () async {
    final bytes = await labelSheet([for (var i = 0; i < 12; i++) (name: 'Box $i', code: 'https://example.com/boxes/?b=ABCD234$i')], PdfPageFormat.letter);
    expect(String.fromCharCodes(bytes.take(4)), '%PDF');
  });
}
