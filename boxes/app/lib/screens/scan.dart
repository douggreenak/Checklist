import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../location.dart';
import '../models.dart';
import '../store.dart';
import '../ui.dart';
import 'box.dart';

/// The camera stays open so several boxes can be scanned in a row; each one is logged as it is seen.
class ScanScreen extends StatefulWidget {
  const ScanScreen(this.store, {super.key, this.attachTo});
  final Store store;

  /// When set, the next code scanned is linked to this box.
  final String? attachTo;

  @override
  State<ScanScreen> createState() => _ScanScreenState();
}

class _Logged {
  _Logged(this.box, this.scan);
  final String box, scan;
}

class _ScanScreenState extends State<ScanScreen> {
  final _camera = MobileScannerController(detectionSpeed: DetectionSpeed.normal);
  final _locator = Locator();
  final _logged = <_Logged>[];
  final _recent = <String, DateTime>{};
  bool _asking = false;

  Store get store => widget.store;

  @override
  void initState() {
    super.initState();
    if (widget.attachTo == null) {
      _locator.start().then((_) {
        if (mounted) setState(() {});
      });
    }
  }

  @override
  void dispose() {
    _locator.stop();
    _camera.dispose();
    super.dispose();
  }

  void _detected(BarcodeCapture capture) {
    final code = capture.barcodes.map((b) => b.rawValue?.trim() ?? '').where((v) => v.isNotEmpty).firstOrNull;
    if (code == null || _asking || code.length > 190 || parseInvite(code) != null) return;
    handleCode(code);
  }

  Future<void> handleCode(String code) async {
    final box = store.data.boxForCode(code);
    if (widget.attachTo != null) return _attach(code, box);
    if (box == null) return _unknown(code);
    // The camera sees a label many times a second. Log it once; it counts again only after a minute out of view.
    final last = _recent[box.id];
    if (last != null && DateTime.now().difference(last).inSeconds < 60) {
      _recent[box.id] = DateTime.now();
      return;
    }
    await _log(box.id);
  }

  Future<void> _log(String boxId) async {
    _recent[boxId] = DateTime.now();
    unawaited(HapticFeedback.mediumImpact());
    final scan = await logHere(store, _locator, boxId);
    if (mounted) setState(() => _logged.insert(0, _Logged(boxId, scan)));
  }

