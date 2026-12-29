import 'package:flutter/material.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../models.dart';
import '../store.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen(this.store, {super.key});
  final Store store;
  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  late final _server = TextEditingController(text: widget.store.server);
  final _code = TextEditingController();
  final _name = TextEditingController();
  final _password = TextEditingController();
  bool _owner = false;
  bool _busy = false;
  String _error = '';

  Future<void> _signIn({String? server, String? code}) async {
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      final access = code ?? (_owner ? null : _code.text);
      if (access != null && access.trim().isEmpty) throw ApiException(0, 'Enter your access code');
      if (access == null && _name.text.trim().isEmpty) throw ApiException(0, 'Enter your name');
      await widget.store.signIn(server ?? _server.text, code: access, name: _name.text.trim(), password: _password.text);
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _scanInvite() async {
    final invite = await Navigator.push<({String server, String code})>(context, MaterialPageRoute(builder: (_) => const _InviteScanner()));
    if (invite == null || !mounted) return;
    _server.text = invite.server;
    // Show where this will sign in, so a stray QR code can't silently point the app somewhere else.
    final ok = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Join this BoxTrack?'),
        content: Text(invite.server),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(context, true), child: const Text('Join')),
        ],
      ),
    );
    if (ok == true) await _signIn(server: invite.server, code: invite.code);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    Widget field(TextEditingController c, String label, {bool secret = false, String? hint, TextInputType? keyboard, TextCapitalization caps = TextCapitalization.none}) =>
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: TextField(
            controller: c,
            obscureText: secret,
            autocorrect: false,
            keyboardType: keyboard,
            textCapitalization: caps,
            textInputAction: TextInputAction.next,
            decoration: InputDecoration(labelText: label, hintText: hint),
          ),
        );
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Icon(Icons.qr_code_scanner_rounded, size: 64, color: t.colorScheme.primary),
                const SizedBox(height: 12),
                Text('BoxTrack', style: t.textTheme.headlineLarge?.copyWith(fontWeight: FontWeight.w800), textAlign: TextAlign.center),
                const SizedBox(height: 4),
                Text('Scan boxes. See where they have been.', style: t.textTheme.bodyLarge, textAlign: TextAlign.center),
                const SizedBox(height: 28),
                if (!_owner) ...[
                  FilledButton.icon(onPressed: _busy ? null : _scanInvite, icon: const Icon(Icons.qr_code_2_rounded), label: const Text('Scan my invite')),
                  Padding(padding: const EdgeInsets.symmetric(vertical: 16), child: Text('or type it in', textAlign: TextAlign.center, style: t.textTheme.bodyMedium)),
                ],
                field(_server, 'Server address', hint: 'yourdomain.com/boxes', keyboard: TextInputType.url),
                if (_owner) ...[
                  field(_name, 'Your name', caps: TextCapitalization.words),
                  field(_password, 'Checklist password', secret: true),
                ] else
                  field(_code, 'Access code', hint: 'XXXX-XXXX-XXXX', caps: TextCapitalization.characters),
                if (_error.isNotEmpty) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(_error, style: TextStyle(color: t.colorScheme.error))),
                FilledButton.tonal(onPressed: _busy ? null : _signIn, child: Text(_busy ? 'Signing in…' : 'Sign in')),
                const SizedBox(height: 8),
                TextButton(
                  onPressed: () => setState(() {
                    _owner = !_owner;
                    _error = '';
                  }),
                  child: Text(_owner ? 'I have an access code' : "I'm the owner"),
                ),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

class _InviteScanner extends StatefulWidget {
  const _InviteScanner();
  @override
  State<_InviteScanner> createState() => _InviteScannerState();
}

class _InviteScannerState extends State<_InviteScanner> {
  bool _done = false;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Scan your invite')),
        body: MobileScanner(
          onDetect: (capture) {
            for (final b in capture.barcodes) {
              final invite = parseInvite(b.rawValue ?? '');
              if (invite != null && !_done) {
                _done = true;
                Navigator.pop(context, invite);
                return;
              }
            }
          },
        ),
      );
}
