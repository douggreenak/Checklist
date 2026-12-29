import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../models.dart';
import '../store.dart';

/// The code to put on a box's printed label, making one if the box only has outside barcodes.
String labelFor(Store store, Box box) {
  final code = store.data.codes.entries.where((e) => e.value == box.id && labelCode(e.key) != null).map((e) => e.key).firstOrNull;
  if (code != null) return code;
  final made = '${store.server}/?b=${newLabelCode()}';
  store.commit([
    {'op': 'code.add', 'box': box.id, 'code': made}
  ]);
  return made;
}

/// A page of labels (two across), for printing on sticker paper or cutting out.
Future<List<int>> labelSheet(List<({String name, String code})> labels, PdfPageFormat format) {
  final doc = pw.Document();
  doc.addPage(pw.MultiPage(
    pageFormat: format,
    margin: const pw.EdgeInsets.all(28),
    build: (context) => [
      pw.Wrap(spacing: 12, runSpacing: 12, children: [
        for (final l in labels)
          pw.Container(
            width: format.width / 2 - 36,
            height: 120,
            padding: const pw.EdgeInsets.all(8),
            decoration: pw.BoxDecoration(border: pw.Border.all(width: .5, color: PdfColors.grey), borderRadius: const pw.BorderRadius.all(pw.Radius.circular(8))),
            child: pw.Row(children: [
              pw.BarcodeWidget(barcode: pw.Barcode.qrCode(), data: l.code, width: 100, height: 100),
              pw.SizedBox(width: 10),
              pw.Expanded(
                child: pw.Column(mainAxisAlignment: pw.MainAxisAlignment.center, crossAxisAlignment: pw.CrossAxisAlignment.start, children: [
                  pw.Text(l.name, style: pw.TextStyle(fontSize: 16, fontWeight: pw.FontWeight.bold), maxLines: 3),
                  pw.SizedBox(height: 6),
                  pw.Text(labelCode(l.code) ?? '', style: const pw.TextStyle(fontSize: 10, color: PdfColors.grey700)),
                ]),
              ),
            ]),
          ),
      ]),
    ],
  ));
  return doc.save();
}

/// The built-in PDF fonts cover Latin letters only; anything else prints as "?".
String printable(String s) => String.fromCharCodes(s.runes.map((r) => r < 256 ? r : 63));

Future<void> printLabels(Store store, List<Box> boxes) {
  final labels = [for (final b in boxes) (name: printable(b.title), code: labelFor(store, b))];
  return Printing.layoutPdf(name: 'BoxTrack labels', onLayout: (format) async => Uint8List.fromList(await labelSheet(labels, format)));
}

Future<void> showLabel(BuildContext context, Store store, Box box) {
  final code = labelFor(store, box);
  return showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(box.title, textAlign: TextAlign.center),
      content: Column(mainAxisSize: MainAxisSize.min, children: [
        Container(
          color: Colors.white,
          padding: const EdgeInsets.all(8),
          child: SizedBox(width: 220, height: 220, child: QrImageView(data: code, padding: EdgeInsets.zero)),
        ),
        const SizedBox(height: 8),
        Text(labelCode(code) ?? ''),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Close')),
        FilledButton.icon(onPressed: () => printLabels(store, [box]), icon: const Icon(Icons.print_rounded), label: const Text('Print')),
      ],
    ),
  );
}
