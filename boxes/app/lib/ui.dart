/// Shared look and small widgets.
library;

import 'package:flutter/material.dart';

import 'models.dart';
import 'store.dart';

/// No purples, matching the other apps.
const palette = [
  0xFF1E7BE0, 0xFF00897B, 0xFF3FA34D, 0xFFE8710A, 0xFFD81B60, 0xFFE53935,
  0xFF00ACC1, 0xFF7CB342, 0xFFFDD835, 0xFF546E7A, 0xFF6D4C41, 0xFF827717,
];

Color colorOf(int argb) => Color(argb | 0xFF000000);
Color onColor(int argb) => ThemeData.estimateBrightnessForColor(colorOf(argb)) == Brightness.light ? Colors.black : Colors.white;

ThemeData appTheme(Brightness b) {
  final scheme = ColorScheme.fromSeed(seedColor: const Color(0xFF1E7BE0), brightness: b, dynamicSchemeVariant: DynamicSchemeVariant.fidelity);
  final dark = b == Brightness.dark;
  const corners = RoundedRectangleBorder(borderRadius: BorderRadius.all(Radius.circular(10)));
  const buttonText = TextStyle(fontSize: 14, fontWeight: FontWeight.w600);
  return ThemeData(
    colorScheme: scheme.copyWith(
      tertiary: dark ? const Color(0xFF6FD8C6) : const Color(0xFF00695C),
      tertiaryContainer: dark ? const Color(0xFF00504A) : const Color(0xFFB2F0E5),
      onTertiaryContainer: dark ? const Color(0xFFB2F0E5) : const Color(0xFF00201C),
    ),
    // Dense on purpose: as much as possible on one screen, with targets still around 40 points.
    visualDensity: VisualDensity.compact,
    appBarTheme: AppBarThemeData(toolbarHeight: 44, titleSpacing: 12, titleTextStyle: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: scheme.onSurface)),
    listTileTheme: const ListTileThemeData(
      dense: true,
      visualDensity: VisualDensity(horizontal: -2, vertical: -3),
      contentPadding: EdgeInsets.symmetric(horizontal: 12),
      horizontalTitleGap: 10,
      minVerticalPadding: 2,
      minLeadingWidth: 0,
    ),
    navigationBarTheme: const NavigationBarThemeData(height: 54, labelPadding: EdgeInsets.zero),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(extendedSizeConstraints: BoxConstraints.tightFor(height: 44), extendedPadding: EdgeInsets.symmetric(horizontal: 18)),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(minimumSize: const Size(64, 40), textStyle: buttonText, shape: corners, visualDensity: VisualDensity.standard)),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(minimumSize: const Size(64, 40), shape: corners)),
    inputDecorationTheme: const InputDecorationThemeData(
      isDense: true,
      contentPadding: EdgeInsets.symmetric(horizontal: 12, vertical: 12),
      border: OutlineInputBorder(borderRadius: BorderRadius.all(Radius.circular(10))),
    ),
    snackBarTheme: const SnackBarThemeData(behavior: SnackBarBehavior.floating),
  );
}

String ago(DateTime t, [DateTime? now]) {
  final d = (now ?? DateTime.now()).difference(t);
  if (d.inMinutes < 1) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  if (d.inDays == 1) return 'yesterday';
  if (d.inDays < 30) return '${d.inDays} days ago';
  return '${_months[t.month - 1]} ${t.day}, ${t.year}';
}

const _months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const _days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
String clock(DateTime t) => '${(t.hour + 11) % 12 + 1}:${t.minute.toString().padLeft(2, '0')} ${t.hour < 12 ? 'AM' : 'PM'}';
String dayLabel(DateTime t) {
  final now = DateTime.now();
  final days = DateTime(now.year, now.month, now.day).difference(DateTime(t.year, t.month, t.day)).inHours ~/ 23;
  if (days <= 0) return 'Today';
  if (days == 1) return 'Yesterday';
  return '${_days[t.weekday - 1]}, ${_months[t.month - 1]} ${t.day}${t.year == now.year ? '' : ', ${t.year}'}';
}

String placeOf(Scan? s) => s == null
    ? 'Never scanned'
    : s.place.isNotEmpty
        ? s.place
        : s.located
            ? '${s.lat!.toStringAsFixed(4)}, ${s.lng!.toStringAsFixed(4)}'
            : 'No location';

String seenLine(Scan? s) => s == null ? 'Never scanned' : '${placeOf(s)} · ${ago(s.at)}';

class BoxBadge extends StatelessWidget {
  const BoxBadge(this.box, {super.key, this.size = 30});
  final Box box;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: colorOf(box.color), borderRadius: BorderRadius.circular(size * .3)),
        child: Icon(Icons.inventory_2_rounded, color: onColor(box.color), size: size * .55),
      );
}

class Empty extends StatelessWidget {
  const Empty(this.icon, this.title, this.text, {super.key, this.action});
  final IconData icon;
  final String title, text;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(32),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Icon(icon, size: 56, color: t.colorScheme.primary),
          const SizedBox(height: 16),
          Text(title, style: t.textTheme.titleLarge, textAlign: TextAlign.center),
          const SizedBox(height: 8),
          Text(text, style: t.textTheme.bodyLarge?.copyWith(color: t.colorScheme.onSurfaceVariant), textAlign: TextAlign.center),
          if (action != null) Padding(padding: const EdgeInsets.only(top: 20), child: action),
        ]),
      ),
    );
  }
}

/// A thin bar saying changes are waiting for a connection.
class SyncBar extends StatelessWidget {
  const SyncBar(this.store, {super.key});
  final Store store;
  @override
  Widget build(BuildContext context) {
    final c = Theme.of(context).colorScheme;
    final text = !store.online
        ? (store.unsent > 0 ? 'Offline. Saved on this phone, will send later.' : 'Offline')
        : store.status;
    if (text.isEmpty) return const SizedBox.shrink();
    return Container(
      width: double.infinity,
      color: c.secondaryContainer,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      child: Row(children: [
        Icon(Icons.cloud_off_rounded, size: 18, color: c.onSecondaryContainer),
        const SizedBox(width: 8),
        Expanded(child: Text(text, style: TextStyle(color: c.onSecondaryContainer))),
      ]),
    );
  }
}

Future<String?> askText(BuildContext context, String title, {String initial = '', String hint = '', String ok = 'Save', int maxLength = 120, int lines = 1}) {
  final input = TextEditingController(text: initial)..selection = TextSelection(baseOffset: 0, extentOffset: initial.length);
  return showDialog<String>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: TextField(
        controller: input,
        autofocus: true,
        maxLength: maxLength,
        maxLines: lines,
        textCapitalization: TextCapitalization.sentences,
        decoration: InputDecoration(hintText: hint, counterText: ''),
        onSubmitted: (v) => Navigator.pop(context, v.trim()),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
        FilledButton(onPressed: () => Navigator.pop(context, input.text.trim()), child: Text(ok)),
      ],
    ),
  );
}

void snack(BuildContext context, String text, {String? action, VoidCallback? onAction}) {
  ScaffoldMessenger.of(context)
    ..clearSnackBars()
    ..showSnackBar(SnackBar(
      content: Text(text),
      persist: false,
      action: action == null ? null : SnackBarAction(label: action, onPressed: onAction!),
    ));
}
