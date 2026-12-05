import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { Button, Input, InputNumber, Modal, Radio, Space } from 'antd';
import { ArrowLeft, Printer } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { InlineSpinner } from '../../components/common/Spinner';
import { notifyShiftTotalsChanged } from '../../utils/shiftRefresh';
import toast from 'react-hot-toast';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `pay-${Date.now()}`);

export default function TableCheckout() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const user = useSelector((s) => s.auth.user);
  const [bill, setBill] = useState(null);
  const [loading, setLoading] = useState(true);
  const [method, setMethod] = useState('cash');
  const [amount, setAmount] = useState(null);
  const [tendered, setTendered] = useState(null);
  const [upiRef, setUpiRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [discountOpen, setDiscountOpen] = useState(false);
  const [discountAmount, setDiscountAmount] = useState(null);
  const [discountReason, setDiscountReason] = useState('');
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [redeemOpen, setRedeemOpen] = useState(false);
  const [redeemPoints, setRedeemPoints] = useState(null);
  const [loyaltyRules, setLoyaltyRules] = useState(null);

  const canSettle = ['owner', 'manager', 'receptionist', 'cashier'].includes(user?.role)
    || user?.permissions?.includes('bills.settle');
  const canAdjust = ['owner', 'manager'].includes(user?.role)
    || user?.permissions?.includes('bills.adjust');

  const load = async () => {
    setLoading(true);
    try {
      const res = await tenantService.getTableBill(tableId);
      setBill(res.data);
      setAmount(res.data?.collectible ?? res.data?.balance ?? 0);
      setTendered(res.data?.collectible ?? res.data?.balance ?? 0);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load bill');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [tableId]);

  useEffect(() => {
    tenantService.getLoyaltyRules()
      .then((res) => setLoyaltyRules(res.data))
      .catch(() => setLoyaltyRules(null));
  }, []);

  const change = useMemo(() => {
    if (method !== 'cash') return 0;
    const t = Number(tendered || 0);
    const a = Number(amount || 0);
    return Math.max(0, Math.round((t - a) * 100) / 100);
  }, [method, tendered, amount]);

  const collect = async () => {
    if (!canSettle) return toast.error('Not permitted to collect');
    setBusy(true);
    try {
      await tenantService.collectTablePayment(tableId, {
        amount: Number(amount),
        tenderedAmount: method === 'cash' ? Number(tendered) : undefined,
        method,
        externalReference: method === 'upi_counter' ? upiRef : undefined,
        idempotencyKey: uuid(),
      });
      toast.success('Payment recorded');
      notifyShiftTotalsChanged({ reason: 'session_collect' });
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Collection failed');
    } finally {
      setBusy(false);
    }
  };

  const closeBill = async () => {
    setBusy(true);
    try {
      await tenantService.closeTableSession(tableId);
      toast.success('Table closed — ready for the next party');
      navigate('/floor');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Close failed');
    } finally {
      setBusy(false);
    }
  };

  const applyDiscount = async () => {
    setBusy(true);
    try {
      await tenantService.applyTableDiscount(tableId, {
        amount: Number(discountAmount),
        reason: discountReason,
        idempotencyKey: uuid(),
      });
      toast.success('Discount applied');
      setDiscountOpen(false);
      notifyShiftTotalsChanged({ reason: 'discount' });
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Discount failed');
    } finally {
      setBusy(false);
    }
  };

  const redeemLoyalty = async () => {
    setBusy(true);
    try {
      const res = await tenantService.redeemLoyaltyPoints(tableId, {
        points: Number(redeemPoints),
        idempotencyKey: uuid(),
      });
      toast.success(`Redeemed ${res.data?.points || redeemPoints} points`);
      setRedeemOpen(false);
      setRedeemPoints(null);
      notifyShiftTotalsChanged({ reason: 'loyalty_redeem' });
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Redemption failed');
    } finally {
      setBusy(false);
    }
  };

  const voidLine = async () => {
    if (!voidTarget) return;
    setBusy(true);
    try {
      await tenantService.voidOrderLine(voidTarget.orderId, voidTarget.lineId, {
        reason: voidReason,
        idempotencyKey: uuid(),
      });
      toast.success('Line voided (stock not restored)');
      setVoidTarget(null);
      setVoidReason('');
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Void failed');
    } finally {
      setBusy(false);
    }
  };

  const printReceipt = () => {
    if (!bill?.session) return;
    const win = window.open('', '_blank', 'width=420,height=720');
    if (!win) return toast.error('Allow pop-ups to print');
    win.opener = null;
    const lines = (bill.rounds || []).flatMap((round) => (
      (round.items || []).filter((i) => i.prepStatus !== 'voided').map((i) => (
        `<tr><td>${i.quantity}× ${i.name}${i.variant?.name ? ` (${i.variant.name})` : ''}</td><td style="text-align:right">${formatCurrency(i.subtotal)}</td></tr>`
      ))
    )).join('');
    const pays = (bill.payments || []).map((p) => (
      `<tr><td>${p.method || p.gateway}${p.metadata?.label ? ` · ${p.metadata.label}` : ''}</td><td style="text-align:right">${formatCurrency(p.amount)}</td></tr>`
    )).join('');
    win.document.write(`<!doctype html><html><head><title>${bill.session.billNumber}</title>
      <style>
        body{font:13px/1.4 ui-monospace,Menlo,monospace;margin:16px;color:#111}
        h1{font-size:16px;margin:0 0 4px} table{width:100%;border-collapse:collapse;margin:10px 0}
        td{padding:3px 0} .muted{color:#555;font-size:11px} hr{border:0;border-top:1px dashed #999;margin:10px 0}
        @media print{body{margin:0}}
      </style></head><body>
      <h1>Table ${bill.table?.number} · ${bill.session.billNumber}</h1>
      <div class="muted">${formatDateTime(bill.session.openedAt)}</div>
      <hr/><table>${lines}</table>
      <hr/>
      <table>
        <tr><td>Bill total</td><td style="text-align:right">${formatCurrency(bill.billTotal)}</td></tr>
        <tr><td>Paid</td><td style="text-align:right">${formatCurrency(bill.amountPaid)}</td></tr>
        <tr><td><strong>Balance</strong></td><td style="text-align:right"><strong>${formatCurrency(bill.balance)}</strong></td></tr>
      </table>
      <hr/><div class="muted">Payments</div><table>${pays || '<tr><td colspan="2">None yet</td></tr>'}</table>
      <p class="muted">Reprint only — this does not collect money.</p>
      <script>onload=()=>{print();}</script>
      </body></html>`);
    win.document.close();
  };

  if (loading && !bill) return <InlineSpinner text="Loading bill..." />;

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div>
          <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate('/floor')} className="mb-1 px-0">Floor</Button>
          <h1 className="page-title">Table {bill?.table?.number} checkout</h1>
          <p className="page-subtitle">
            {bill?.session?.billNumber || 'No session'} · Due {formatCurrency(bill?.balance || 0)}
            {bill?.reserved ? ` · Online hold ${formatCurrency(bill.reserved)}` : ''}
          </p>
        </div>
        <Space wrap>
          <Button icon={<Printer size={14} />} onClick={printReceipt} className="touch-target">Print receipt</Button>
          <Button onClick={() => navigate(`/floor/${tableId}/order`)} className="touch-target">Add items</Button>
        </Space>
      </div>

      <section className="panel p-4 space-y-2">
        <h2 className="text-sm font-semibold">Rounds</h2>
        {(bill?.rounds || []).map((round) => (
          <div key={round.orderId} className="text-xs border-b pb-2" style={{ borderColor: 'var(--line)' }}>
            <div className="flex justify-between gap-2 font-semibold">
              <span>Round {round.roundNumber} · {round.orderNumber} · {round.source}</span>
              <span className="font-mono">{formatCurrency(round.grandTotal)}</span>
            </div>
            <ul className="mt-1 space-y-1" style={{ color: 'var(--muted)' }}>
              {round.items?.filter((i) => i.prepStatus !== 'voided').map((i) => (
                <li key={i.lineId || i.name} className="flex items-center justify-between gap-2">
                  <span>{i.quantity}× {i.name}{i.variant?.name ? ` (${i.variant.name})` : ''}</span>
                  {canAdjust && i.lineId && (
                    <Button
                      type="link"
                      size="small"
                      className="px-0 h-auto text-xs"
                      onClick={() => setVoidTarget({ orderId: round.orderId, lineId: i.lineId, name: i.name })}
                    >
                      Void
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="flex justify-between text-sm font-semibold pt-2">
          <span>Bill total</span><span className="font-mono">{formatCurrency(bill?.billTotal || 0)}</span>
        </div>
        <div className="flex justify-between text-sm">
          <span>Paid</span><span className="font-mono">{formatCurrency(bill?.amountPaid || 0)}</span>
        </div>
        <div className="flex justify-between text-sm font-semibold">
          <span>Balance</span><span className="font-mono">{formatCurrency(bill?.balance || 0)}</span>
        </div>
      </section>

      <section className="panel p-4 space-y-2">
        <h2 className="text-sm font-semibold">Payments</h2>
        {(bill?.payments || []).length === 0 && <p className="text-xs" style={{ color: 'var(--muted)' }}>No payments yet</p>}
        {(bill?.payments || []).map((p) => (
          <div key={p._id} className="flex justify-between text-xs">
            <span>{p.method || p.gateway}{p.externalReference ? ` · ${p.externalReference}` : ''}</span>
            <span className="font-mono">{formatCurrency(p.amount)}</span>
          </div>
        ))}
      </section>

      {canSettle && (bill?.collectible > 0 || bill?.balance > 0) && (
        <section className="panel p-4 space-y-3">
          <h2 className="text-sm font-semibold">Collect</h2>
          <Radio.Group value={method} onChange={(e) => setMethod(e.target.value)}>
            <Radio value="cash">Cash</Radio>
            <Radio value="upi_counter">UPI received at counter</Radio>
          </Radio.Group>
          <label className="block text-xs">
            Amount applied to bill
            <InputNumber className="w-full mt-1" min={0.01} value={amount} onChange={setAmount} />
          </label>
          {method === 'cash' && (
            <label className="block text-xs">
              Cash tendered (change shown separately)
              <InputNumber className="w-full mt-1" min={0} value={tendered} onChange={setTendered} />
              <span className="block mt-1" style={{ color: 'var(--muted)' }}>Change due: {formatCurrency(change)}</span>
            </label>
          )}
          {method === 'upi_counter' && (
            <label className="block text-xs">
              Transaction reference
              <Input className="mt-1" value={upiRef} onChange={(e) => setUpiRef(e.target.value)} placeholder="UPI ref / UTR" />
            </label>
          )}
          <Button type="primary" block loading={busy} className="touch-target" onClick={collect}>
            Record payment
          </Button>
        </section>
      )}

      <Space wrap>
        {canAdjust && (
          <Button onClick={() => setDiscountOpen(true)} className="touch-target">Manager discount</Button>
        )}
        {canSettle && loyaltyRules?.enableLoyalty !== false && (
          <Button onClick={() => setRedeemOpen(true)} className="touch-target">Redeem loyalty points</Button>
        )}
        {canSettle && (
          <Button
            type="primary"
            disabled={(bill?.balance || 0) > 0 || (bill?.reserved || 0) > 0}
            loading={busy}
            className="touch-target"
            onClick={closeBill}
          >
            Close table
          </Button>
        )}
      </Space>

      <Modal
        title="Approved discount"
        open={discountOpen}
        onCancel={() => setDiscountOpen(false)}
        onOk={applyDiscount}
        okButtonProps={{ disabled: !discountAmount || discountReason.trim().length < 3, loading: busy }}
      >
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>Requires manager/owner. Original sale lines stay on the bill; this credits the balance once.</p>
        <InputNumber className="w-full mb-2" min={0.01} value={discountAmount} onChange={setDiscountAmount} placeholder="Amount" />
        <Input.TextArea rows={3} value={discountReason} onChange={(e) => setDiscountReason(e.target.value)} placeholder="Reason (required)" />
      </Modal>

      <Modal
        title="Redeem loyalty points"
        open={redeemOpen}
        onCancel={() => setRedeemOpen(false)}
        onOk={redeemLoyalty}
        okButtonProps={{ disabled: !(redeemPoints > 0), loading: busy }}
        okText="Redeem"
      >
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>
          Session guest phone must match an enrolled profile.
          {loyaltyRules
            ? ` Rate: ${loyaltyRules.earnPointsPerUnit} pt / ₹1 earned · ₹${loyaltyRules.redeemUnitPerPoint} per point redeemed.`
            : ''}
        </p>
        <InputNumber
          className="w-full"
          min={1}
          value={redeemPoints}
          onChange={setRedeemPoints}
          placeholder="Points to redeem"
        />
        {loyaltyRules && redeemPoints > 0 && (
          <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
            Bill credit ≈ {formatCurrency(Number(redeemPoints) * Number(loyaltyRules.redeemUnitPerPoint || 0))}
          </p>
        )}
      </Modal>

      <Modal
        title={`Void ${voidTarget?.name || 'item'}`}
        open={Boolean(voidTarget)}
        onCancel={() => { setVoidTarget(null); setVoidReason(''); }}
        onOk={voidLine}
        okButtonProps={{ danger: true, disabled: voidReason.trim().length < 3, loading: busy }}
        okText="Void line"
      >
        <p className="text-xs mb-2" style={{ color: 'var(--muted)' }}>
          Preserves sale history. Prepared food is not returned to stock. Captured payments need reconciliation if a refund is required.
        </p>
        <Input.TextArea rows={3} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Reason (required)" />
      </Modal>
    </div>
  );
}
