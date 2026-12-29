import 'package:flutter/material.dart';

import '../location.dart';
import '../models.dart';
import '../store.dart';
import '../ui.dart';
import 'box.dart';
import 'map.dart';
import 'scan.dart';
import 'settings.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen(this.store, {super.key});
  final Store store;
  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  int _tab = 0;
  final _search = TextEditingController();

  Store get store => widget.store;

  void _open(Widget screen) => Navigator.push(context, MaterialPageRoute(builder: (_) => screen));

  Future<void> _newBox() async {
    final name = await askText(context, 'New box', hint: 'Red Pelican case', ok: 'Create');
    if (name == null || name.isEmpty) return;
    final id = store.addBox(name, color: palette[store.data.boxes.length % palette.length]);
    if (mounted) _open(BoxScreen(store, id));
  }

  @override
  void initState() {
    super.initState();
    fillMissingPlaces(store);
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: store,
        builder: (context, _) => Scaffold(
          appBar: AppBar(
            title: Text(const ['Boxes', 'Map', 'Kits'][_tab], style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
            actions: [
              if (_tab == 0) IconButton(tooltip: 'New box', icon: const Icon(Icons.add_box_outlined), onPressed: _newBox),
              IconButton(tooltip: 'Settings', icon: const Icon(Icons.settings_outlined), onPressed: () => _open(SettingsScreen(store))),
            ],
          ),
          body: Column(children: [
            SyncBar(store),
            Expanded(
              child: !store.loaded && store.data.boxes.isEmpty
                  ? (store.online ? const Center(child: CircularProgressIndicator.adaptive()) : const Empty(Icons.cloud_off_rounded, 'No connection', 'Connect once to load your boxes.'))
                  : switch (_tab) { 0 => _boxes(context), 1 => MapTab(store), _ => _kits(context) },
            ),
          ]),
          floatingActionButtonLocation: FloatingActionButtonLocation.centerFloat,
          floatingActionButton: FloatingActionButton.extended(
            onPressed: () => _open(ScanScreen(store)),
            icon: const Icon(Icons.qr_code_scanner_rounded, size: 22),
            label: const Text('Scan', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700)),
          ),
          bottomNavigationBar: NavigationBar(
            selectedIndex: _tab,
            onDestinationSelected: (i) => setState(() => _tab = i),
            destinations: const [
              NavigationDestination(icon: Icon(Icons.inventory_2_outlined), selectedIcon: Icon(Icons.inventory_2_rounded), label: 'Boxes'),
              NavigationDestination(icon: Icon(Icons.map_outlined), selectedIcon: Icon(Icons.map_rounded), label: 'Map'),
              NavigationDestination(icon: Icon(Icons.home_repair_service_outlined), selectedIcon: Icon(Icons.home_repair_service_rounded), label: 'Kits'),
            ],
          ),
        ),
      );

  /// Boxes, most recently seen first. Searching also looks inside them.
  Widget _boxes(BuildContext context) {
    final data = store.data;
    final boxes = data.activeBoxes;
    if (boxes.isEmpty) {
      return Empty(Icons.inventory_2_rounded, 'No boxes yet', 'Scan a label that is already on a box, or make a box and print a label for it.',
          action: FilledButton.icon(onPressed: _newBox, icon: const Icon(Icons.add_rounded), label: const Text('New box')));
    }
    final q = _search.text.trim().toLowerCase();
    final rows = <({Box box, String? found})>[];
    for (final b in boxes) {
      final inside = [
        for (final e in (data.items[b.id] ?? const <String, int>{}).entries)
          if (q.isNotEmpty && (data.parts[e.key]?.name.toLowerCase().contains(q) ?? false)) '${data.parts[e.key]!.name} ×${e.value}',
      ];
      final named = '${b.title} ${b.notes} ${data.lastSeen(b.id)?.place ?? ''}'.toLowerCase().contains(q);
      if (q.isEmpty || named || inside.isNotEmpty) rows.add((box: b, found: inside.isEmpty ? null : 'Has ${inside.join(', ')}'));
    }
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(8, 0, 8, 4),
        child: TextField(
          controller: _search,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            prefixIcon: const Icon(Icons.search_rounded, size: 20),
            prefixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 40),
            suffixIconConstraints: const BoxConstraints(minWidth: 40, minHeight: 40),
            hintText: 'Find a box, part or place',
            suffixIcon: q.isEmpty ? null : IconButton(tooltip: 'Clear', icon: const Icon(Icons.close_rounded), onPressed: () => setState(_search.clear)),
          ),
        ),
      ),
      Expanded(
        child: RefreshIndicator(
          onRefresh: store.sync,
          child: ListView(
            padding: const EdgeInsets.only(bottom: 64),
            children: [
              if (rows.isEmpty) const Padding(padding: EdgeInsets.all(32), child: Text('Nothing matches.', textAlign: TextAlign.center)),
              for (final r in rows) ...[
                ListTile(
                  leading: BoxBadge(r.box),
                  title: Row(children: [
                    Expanded(child: Text(r.box.title, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14))),
                    if (data.lastSeen(r.box.id) case final seen?) Text(ago(seen.at), style: Theme.of(context).textTheme.bodySmall),
                  ]),
                  subtitle: Text([?r.found, placeOf(data.lastSeen(r.box.id))].join(' · '), maxLines: 1, overflow: TextOverflow.ellipsis),
                  onTap: () => _open(BoxScreen(store, r.box.id)),
                ),
                const Divider(height: 1, indent: 52),
              ],
            ],
          ),
        ),
      ),
    ]);
  }

  /// Gear kits, showing how much of each is packed into boxes.
  Widget _kits(BuildContext context) {
    final data = store.data;
    if (data.kits.isEmpty) return const Empty(Icons.home_repair_service_rounded, 'No kits yet', 'Make kits in the Gear web app and they appear here.');
    return ListView(padding: const EdgeInsets.only(bottom: 64), children: [
      for (final k in data.kits)
        Builder(builder: (context) {
          final links = data.links.where((l) => l.kit == k.id && data.parts[l.part] != null).toList();
          final boxed = links.where((l) => data.whereIs(l.part).values.fold(0, (a, b) => a + b) >= l.qty).length;
          return Column(mainAxisSize: MainAxisSize.min, children: [
            ListTile(
              leading: CircleAvatar(backgroundColor: colorOf(k.color), radius: 8),
              title: Text(k.name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
              subtitle: Text(links.isEmpty ? 'No parts' : '$boxed of ${links.length} parts are in boxes'),
              trailing: const Icon(Icons.chevron_right_rounded, size: 20),
              onTap: () => _open(KitScreen(store, k)),
            ),
            const Divider(height: 1),
          ]);
        }),
    ]);
  }
}

