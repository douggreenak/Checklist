import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

import '../models.dart';
import '../store.dart';
import '../ui.dart';
import 'box.dart';

/// Tiles from OpenStreetMap (no key or account needed). Set to false in tests, which must not use the network.
bool showMapTiles = true;

LatLng pointOf(Scan s) => LatLng(s.lat!, s.lng!);

Widget baseMap(BuildContext context, {required List<Widget> layers, required List<LatLng> fit, MapController? controller, bool interactive = true}) {
  final dark = Theme.of(context).brightness == Brightness.dark;
  return FlutterMap(
    mapController: controller,
    options: MapOptions(
      initialCenter: fit.isEmpty ? const LatLng(39, -98) : fit.first,
      initialZoom: fit.isEmpty ? 3 : 15,
      initialCameraFit: fit.length > 1 ? CameraFit.coordinates(coordinates: fit, padding: interactive ? const EdgeInsets.fromLTRB(48, 48, 48, 100) : const EdgeInsets.all(24), maxZoom: 16) : null,
      interactionOptions: InteractionOptions(flags: interactive ? InteractiveFlag.all & ~InteractiveFlag.rotate : InteractiveFlag.none),
    ),
    children: [
      if (showMapTiles)
        TileLayer(
          urlTemplate: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
          userAgentPackageName: 'boxtrack.app',
          tileBuilder: dark ? darkModeTileBuilder : null,
        ),
      ...layers,
      Align(
        alignment: Alignment.bottomRight,
        child: Container(
          color: Theme.of(context).colorScheme.surface.withValues(alpha: .75),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          child: const Text('© OpenStreetMap', maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 11)),
        ),
      ),
    ],
  );
}

/// Boxes last seen within a few metres of each other share one pin.
List<({LatLng at, List<Box> boxes})> pins(Data data) {
  const near = Distance();
  final out = <({LatLng at, List<Box> boxes})>[];
  for (final box in data.activeBoxes) {
    final s = data.lastLocated(box.id);
    if (s == null) continue;
    final here = pointOf(s);
    final pin = out.where((p) => near(p.at, here) < 40).firstOrNull;
    if (pin == null) {
      out.add((at: here, boxes: [box]));
    } else {
      pin.boxes.add(box);
    }
  }
  return out;
}

Marker _pin(LatLng at, int color, String label, VoidCallback onTap, {double size = 46}) => Marker(
      point: at,
      width: size,
      height: size,
      child: GestureDetector(
        onTap: onTap,
        child: Container(
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: colorOf(color),
            shape: BoxShape.circle,
            border: Border.all(color: Colors.white, width: 3),
            boxShadow: const [BoxShadow(blurRadius: 6, color: Colors.black38)],
          ),
          child: Text(label, style: TextStyle(color: onColor(color), fontWeight: FontWeight.w800)),
        ),
      ),
    );

/// Where every box was last seen.
class MapTab extends StatelessWidget {
  const MapTab(this.store, {super.key});
  final Store store;

  void _open(BuildContext context, String boxId) => Navigator.push(context, MaterialPageRoute(builder: (_) => BoxScreen(store, boxId)));

  void _list(BuildContext context, List<Box> boxes) => showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        builder: (sheet) => SafeArea(
          child: ListView(shrinkWrap: true, children: [
            for (final b in boxes)
              ListTile(
                leading: BoxBadge(b, size: 40),
                title: Text(b.title),
                subtitle: Text(seenLine(store.data.lastLocated(b.id))),
                onTap: () {
                  Navigator.pop(sheet);
                  _open(context, b.id);
                },
              ),
          ]),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final all = pins(store.data);
    if (all.isEmpty) {
      return const Empty(Icons.map_rounded, 'Nothing on the map yet', 'Scan a box and it appears where you scanned it.');
    }
    return baseMap(
      context,
      // A new key re-frames the map when the set of places changes.
      fit: [for (final p in all) p.at],
      layers: [
        MarkerLayer(markers: [
          for (final p in all)
            _pin(p.at, p.boxes.first.color, p.boxes.length > 1 ? '${p.boxes.length}' : p.boxes.first.title.characters.first.toUpperCase(),
                () => p.boxes.length > 1 ? _list(context, p.boxes) : _open(context, p.boxes.first.id)),
        ]),
      ],
    );
  }
}

/// One box's journey: a numbered stop for each place, joined in order.
class TrailScreen extends StatefulWidget {
  const TrailScreen(this.store, this.boxId, {super.key});
  final Store store;
  final String boxId;
  @override
  State<TrailScreen> createState() => _TrailScreenState();
}

class _TrailScreenState extends State<TrailScreen> {
  final _map = MapController();

  @override
  Widget build(BuildContext context) {
    final box = widget.store.data.boxes[widget.boxId]!;
    final stops = trailStops(widget.store.data, widget.boxId);
    return Scaffold(
      appBar: AppBar(title: Text(box.title)),
      body: Column(children: [
        Expanded(flex: 3, child: trailMap(context, box, stops, controller: _map)),
        Expanded(
          flex: 2,
          child: ListView(children: [
            for (var i = stops.length - 1; i >= 0; i--)
              ListTile(
                leading: CircleAvatar(backgroundColor: colorOf(box.color), foregroundColor: onColor(box.color), child: Text('${i + 1}')),
                title: Text(placeOf(stops[i])),
                subtitle: Text('${dayLabel(stops[i].at)}, ${clock(stops[i].at)} · ${widget.store.data.personName(stops[i].person)}'),
                onTap: () => _map.move(pointOf(stops[i]), 16),
              ),
          ]),
        ),
      ]),
    );
  }
}

/// Located scans oldest first, with repeat scans at the same spot merged into the latest one.
List<Scan> trailStops(Data data, String boxId) {
  const near = Distance();
  final out = <Scan>[];
  for (final s in data.history(boxId).reversed.where((s) => s.located)) {
    if (out.isNotEmpty && near(pointOf(out.last), pointOf(s)) < 40) out.removeLast();
    out.add(s);
  }
  return out;
}

Widget trailMap(BuildContext context, Box box, List<Scan> stops, {MapController? controller, bool interactive = true}) => baseMap(
      context,
      controller: controller,
      interactive: interactive,
      fit: [for (final s in stops.reversed) pointOf(s)],
      layers: [
        PolylineLayer(polylines: [
          if (stops.length > 1) Polyline(points: [for (final s in stops) pointOf(s)], strokeWidth: 4, color: Theme.of(context).colorScheme.primary),
        ]),
        MarkerLayer(markers: [
          for (var i = 0; i < stops.length; i++)
            _pin(pointOf(stops[i]), i == stops.length - 1 ? box.color : 0xFF546E7A, '${i + 1}', () {}, size: i == stops.length - 1 ? 42 : 30),
        ]),
      ],
    );
