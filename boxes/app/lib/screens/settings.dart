import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../models.dart';
import '../store.dart';
import '../ui.dart';
import 'box.dart';
import 'labels.dart';

class SettingsScreen extends StatelessWidget {
  const SettingsScreen(this.store, {super.key});
  final Store store;

  Future<void> _invite(BuildContext context) async {
    final name = await askText(context, 'Who is this for?', hint: 'Alex', ok: 'Create invite', maxLength: 60);
    if (name == null || name.isEmpty || !context.mounted) return;
    try {
      final code = await store.invite(name);
      if (!context.mounted) return;
      await showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (context) => AlertDialog(
          title: Text('Invite for $name'),
          content: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, children: [
              const Text('On their phone, open BoxTrack and press “Scan my invite”. This is shown only once.'),
              const SizedBox(height: 16),
              Container(color: Colors.white, padding: const EdgeInsets.all(8), child: SizedBox(width: 220, height: 220, child: QrImageView(data: inviteQr(store.server, code), padding: EdgeInsets.zero))),
              const SizedBox(height: 12),
              SelectableText(code, style: Theme.of(context).textTheme.titleLarge),
              Text(store.server, textAlign: TextAlign.center),
            ]),
          ),
          actions: [
            TextButton(onPressed: () => Clipboard.setData(ClipboardData(text: 'BoxTrack\nServer: ${store.server}\nAccess code: $code')), child: const Text('Copy')),
            FilledButton(onPressed: () => Navigator.pop(context), child: const Text('Done')),
          ],
        ),
      );
    } on ApiException catch (e) {
      if (context.mounted) snack(context, e.message);
    }
  }

  Future<bool> _confirm(BuildContext context, String title, String text, String ok) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(text),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(context, true), child: Text(ok)),
          ],
        ),
      ) ==
      true;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
        listenable: store,
        builder: (context, _) {
          final data = store.data;
          final t = Theme.of(context);
          final members = data.people.values.where((p) => p.role == 'member' && !p.revoked).toList();
          final archived = data.boxes.values.where((b) => b.archived).toList();
          Widget head(String s) => Padding(padding: const EdgeInsets.fromLTRB(16, 20, 16, 4), child: Text(s, style: t.textTheme.titleSmall?.copyWith(color: t.colorScheme.primary)));
          return Scaffold(
            appBar: AppBar(title: const Text('Settings')),
            body: ListView(children: [
              SyncBar(store),
              head('Signed in'),
              ListTile(leading: const Icon(Icons.person_rounded), title: Text(data.myName), subtitle: Text(store.server)),
              if (store.unsent > 0) ListTile(leading: const Icon(Icons.cloud_upload_outlined), title: Text('${store.unsent} changes waiting to send'), onTap: store.sync),
              head('Labels'),
              ListTile(
                leading: const Icon(Icons.print_rounded),
                title: const Text('Print labels for all boxes'),
                enabled: data.activeBoxes.isNotEmpty,
                onTap: () => printLabels(store, data.activeBoxes),
              ),
              if (data.isOwner) ...[
                head('People'),
                for (final p in members)
                  ListTile(
                    leading: const Icon(Icons.person_outline_rounded),
                    title: Text(p.name),
                    trailing: TextButton(
                      onPressed: () async {
                        if (!await _confirm(context, 'Remove ${p.name}?', 'Their phone is signed out. Their past scans stay in the log.', 'Remove')) return;
                        try {
                          await store.revoke(p.id);
                        } on ApiException catch (e) {
                          if (context.mounted) snack(context, e.message);
                        }
                      },
                      child: const Text('Remove'),
                    ),
                  ),
                ListTile(leading: const Icon(Icons.person_add_alt_1_rounded), title: const Text('Add a person'), onTap: () => _invite(context)),
              ],
              if (archived.isNotEmpty) ...[
                head('Archived boxes'),
                for (final b in archived)
                  ListTile(leading: BoxBadge(b, size: 32), title: Text(b.title), onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => BoxScreen(store, b.id)))),
              ],
              const Divider(height: 32),
              ListTile(
                leading: const Icon(Icons.logout_rounded),
                title: const Text('Sign out'),
                onTap: () async {
                  final waiting = store.unsent;
                  if (waiting > 0 && !await _confirm(context, 'Sign out?', '$waiting changes have not been sent yet and will be lost.', 'Sign out')) return;
                  await store.signOut();
                },
              ),
              const Padding(padding: EdgeInsets.all(16), child: Text('Map data © OpenStreetMap contributors. Addresses come from your phone’s own map service.')),
            ]),
          );
        },
      );
}