  Future<void> _attach(String code, Box? current) async {
    _asking = true;
    if (current != null && current.id != widget.attachTo) {
      final move = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('This label is on “${current.title}”'),
          content: const Text('Move it to this box instead?'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Move')),
          ],
        ),
      );
      if (move != true) {
        _asking = false;
        return;
      }
    }
    store.commit([
      {'op': 'code.add', 'box': widget.attachTo, 'code': code}
    ]);
    if (mounted) Navigator.pop(context, true);
  }

  Future<void> _unknown(String code) async {
    _asking = true;
    unawaited(HapticFeedback.heavyImpact());
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (context) => SafeArea(
        child: ConstrainedBox(
          constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .7),
          child: ListView(shrinkWrap: true, children: [
            ListTile(title: Text('New label', style: Theme.of(context).textTheme.titleLarge), subtitle: Text(code, maxLines: 2, overflow: TextOverflow.ellipsis)),
            ListTile(leading: const Icon(Icons.add_box_rounded), title: const Text('Make a new box'), onTap: () => Navigator.pop(context, 'new')),
            if (store.data.activeBoxes.isNotEmpty) const Padding(padding: EdgeInsets.fromLTRB(16, 8, 16, 0), child: Text('Or stick it on a box you already have')),
            for (final b in store.data.activeBoxes)
              ListTile(leading: BoxBadge(b, size: 36), title: Text(b.title), onTap: () => Navigator.pop(context, b.id)),
          ]),
        ),
      ),
    );
    var boxId = choice;
    if (choice == 'new' && mounted) {
      final name = await askText(context, 'Name this box', hint: 'Red Pelican case', ok: 'Create');
      boxId = name == null || name.isEmpty ? null : store.addBox(name, code: code, color: palette[store.data.boxes.length % palette.length]);
    } else if (choice != null) {
      store.commit([
        {'op': 'code.add', 'box': choice, 'code': code}
      ]);
    }
    if (boxId != null) await _log(boxId);
    // Give the user a moment to move the camera away before asking about the same label again.
    await Future<void>.delayed(const Duration(milliseconds: 800));
    _asking = false;
  }

  Future<void> _pickBox() async {
    _asking = true;
    final id = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (context) => SafeArea(
        child: ListView(shrinkWrap: true, children: [
          for (final b in store.data.activeBoxes) ListTile(leading: BoxBadge(b, size: 36), title: Text(b.title), onTap: () => Navigator.pop(context, b.id)),
        ]),
      ),
    );
    if (id != null) await _log(id);
    _asking = false;
  }

  @override
  Widget build(BuildContext context) {
    final attaching = widget.attachTo != null;
    return Scaffold(
      appBar: AppBar(
        title: Text(attaching ? 'Scan a label to link' : 'Scan boxes'),
        actions: [
          IconButton(tooltip: 'Flashlight', icon: const Icon(Icons.flashlight_on_rounded), onPressed: () => _camera.toggleTorch()),
          if (!attaching) IconButton(tooltip: 'No label? Pick the box', icon: const Icon(Icons.list_alt_rounded), onPressed: _pickBox),
        ],
      ),
      body: ListenableBuilder(
        listenable: store,
        builder: (context, _) => Column(children: [
          SyncBar(store),
          if (_locator.problem != null)
            MaterialBanner(content: Text(_locator.problem!), leading: const Icon(Icons.location_off_rounded), actions: const [SizedBox.shrink()]),
          Expanded(
            child: Stack(fit: StackFit.expand, children: [
              MobileScanner(
                controller: _camera,
                onDetect: _detected,
                errorBuilder: (context, error) => Empty(Icons.no_photography_rounded, "Can't use the camera",
                    'Allow camera access for BoxTrack in the phone settings, or pick the box from the list.',
                    action: attaching ? null : FilledButton(onPressed: _pickBox, child: const Text('Pick a box'))),
              ),
              IgnorePointer(
                child: Center(
                  child: Container(
                    width: 220,
                    height: 220,
                    decoration: BoxDecoration(border: Border.all(color: Colors.white70, width: 3), borderRadius: BorderRadius.circular(24)),
                  ),
                ),
              ),
            ]),
          ),
          if (!attaching) _tray(context),
        ]),
      ),
    );
  }

  Widget _tray(BuildContext context) {
    final rows = _logged.where((l) => store.data.scans.containsKey(l.scan) && store.data.boxes.containsKey(l.box)).toList();
    return SafeArea(
      top: false,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: 176),
        child: rows.isEmpty
            ? const Padding(padding: EdgeInsets.all(12), child: Text('Point the camera at a box label. Each one is logged here.', textAlign: TextAlign.center))
            : ListView(shrinkWrap: true, children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(12, 4, 12, 0),
                  child: Text('${rows.length} logged', style: Theme.of(context).textTheme.titleSmall),
                ),
                for (final l in rows)
                  ListTile(
                    leading: BoxBadge(store.data.boxes[l.box]!, size: 28),
                    title: Text(store.data.boxes[l.box]!.title),
                    subtitle: Text(
                      [placeOf(store.data.scans[l.scan]), if (store.data.scans[l.scan]!.note.isNotEmpty) store.data.scans[l.scan]!.note].join('\n'),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                    ),
                    contentPadding: const EdgeInsets.only(left: 12),
                    onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => BoxScreen(store, l.box))),
                    trailing: Row(mainAxisSize: MainAxisSize.min, children: [
                      IconButton(
                        tooltip: 'Add a note',
                        icon: const Icon(Icons.edit_note_rounded),
                        onPressed: () async {
                          _asking = true;
                          final note = await askText(context, 'Note', initial: store.data.scans[l.scan]?.note ?? '', hint: 'Loaded in the truck', maxLength: 500);
                          if (note != null) store.setScan(l.scan, note: note);
                          _asking = false;
                        },
                      ),
                      IconButton(
                        tooltip: 'Undo this scan',
                        icon: const Icon(Icons.undo_rounded),
                        onPressed: () {
                          store.deleteScan(l.scan);
                          setState(() => _logged.remove(l));
                        },
                      ),
                    ]),
                  ),
              ]),
      ),
    );
  }
}
