const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { once } = require('node:events');
const { finished, pipeline } = require('node:stream/promises');
const { DateTime } = require('luxon');
const PDF = require('pdfkit');
const archiver = require('archiver');
const storage = require('./storage');
const { now } = require('../utils/clock');
// Explicit field lists keep access tokens, phone numbers and gateway secrets outside exports.
const sources = {
  Order:
    'orderNumber tableId sessionId pickupToken fulfillment status paymentStatus placedBy subtotal discountAmount taxAmount serviceChargeAmount grandTotal currency items.name items.quantity items.price items.variant items.addons items.subtotal items.menuItemId items.voidedAt items.prepStatus items.station items.lineId roundNumber source',
  Payment:
    'orderId sessionId shiftId amount currency gateway method status refundAmount metadata.type metadata.originalPaymentId collectedBy',
  TableSession: 'tableId billNumber openedAt closedAt customerCount isActive totalOrders totalAmount',
  CashierShift:
    'cashierId businessDate openedAt closedAt openingCash countedCash expectedCash difference snapshot.cashCollections snapshot.cashRefunds snapshot.upiCollections snapshot.discounts snapshot.outstandingTotal',
  Purchase: 'supplierId invoiceNumber purchaseDate lines totalCost marginImpact',
  StockTransaction:
    'inventoryItemId type quantity stockBefore stockAfter totalCost unitCost referenceId performedBy',
  Reservation: 'reference startsAt endsAt status partySize tableId source',
  WaitlistEntry: 'partySize joinedAt seatedAt tableId status',
  LoyaltyLedger: 'customerId type points amountMinor sessionId orderId paymentId',
  Review: 'orderId overallRating foodRating serviceRating comment',
  Notification: 'type title isRead',
  Table: 'number label capacity isActive archivedAt',
  Supplier: 'name',
  InventoryItem: 'name currentStock unit minimumStock averageCost',
  MenuItem: 'name categoryId price isAvailable',
  MenuCategory: 'name',
  User: 'name role isActive',
  Customer: 'visitCount lastVisitAt pointsBalance loyaltyOptIn',
};
const snapshot = new Set([
  'Table',
  'Supplier',
  'InventoryItem',
  'MenuItem',
  'MenuCategory',
  'User',
  'Customer',
]);
function filter(r, name) {
  const field =
    { Reservation: 'startsAt', Purchase: 'purchaseDate', CashierShift: 'openedAt', TableSession: 'openedAt' }[
      name
    ] || 'createdAt';
  return {
    tenantId: r.tenantId,
    ...(snapshot.has(name) ? {} : { [field]: { $gte: r.periodStart, $lt: r.periodEnd } }),
  };
}
function csv(value) {
  let s = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  if (typeof value === 'string' && /^[\s]*[=+@-]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}
const minor = (n) => Math.round((n || 0) * 100);
function payment(p) {
  if (p.metadata?.type === 'cash_refund' || p.method === 'cash_refund') return 'Refunds';
  if (!['captured', 'refunded'].includes(p.status)) return null;
  if (p.metadata?.type === 'discount' || p.method === 'manager_discount') return 'Bill discounts';
  return { cash: 'Cash', upi_counter: 'UPI', razorpay: 'Online' }[p.gateway] || 'Other receipts';
}
const value = (n) => Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
function add(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}
async function write(stream, text) {
  if (!stream.write(text)) await once(stream, 'drain');
}
async function generate(tenant, r) {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'restaurant-'));
  try {
    const counts = {},
      totals = {},
      daily = new Map(),
      menu = new Map(),
      tables = new Map(),
      names = new Map(),
      hours = new Map(),
      staff = new Map(),
      months = new Map(),
      ratings = new Map(),
      stock = new Map();
    const bookings = new Map(),
      weeks = new Map(),
      loyalty = new Map();
    const stats = { completed: 0, cancelled: 0, takeaway: 0, dineIn: 0 };
    const volumes = [],
      files = [];
    const prefix = [String(tenant._id), r.reportingYear, r.quarter, r.reference].join('/');
    const stamp = (date) => DateTime.fromJSDate(date, { zone: r.timezone }).toFormat('dd LLL yyyy');
    const subtitle =
      stamp(r.periodStart) + ' - ' + stamp(new Date(+r.periodEnd - 1)) + '   /   ' + r.timezone;
    let doc,
      output,
      page = 0,
      part = 0,
      section = '';
    function newPage() {
      doc.addPage();
      page++;
      doc.rect(0, 0, 595, 88).fill('#123d36');
      doc
        .fillColor('white')
        .font('Helvetica-Bold')
        .fontSize(16)
        .text(tenant.name, 34, 20, { width: 520, height: 22, ellipsis: true });
      doc
        .font('Helvetica')
        .fontSize(9)
        .text(subtitle, 34, 51)
        .text(r.reference + '   /   ' + section, 34, 65);
      doc
        .fillColor('#56736c')
        .fontSize(8)
        .text(
          'BUSINESS RECORDS     /     ' +
            r.quarter +
            ' ' +
            r.reportingYear +
            '                                     ' +
            String(tenant._id) +
            '      /      ' +
            page,
          34,
          802,
          { lineBreak: false },
        );
      doc.y = 108;
    }
    function line(text, heading = false) {
      doc.font(heading ? 'Helvetica-Bold' : 'Helvetica').fontSize(heading ? 12 : 9);
      const options = { width: 521, lineGap: 2 };
      if (doc.y + doc.heightOfString(String(text), options) > 780) {
        newPage();
        doc.font(heading ? 'Helvetica-Bold' : 'Helvetica').fontSize(heading ? 12 : 9);
      }
      doc
        .fillColor(heading ? '#14715e' : '#243c38')
        .text(String(text), 35, doc.y, options)
        .moveDown(0.4);
    }
    function begin(name) {
      const file = path.join(dir, name + '.pdf');
      files.push(file);
      doc = new PDF({ size: 'A4', margin: 34, autoFirstPage: false });
      output = finished(doc.pipe(fs.createWriteStream(file)));
      newPage();
    }
    async function finish() {
      doc.end();
      await output;
    }
    const money = (label, n) => {
      totals[label] = (totals[label] || 0) + minor(n);
    };
    for (const name of [
      'Table',
      'User',
      ...Object.keys(sources).filter((n) => !['Table', 'User'].includes(n)),
    ]) {
      const model = require('../models/' + name + '.model');
      const query = filter(r, name);
      const keys = [
        ...new Set([
          '_id',
          'createdAt',
          'updatedAt',
          ...sources[name].split(' ').map((x) => x.split('.')[0]),
        ]),
      ];
      const streams = ['json', 'csv'].map((ext) => {
        const file = path.join(dir, name + '.' + ext);
        files.push(file);
        return fs.createWriteStream(file);
      });
      const [json, flat] = streams;
      await write(json, '[');
      await write(flat, keys.join(',') + '\n');
      let count = 0;
      section = name + (snapshot.has(name) ? '   /   Current directory' : '');
      for await (const row of model
        .find(query)
        .select('createdAt updatedAt ' + sources[name])
        .sort({ createdAt: 1, _id: 1 })
        .lean()
        .cursor({ batchSize: 200 })) {
        await write(json, (count ? ',\n' : '') + JSON.stringify(row));
        await write(flat, keys.map((k) => csv(row[k])).join(',') + '\n');
        if (count % 2000 === 0) {
          begin('Appendix-' + String(++part).padStart(4, '0') + '-' + name);
          line(section, true);
        }
        count++;
        const date = DateTime.fromJSDate(row.createdAt || r.periodStart, { zone: r.timezone });
        const id = String(row._id);
        if (name === 'Table') names.set(id, row.number);
        if (name === 'User') names.set(id, row.name);
        if (name === 'Order') {
          const table = row.pickupToken || names.get(String(row.tableId)) || row.tableId || '-';
          line(
            [
              row.orderNumber,
              date.toFormat('dd LLL HH:mm'),
              table,
              row.status,
              row.paymentStatus,
              row.currency,
              value(row.grandTotal),
            ].join('   |   '),
            true,
          );
          for (const i of row.items || [])
            line(
              [
                i.quantity + ' x ' + i.name,
                i.variant?.name,
                ...(i.addons || []).map((a) => a.name + ' ' + a.price),
                i.subtotal,
                i.voidedAt ? 'void' : '',
              ]
                .filter(Boolean)
                .join('   '),
            );
          line(
            'Subtotal ' +
              row.subtotal +
              '   /   discount ' +
              (row.discountAmount || 0) +
              '   /   tax ' +
              (row.taxAmount || 0) +
              '   /   service ' +
              (row.serviceChargeAmount || 0),
          );
          if (['cancelled', 'rejected'].includes(row.status)) stats.cancelled++;
          if (row.status === 'completed') {
            stats.completed++;
            stats[row.fulfillment === 'takeaway' ? 'takeaway' : 'dineIn']++;
            for (const field of [
              'subtotal',
              'discountAmount',
              'taxAmount',
              'serviceChargeAmount',
              'grandTotal',
            ])
              money(field, row[field]);
            add(weeks, date.toFormat("kkkk-\'W\'WW"), minor(row.grandTotal));
            add(daily, date.toISODate(), minor(row.grandTotal));
            add(months, date.toFormat('yyyy-MM'), minor(row.grandTotal));
            add(hours, date.toFormat('HH:00'));
            add(tables, row.fulfillment === 'takeaway' ? 'Takeaway' : table, minor(row.grandTotal));
            add(staff, names.get(String(row.placedBy)) || 'Guest / unassigned');
            for (const i of row.items || []) if (!i.voidedAt) add(menu, i.name, i.quantity);
          }
        } else {
          const details = Object.entries(row)
            .filter(([k]) => !['_id', 'createdAt', 'updatedAt'].includes(k))
            .map(([k, v]) => k + ' ' + (typeof v === 'object' ? JSON.stringify(v) : v))
            .join('   /   ');
          line(date.toISODate() + '   ' + id, true);
          for (let offset = 0; offset < details.length; offset += 550)
            line(details.slice(offset, offset + 550));
          if (name === 'Payment' && payment(row)) money(payment(row), row.amount);
          if (name === 'Reservation') add(bookings, row.status);
          if (name === 'LoyaltyLedger') add(loyalty, row.type, row.type === 'visit' ? 1 : row.points);
          if (name === 'Purchase') money('Purchases', row.totalCost);
          if (name === 'Review') add(ratings, row.overallRating);
          if (name === 'StockTransaction') {
            const key = String(row.inventoryItemId);
            stock.set(key, [stock.get(key)?.[0] ?? row.stockBefore, row.stockAfter]);
            if (row.type === 'wastage') money('Wastage', Math.abs(row.totalCost || 0));
          }
        }
        if (count % 2000 === 0) await finish();
      }
      if (count % 2000) await finish();
      await write(json, ']');
      for (const stream of streams) {
        stream.end();
        await finished(stream);
      }
      if ((await model.countDocuments(query)) !== count)
        throw Error('Source record count changed during export');
      counts[name] = count;
    }
    const financialTotals = Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, v / 100]));
    financialTotals.netReceipts =
      ((totals.Cash || 0) +
        (totals.UPI || 0) +
        (totals.Online || 0) +
        (totals['Other receipts'] || 0) -
        (totals.Refunds || 0)) /
      100;
    section = 'Business overview';
    begin('Business-report');
    line([tenant.address, tenant.city, tenant.phone, tenant.email].filter(Boolean).join('   /   '));
    line(
      'Generated ' + stamp(now()) + '   /   ' + tenant.currency + '   /   ' + part + ' detailed appendices',
    );
    line('Completed order sales', true);
    line(
      'Orders placed ' +
        counts.Order +
        '     Completed ' +
        stats.completed +
        '     Cancelled or rejected ' +
        stats.cancelled,
    );
    line(
      'Dine-in ' +
        stats.dineIn +
        '     Takeaway ' +
        stats.takeaway +
        '     Average bill per completed order ' +
        (stats.completed ? value(totals.grandTotal / 100 / stats.completed) : 'N/A'),
    );
    line(
      'Subtotal ' +
        value(financialTotals.subtotal || 0) +
        '     Tax ' +
        value(financialTotals.taxAmount || 0) +
        '     Order discounts ' +
        value(financialTotals.discountAmount || 0) +
        '     Total ' +
        value(financialTotals.grandTotal || 0),
    );
    line('Receipts by payment creation date', true);
    for (const k of [
      'Cash',
      'UPI',
      'Online',
      'Other receipts',
      'Bill discounts',
      'Refunds',
      'netReceipts',
      'Purchases',
      'Wastage',
    ])
      line(k + '     ' + value(financialTotals[k] || 0));
    line(
      'Order figures use placement date and status at export. Receipts include split payments once. Bill discounts are settlement credits. Current directories reflect generation time. Blank or absent fields are unavailable.',
    );
    line('Monthly completed sales', true);
    const max = Math.max(1, ...months.values());
    for (const [month, sum] of months) {
      if (doc.y > 745) newPage();
      doc.rect(150, doc.y, (300 * sum) / max, 8).fill('#259978');
      line(month + '     ' + value(sum / 100));
    }
    const start = DateTime.fromJSDate(r.periodStart, { zone: r.timezone });
    const [prev] = await require('../models/Order.model').aggregate([
      {
        $match: {
          tenantId: r.tenantId,
          status: 'completed',
          createdAt: {
            $gte: start.minus({ months: r.quarter === 'annual' ? 12 : 3 }).toJSDate(),
            $lt: r.periodStart,
          },
        },
      },
      { $group: { _id: null, total: { $sum: '$grandTotal' } } },
    ]);
    line('Previous period completed sales     ' + (prev ? value(prev.total) : 'No data'));
    const open = await require('../services/shift.service').snapshotOutstanding(r.tenantId);
    line(
      'Outstanding at generation     ' +
        value(open.outstandingTotal) +
        '     Open balances ' +
        open.outstanding.length,
    );
    line('Records included', true);
    line(
      Object.entries(counts)
        .map(([n, v]) => n + ' ' + v)
        .join('    /    '),
    );
    for (const [title, map, divisor] of [
      ['Units sold', menu, 1],
      ['Orders by staff', staff, 1],
      ['Orders by hour', hours, 1],
      ['Ratings', ratings, 1],
      ['Table sales', tables, 100],
      ['Reservations by status', bookings, 1],
      ['Loyalty points and visit count', loyalty, 1],
      ['Weekly sales', weeks, 100],
      ['Daily sales', daily, 100],
    ]) {
      line(title, true);
      for (const [key, sum] of [...map].sort((a, b) => (map === daily || map === weeks ? 0 : b[1] - a[1])))
        line(key + '     ' + value(sum / divisor));
      if (!map.size) line('No recorded activity');
    }
    line('Stock movements    /    first opening and last closing quantity', true);
    for (const [key, pair] of stock) line(key + '     ' + pair.join('   to   '));
    await finish();
    const manifest = path.join(dir, 'manifest.json');
    await fs.promises.writeFile(
      manifest,
      JSON.stringify({
        reference: r.reference,
        counts,
        financialTotals,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
      }),
    );
    files.push(manifest);
    const zip = path.join(dir, 'Complete-export.zip');
    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('warning', (err) => archive.destroy(err));
    const done = pipeline(archive, fs.createWriteStream(zip));
    for (const file of files) archive.file(file, { name: path.basename(file) });
    await Promise.all([archive.finalize(), done]);
    for (const file of [
      path.join(dir, 'Business-report.pdf'),
      zip,
      ...files.filter((f) => f.endsWith('.json') || f.endsWith('.csv')),
    ])
      volumes.push(await storage.save(file, prefix));
    return {
      volumes,
      recordCounts: counts,
      financialTotals,
      fileSize: volumes.reduce((s, v) => s + v.fileSize, 0),
      checksum: volumes[1].checksum,
      storageKey: volumes[1].storageKey,
    };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}
module.exports = { generate, filter, payment, csv };