/// Which box each part of a kit is in.
class KitScreen extends StatelessWidget {
  const KitScreen(this.store, this.kit, {super.key});
  final Store store;
  final Kit kit;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: store,
        builder: (context, _) {
          final data = store.data;
          final t = Theme.of(context);
          final links = data.links.where((l) => l.kit == kit.id && data.parts[l.part] != null).toList()
            ..sort((a, b) => data.parts[a.part]!.name.toLowerCase().compareTo(data.parts[b.part]!.name.toLowerCase()));
          final boxes = <Box>{for (final l in links) ...data.whereIs(l.part).keys};
          return Scaffold(
            appBar: AppBar(title: Text(kit.name)),
            body: ListView(children: [
              if (boxes.isNotEmpty)
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 4),
                  child: Text('Spread across ${boxes.length} ${boxes.length == 1 ? 'box' : 'boxes'}', style: t.textTheme.titleSmall),
                ),
              for (final l in links) ...[
                Builder(builder: (context) {
                  final where = data.whereIs(l.part);
                  final have = where.values.fold(0, (a, b) => a + b);
                  final short = where.isEmpty ? 'Not in any box' : have < l.qty ? 'Only $have of ${l.qty} in boxes' : null;
                  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(12, 6, 12, 2),
                      child: Row(children: [
                        Expanded(child: Text(data.parts[l.part]!.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontWeight: FontWeight.w700))),
                        Text(short ?? 'Need ${l.qty}', style: t.textTheme.bodySmall?.copyWith(color: short == null ? null : t.colorScheme.error)),
                      ]),
                    ),
                    for (final e in where.entries)
                      ListTile(
                        contentPadding: const EdgeInsets.only(left: 24, right: 12),
                        leading: BoxBadge(e.key, size: 22),
                        title: Text('${e.value} in ${e.key.title}', maxLines: 1, overflow: TextOverflow.ellipsis),
                        subtitle: Text(seenLine(data.lastSeen(e.key.id)), maxLines: 1, overflow: TextOverflow.ellipsis),
                        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => BoxScreen(store, e.key.id))),
                      ),
                    const Divider(height: 1),
                  ]);
                }),
              ],
            ]),
          );
        },
      );
}
