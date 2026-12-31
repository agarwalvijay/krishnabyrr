/**
 * Credit note PDF: the document for a refund against an order's invoice.
 * One per order_refunds row, numbered CN-000001 onwards (migration 038).
 * The GST in it is the refund split over the order's lines at their rates
 * (services/gst.ts), as the accounting report counts it.
 */

import type { Response } from 'express';
import PDFDocument from 'pdfkit';
import pool from '../db/client';
import { drawLogo } from './pdf-logo';
import { refundTaxLines, splitTax, isIntraState, placeOfSupply } from './gst';

export async function streamCreditNotePdf(refundId: string, res: Response): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(refundId)) return false;
  const { rows: [r] } = await pool.query(
    `SELECT r.credit_note_number, r.amount, r.notes, r.created_at AS note_date,
            o.order_number, o.created_at AS invoice_date, o.line_items, o.discount_amount, o.shipping_amount,
            o.total, o.shipping_address, o.billing_gstin,
            COALESCE(o.shipping_address->>'name', c.name) AS customer_name
       FROM order_refunds r
       JOIN orders o ON o.id = r.order_id
       LEFT JOIN customers c ON c.id = o.customer_id
      WHERE r.id = $1`,
    [refundId],
  );
  if (!r) return false;

  const { rows: settingRows } = await pool.query<{ key: string; value: unknown }>(
    `SELECT key, value FROM settings WHERE key IN ('store_name','merchant_state','merchant_gstin','merchant_address')`);
  const s: Record<string, string> = {};
  for (const row of settingRows) s[row.key] = typeof row.value === 'string' ? row.value : String(row.value ?? '');
  const shopName = s.store_name || "Krishna's Bliss";
  const shopState = s.merchant_state ?? '';

  const addr = (r.shipping_address ?? {}) as Record<string, string>;
  const intra = isIntraState(shopState, addr.state);
  const lines = refundTaxLines(r, Number(r.amount));
  const byRate = new Map<number, { taxable: number; tax: number }>();
  for (const l of lines) {
    const x = byRate.get(l.rate) ?? { taxable: 0, tax: 0 };
    x.taxable += l.taxable; x.tax += l.tax; byRate.set(l.rate, x);
  }

  const fmt = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (d: Date) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

  const doc = new PDFDocument({ margin: 50, size: 'A4' });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="credit-note-${r.credit_note_number}.pdf"`);
  doc.pipe(res);

  const TEAL = '#1A6B6B', MUTED = '#888888', DARK = '#1C1C1C';
  const LEFT = 50, RIGHT = 545, WIDTH = RIGHT - LEFT, HALF = WIDTH / 2 - 10, COL2 = LEFT + WIDTH / 2 + 10;

  const logoW = drawLogo(doc, LEFT, 44, 46);
  doc.fontSize(22).font('Helvetica-Bold').fillColor(TEAL).text(shopName, LEFT + logoW, 50);
  doc.fontSize(20).font('Helvetica-Bold').fillColor(DARK).text('CREDIT NOTE', RIGHT - 220, 50, { width: 220, align: 'right' });
  doc.fontSize(10).font('Helvetica').fillColor(MUTED)
    .text(`# ${r.credit_note_number}`, RIGHT - 220, 76, { width: 220, align: 'right' })
    .text(day(r.note_date), RIGHT - 220, 90, { width: 220, align: 'right' });

  let y = 125;
  doc.fontSize(9).font('Helvetica-Bold').fillColor(MUTED).text('FROM', LEFT, y).text('TO', COL2, y);
  y += 14;
  doc.fontSize(10).font('Helvetica-Bold').fillColor(DARK).text(shopName, LEFT, y, { width: HALF })
    .text(r.customer_name || '—', COL2, y, { width: HALF });
  y += 14;
  doc.fontSize(9).font('Helvetica').fillColor(DARK);
  let ly = y, ry = y;
  if (s.merchant_address) { doc.text(s.merchant_address, LEFT, ly, { width: HALF }); ly = doc.y + 2; }
  if (s.merchant_gstin) { doc.text(`GSTIN: ${s.merchant_gstin}`, LEFT, ly, { width: HALF }); ly = doc.y + 2; }
  if (shopState) { doc.text(`State: ${shopState}`, LEFT, ly, { width: HALF }); ly = doc.y + 2; }
  const addrLine = [addr.line1, addr.line2].filter(Boolean).join(', ');
  if (addrLine) { doc.text(addrLine, COL2, ry, { width: HALF }); ry = doc.y + 2; }
  doc.text(`${addr.city ?? ''}, ${addr.state ?? ''} ${addr.pincode ?? ''}`.trim(), COL2, ry, { width: HALF }); ry = doc.y + 2;
  if (r.billing_gstin) { doc.text(`GSTIN: ${r.billing_gstin}`, COL2, ry, { width: HALF }); ry = doc.y + 2; }
  doc.text(`Place of supply: ${placeOfSupply(addr.state)}`, COL2, ry, { width: HALF }); ry = doc.y + 2;
  y = Math.max(ly, ry) + 16;

  doc.fontSize(10).font('Helvetica').fillColor(DARK)
    .text(`Against invoice ${r.order_number} dated ${day(r.invoice_date)}.`, LEFT, y, { width: WIDTH });
  y = doc.y + 4;
  doc.fillColor(MUTED).text(`Reason: ${r.notes?.trim() || 'Refund to the customer'}`, LEFT, y, { width: WIDTH });
  y = doc.y + 18;

  // Tax by rate
  const cols = intra ? ['RATE', 'TAXABLE VALUE', 'CGST', 'SGST', 'TOTAL'] : ['RATE', 'TAXABLE VALUE', 'IGST', 'TOTAL'];
  const cw = WIDTH / cols.length;
  doc.rect(LEFT, y - 4, WIDTH, 18).fill('#F5F0E8');
  doc.fontSize(8).font('Helvetica-Bold').fillColor(MUTED);
  cols.forEach((c, i) => doc.text(c, LEFT + i * cw, y, { width: cw - 6, align: i === 0 ? 'left' : 'right' }));
  y += 20;
  doc.fontSize(10).font('Helvetica').fillColor(DARK);
  for (const rate of [...byRate.keys()].sort((a, b) => a - b)) {
    const x = byRate.get(rate)!;
    const t = splitTax(x.tax, intra);
    const cells = intra
      ? [`${rate}%`, fmt(x.taxable), fmt(t.cgst), fmt(t.sgst), fmt(x.taxable + x.tax)]
      : [`${rate}%`, fmt(x.taxable), fmt(t.igst), fmt(x.taxable + x.tax)];
    cells.forEach((c, i) => doc.text(c, LEFT + i * cw, y, { width: cw - 6, align: i === 0 ? 'left' : 'right' }));
    y += 18;
  }
  doc.moveTo(LEFT, y).lineTo(RIGHT, y).strokeColor('#E5E5E5').lineWidth(0.5).stroke();
  y += 10;
  doc.fontSize(12).font('Helvetica-Bold').fillColor(DARK)
    .text(`Total credit: Rs. ${fmt(Number(r.amount))}`, LEFT, y, { width: WIDTH, align: 'right' });
  y += 30;
  doc.fontSize(8).font('Helvetica').fillColor(MUTED)
    .text('Prices include GST. This credit note reduces the value of the invoice above by the amount shown.', LEFT, y, { width: WIDTH });

  doc.end();
  return true;
}
