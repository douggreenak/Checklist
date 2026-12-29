import 'package:flutter/material.dart';

import '../location.dart';
import '../models.dart';
import '../store.dart';
import '../ui.dart';
import 'labels.dart';
import 'map.dart';
import 'scan.dart';

/// Everything about one box: where it was last seen, what is in it, and its history.
class BoxScreen extends StatefulWidget {
  const BoxScreen(this.store, this.boxId, {super.key});
  final Store store;
  final String boxId;
  @override
  State<BoxScreen> createState() => _BoxScreenState();
}

class _BoxScreenState extends State<BoxScreen> {
  final _locator = Locator();
  bool _logging = false;

  /// Parts ticked off while checking the box; null when not checking.
  Set<String>? _checked;

  Store get store => widget.store;

  Future<void> _logHere() async {
    setState(() => _logging = true);
    final id = await logHere(store, _locator, widget.boxId);
    if (!mounted) return;
    setState(() => _logging = false);
    snack(context, _locator.problem ?? 'Logged here', action: 'Undo', onAction: () => store.deleteScan(id));
  }

  Future<void> _rename(Box b) async {
    final name = await askText(context, 'Rename box', initial: b.name);
    if (name != null && name.isNotEmpty) store.setBox(b.id, {'name': name});
  }

  Future<void> _notes(Box b) async {
    final notes = await askText(context, 'Notes', initial: b.notes, maxLength: 4000, lines: 4);
    if (notes != null) store.setBox(b.id, {'notes': notes});
  }

  Future<void> _color(Box b) => showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        builder: (context) => SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(20),
            child: Wrap(spacing: 16, runSpacing: 16, alignment: WrapAlignment.center, children: [
              for (var i = 0; i < palette.length; i++)
                Semantics(
                  label: 'Color ${i + 1}',
                  button: true,
                  child: InkWell(
                    customBorder: const CircleBorder(),
                    onTap: () {
                      store.setBox(b.id, {'color': palette[i]});
                      Navigator.pop(context);
                    },
                    child: CircleAvatar(
                      radius: 28,
                      backgroundColor: colorOf(palette[i]),
                      child: (b.color & 0xFFFFFF) == (palette[i] & 0xFFFFFF) ? Icon(Icons.check_rounded, color: onColor(palette[i])) : null,
                    ),
                  ),
                ),
            ]),
          ),
        ),
      );

  Future<void> _addParts(Box b) => showModalBottomSheet<void>(
        context: context,
        showDragHandle: true,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => PartPicker(store, b.id),
      );

  @override
  Widget build(BuildContext context) => ListenableBuilder(listenable: store, builder: (context, _) => _build(context));

  Widget _build(BuildContext context) {
    final data = store.data;
    final box = data.boxes[widget.boxId];
    if (box == null) {
      return Scaffold(appBar: AppBar(), body: const Empty(Icons.inventory_2_rounded, 'Box not found', 'It may have been removed on another phone.'));
    }
    final t = Theme.of(context);
    final history = data.history(box.id);
    final stops = trailStops(data, box.id);
    final contents = (data.items[box.id] ?? {}).entries.where((e) => data.parts[e.key] != null).toList()
      ..sort((a, b) => data.parts[a.key]!.name.toLowerCase().compareTo(data.parts[b.key]!.name.toLowerCase()));
    final checked = _checked;

    Widget section(String title, [Widget? action]) => Padding(
          padding: const EdgeInsets.fromLTRB(12, 6, 4, 0),
          child: SizedBox(height: 36, child: Row(children: [Expanded(child: Text(title, style: t.textTheme.titleSmall?.copyWith(fontWeight: FontWeight.w800))), ?action])),
        );

    return Scaffold(
      appBar: AppBar(
        title: Text(box.title, style: const TextStyle(fontSize: 18)),
        actions: [
          IconButton(tooltip: 'Label', icon: const Icon(Icons.qr_code_2_rounded), onPressed: () => showLabel(context, store, box)),
          PopupMenuButton<String>(
            onSelected: (v) async {
              switch (v) {
                case 'rename':
                  await _rename(box);
                case 'color':
                  await _color(box);
                case 'notes':
                  await _notes(box);
                case 'link':
                  final ok = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => ScanScreen(store, attachTo: box.id)));
                  if (ok == true && context.mounted) snack(context, 'Label linked to ${box.title}');
                case 'archive':
                  store.setBox(box.id, {'archived': !box.archived});
                  snack(context, box.archived ? 'Box archived' : 'Box restored', action: 'Undo', onAction: () => store.setBox(box.id, {'archived': !box.archived}));
              }
            },
            itemBuilder: (_) => [
              const PopupMenuItem(value: 'rename', child: Text('Rename')),
              const PopupMenuItem(value: 'color', child: Text('Color')),
              const PopupMenuItem(value: 'notes', child: Text('Notes')),
              const PopupMenuItem(value: 'link', child: Text('Link another label')),
              PopupMenuItem(value: 'archive', child: Text(box.archived ? 'Restore box' : 'Archive box')),
            ],
          ),
        ],
      ),
      body: ListView(padding: const EdgeInsets.only(bottom: 16), children: [
        SyncBar(store),
        ListTile(
          leading: BoxBadge(box),
          title: Text(history.isEmpty ? 'Never scanned' : placeOf(history.first), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14)),
          subtitle: history.isEmpty ? null : Text('${ago(history.first.at)} by ${data.personName(history.first.person)}'),
        ),
        if (box.notes.isNotEmpty) Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(box.notes, style: t.textTheme.bodySmall)),
        if (stops.isNotEmpty)
          Padding(
            padding: const EdgeInsets.fromLTRB(8, 2, 8, 0),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(10),
              child: SizedBox(
                height: 130,
                child: Stack(children: [
                  trailMap(context, box, stops, interactive: false),
                  Positioned.fill(
                    child: Material(
                      color: Colors.transparent,
                      child: InkWell(
                        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => TrailScreen(store, box.id))),
                        child: const Align(alignment: Alignment.topRight, child: Padding(padding: EdgeInsets.all(4), child: Chip(avatar: Icon(Icons.open_in_full_rounded, size: 14), label: Text('Trail'), visualDensity: VisualDensity.compact, materialTapTargetSize: MaterialTapTargetSize.shrinkWrap))),
                      ),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        Padding(
          padding: const EdgeInsets.fromLTRB(8, 6, 8, 0),
          child: FilledButton.icon(
            onPressed: _logging ? null : _logHere,
            icon: const Icon(Icons.add_location_alt_rounded, size: 18),
            label: Text(_logging ? 'Finding location…' : "It's here now"),
          ),
        ),
        section(
          contents.isEmpty ? 'Contents' : 'Contents (${contents.fold(0, (n, e) => n + e.value)})',
          Row(mainAxisSize: MainAxisSize.min, children: [
            if (contents.isNotEmpty)
              TextButton(
                onPressed: () => setState(() => _checked = checked == null ? <String>{} : null),
                child: Text(checked == null ? 'Check' : 'Done'),
              ),
            TextButton.icon(onPressed: () => _addParts(box), icon: const Icon(Icons.add_rounded), label: const Text('Add')),
          ]),
        ),
        if (contents.isEmpty) const Padding(padding: EdgeInsets.symmetric(horizontal: 12), child: Text('Nothing listed yet. Add the parts you keep in this box.')),
        if (checked != null)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 12),
            child: Text(contents.every((e) => checked.contains(e.key)) ? 'Everything is here ✓' : '${contents.where((e) => !checked.contains(e.key)).length} still to find',
                style: t.textTheme.titleSmall?.copyWith(color: t.colorScheme.tertiary)),
          ),
        for (final e in contents)
          if (checked != null)
            CheckboxListTile(
              value: checked.contains(e.key),
              controlAffinity: ListTileControlAffinity.leading,
              title: Text(data.parts[e.key]!.name),
              secondary: Text('×${e.value}', style: t.textTheme.titleSmall),
              onChanged: (v) => setState(() => v! ? checked.add(e.key) : checked.remove(e.key)),
            )
          else
            Padding(
              padding: const EdgeInsets.only(left: 12, right: 4),
              child: Row(children: [
                Expanded(child: Text(data.parts[e.key]!.name, maxLines: 1, overflow: TextOverflow.ellipsis)),
                _Step(
                  e.value == 1 ? 'Take out of box' : 'One fewer',
                  e.value == 1 ? Icons.delete_outline_rounded : Icons.remove_rounded,
                  () {
                    store.setItem(box.id, e.key, e.value - 1);
                    if (e.value == 1) {
                      snack(context, 'Took ${data.parts[e.key]!.name} out', action: 'Undo', onAction: () => store.setItem(box.id, e.key, 1));
                    }
                  },
                ),
                SizedBox(width: 24, child: Text('${e.value}', textAlign: TextAlign.center, style: t.textTheme.titleSmall)),
                _Step('One more', Icons.add_rounded, () => store.setItem(box.id, e.key, e.value + 1)),
              ]),
            ),
        section('History'),
        if (history.isEmpty) const Padding(padding: EdgeInsets.symmetric(horizontal: 12), child: Text('Scan its label, or press “It\'s here now”.')),
        for (var i = 0; i < history.length; i++) ...[
          if (i == 0 || dayLabel(history[i].at) != dayLabel(history[i - 1].at))
            Padding(padding: const EdgeInsets.fromLTRB(12, 4, 12, 0), child: Text(dayLabel(history[i].at), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant))),
          _TimelineRow(store, history[i], latest: i == 0, last: i == history.length - 1),
        ],
      ]),
    );
  }
}

class _Step extends StatelessWidget {
  const _Step(this.label, this.icon, this.onPressed);
  final String label;
  final IconData icon;
  final VoidCallback onPressed;
  @override
  Widget build(BuildContext context) => IconButton(
        tooltip: label,
        icon: Icon(icon, size: 18),
        onPressed: onPressed,
        padding: EdgeInsets.zero,
        constraints: const BoxConstraints.tightFor(width: 40, height: 36),
        style: IconButton.styleFrom(tapTargetSize: MaterialTapTargetSize.shrinkWrap),
      );
}

/// One entry of the shipping-style log: a dot on a line, then where, when and who.
class _TimelineRow extends StatelessWidget {
  const _TimelineRow(this.store, this.scan, {required this.latest, required this.last});
  final Store store;
  final Scan scan;
  final bool latest, last;

  Future<void> _menu(BuildContext context) async {
    final canDelete = store.data.isOwner || scan.person == store.data.myId;
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(leading: const Icon(Icons.edit_note_rounded), title: Text(scan.note.isEmpty ? 'Add a note' : 'Edit note'), onTap: () => Navigator.pop(context, 'note')),
          if (canDelete) ListTile(leading: const Icon(Icons.delete_outline_rounded), title: const Text('Delete this entry'), onTap: () => Navigator.pop(context, 'delete')),
        ]),
      ),
    );
    if (!context.mounted) return;
    if (choice == 'note') {
      final note = await askText(context, 'Note', initial: scan.note, maxLength: 500);
      if (note != null) store.setScan(scan.id, note: note);
    } else if (choice == 'delete') {
      final ok = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Delete this entry?'),
          content: Text('${placeOf(scan)}, ${dayLabel(scan.at)} ${clock(scan.at)}'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Delete')),
          ],
        ),
      );
      if (ok == true) store.deleteScan(scan.id);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final line = t.colorScheme.outlineVariant;
    return InkWell(
      onTap: () => _menu(context),
      child: IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SizedBox(
            width: 34,
            child: Column(children: [
              Container(width: 2, height: 5, color: latest ? Colors.transparent : line),
              Container(
                width: 11,
                height: 11,
                decoration: BoxDecoration(shape: BoxShape.circle, color: latest ? t.colorScheme.primary : t.colorScheme.surface, border: Border.all(color: latest ? t.colorScheme.primary : t.colorScheme.outline, width: 2)),
              ),
              Expanded(child: Container(width: 2, color: last ? Colors.transparent : line)),
            ]),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(0, 2, 12, 6),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(placeOf(scan), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodyMedium?.copyWith(fontWeight: latest ? FontWeight.w700 : FontWeight.w500)),
                Text(
                  ['${clock(scan.at)} · ${store.data.personName(scan.person)}', if (scan.note.isNotEmpty) '“${scan.note}”'].join(' · '),
                  style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant),
                ),
              ]),
            ),
          ),
        ]),
      ),
    );
  }
}

/// Search the Gear list and tap to put parts in a box; type a new name to create one.
class PartPicker extends StatefulWidget {
  const PartPicker(this.store, this.boxId, {super.key});
  final Store store;
  final String boxId;
  @override
  State<PartPicker> createState() => _PartPickerState();
}

class _PartPickerState extends State<PartPicker> {
  final _search = TextEditingController();

  Store get store => widget.store;

  void _add(String partId) {
    store.setItem(widget.boxId, partId, (store.data.items[widget.boxId]?[partId] ?? 0) + 1);
    setState(() {});
  }

  void _create(String name) {
    final id = newId();
    store.commit([
      {'op': 'part.add', 'id': id, 'v': {'name': name, 'category': '', 'qty': 1, 'created': DateTime.now().millisecondsSinceEpoch}},
      {'op': 'item.set', 'box': widget.boxId, 'part': id, 'v': {'qty': 1}},
    ]);
    setState(_search.clear);
  }

  @override
  Widget build(BuildContext context) {
    final data = store.data;
    final words = _search.text.toLowerCase().split(RegExp(r'\s+'));
    final parts = data.parts.values.where((p) => words.every((w) => '${p.name} ${p.category}'.toLowerCase().contains(w))).toList()
      ..sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
    final typed = _search.text.trim();
    final exact = data.parts.values.any((p) => p.name.toLowerCase() == typed.toLowerCase());
    return Padding(
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * .75,
        child: Column(children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: TextField(
              controller: _search,
              autofocus: data.parts.isEmpty,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(prefixIcon: Icon(Icons.search_rounded), hintText: 'Search or type a new part'),
              onChanged: (_) => setState(() {}),
              onSubmitted: (v) {
                if (typed.isNotEmpty && !exact && parts.isEmpty) _create(typed);
              },
            ),
          ),
          Expanded(
            child: ListView(children: [
              if (typed.isNotEmpty && !exact) ListTile(leading: const Icon(Icons.add_circle_rounded), title: Text('New part “$typed”'), onTap: () => _create(typed)),
              for (final p in parts)
                ListTile(
                  title: Text(p.name),
                  subtitle: Text([
                    for (final e in data.whereIs(p.id).entries) '${e.value} in ${e.key.title}',
                    if (data.whereIs(p.id).isEmpty) 'Not in a box',
                    'own ${p.qty}',
                  ].join(' · ')),
                  trailing: data.items[widget.boxId]?[p.id] != null ? Badge(label: Text('${data.items[widget.boxId]![p.id]}'), child: const Icon(Icons.add_rounded)) : const Icon(Icons.add_rounded),
                  onTap: () => _add(p.id),
                ),
            ]),
          ),
          Padding(padding: const EdgeInsets.all(16), child: SizedBox(width: double.infinity, child: FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Done')))),
        ]),
      ),
    );
  }
}
