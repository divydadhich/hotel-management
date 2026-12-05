import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Input, InputNumber, Modal, Space, Tag } from 'antd';
import { Banknote, Lock, Unlock } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import { notifyShiftTotalsChanged, SHIFT_TOTALS_EVENT } from '../../utils/shiftRefresh';
import useSocket from '../../hooks/useSocket';
import toast from 'react-hot-toast';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `shift-${Date.now()}`);

export default function CashierShiftPanel({ compact = false }) {
  const { onEvent } = useSocket();
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [openingCash, setOpeningCash] = useState(0);
  const [countedCash, setCountedCash] = useState(0);
  const [closeOpen, setCloseOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [closeKey, setCloseKey] = useState(uuid());
  const [refundTarget, setRefundTarget] = useState(null);
  const [refundAmount, setRefundAmount] = useState(null);
  const [refundReason, setRefundReason] = useState('');
  const [refundKey, setRefundKey] = useState(uuid());
  const requestGen = useRef(0);
  const openShiftId = useRef(null);

  const load = useCallback(async ({ silent = false } = {}) => {
    const gen = ++requestGen.current;
    if (!silent) setLoading(true);
    try {
      const res = await tenantService.getMyShift();
      if (gen !== requestGen.current) return; // newer refresh already in flight / finished
      const next = res.data?.report || null;
      setReport(next);
      openShiftId.current = next?.shift?.status === 'open' ? next.shift._id : null;
      if (next?.shift) {
        setCountedCash(next.shift.expectedCash ?? 0);
      }
    } catch (err) {
      if (gen !== requestGen.current) return;
      if (!silent) toast.error(err.response?.data?.message || 'Could not load cashier shift');
    } finally {
      if (gen === requestGen.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // Same-tab: payment / refund handlers dispatch this after the server confirms.
  useEffect(() => {
    const onLocal = () => { load({ silent: true }); };
    window.addEventListener(SHIFT_TOTALS_EVENT, onLocal);
    return () => window.removeEventListener(SHIFT_TOTALS_EVENT, onLocal);
  }, [load]);

  // Other receptionist tabs: committed payment / refund events.
  useEffect(() => {
    const cleanupShift = onEvent('shift:totals', (payload) => {
      if (payload?.shiftId && openShiftId.current && String(payload.shiftId) !== String(openShiftId.current)) {
        return;
      }
      load({ silent: true });
    });
    // Takeaway cash collect also goes through the order outbox as paymentStatus paid.
    const cleanupOrder = onEvent('order:status_updated', ({ order }) => {
      if (order?.paymentStatus === 'paid') load({ silent: true });
    });
    return () => {
      cleanupShift?.();
      cleanupOrder?.();
    };
  }, [onEvent, load]);

  const openShift = async () => {
    setBusy(true);
    try {
      const res = await tenantService.openShift({ openingCash: Number(openingCash) || 0 });
      setReport(res.data?.report || null);
      openShiftId.current = res.data?.report?.shift?._id || null;
      toast.success('Cashier shift opened');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not open shift');
    } finally {
      setBusy(false);
    }
  };

  const closeShift = async () => {
    setBusy(true);
    try {
      const res = await tenantService.closeShift({
        countedCash: Number(countedCash),
        idempotencyKey: closeKey,
      });
      setReport(res.data || null);
      openShiftId.current = null;
      setCloseOpen(false);
      setCloseKey(uuid());
      const label = res.data?.shift?.varianceLabel || 'Closed';
      toast.success(`Shift closed · ${label}`);
      await load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not close shift');
    } finally {
      setBusy(false);
    }
  };

  const shift = report?.shift;
  const open = shift?.status === 'open';

  return (
    <section className={`panel p-4 ${compact ? '' : 'mb-4'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-2" style={{ color: 'var(--ink)' }}>
            <Banknote size={16} aria-hidden /> Cashier Shift
          </h2>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            Open the drawer before collecting cash. Expected cash is calculated on the server at close.
          </p>
        </div>
        {shift && (
          <Tag color={open ? 'processing' : 'default'}>{open ? 'Open' : 'Closed'}</Tag>
        )}
      </div>

      {loading && !shift && <p className="text-xs" style={{ color: 'var(--muted)' }}>Loading shift…</p>}

      {!loading && !open && (
        <div className="space-y-3">
          <label className="block text-xs">
            Opening cash in drawer
            <InputNumber
              className="w-full mt-1"
              min={0}
              value={openingCash}
              onChange={(v) => setOpeningCash(v ?? 0)}
              prefix="₹"
            />
          </label>
          <Button type="primary" icon={<Unlock size={14} />} loading={busy} className="touch-target" onClick={openShift}>
            Open shift
          </Button>
        </div>
      )}

      {open && (
        <div className="space-y-2 text-xs">
          <div className="flex justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>Opened</span>
            <span className="font-mono">{formatDateTime(shift.openedAt)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>Opening cash</span>
            <span className="font-mono">{formatCurrency(shift.openingCash)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>Cash collected</span>
            <span className="font-mono">{formatCurrency(report.collectionsByMethod?.cash || 0)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>Cash refunds</span>
            <span className="font-mono">{formatCurrency(report.refundsByMethod?.cash || 0)}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span style={{ color: 'var(--muted)' }}>UPI collected</span>
            <span className="font-mono">{formatCurrency(report.collectionsByMethod?.upi || 0)}</span>
          </div>
          <div className="flex justify-between gap-2 font-semibold">
            <span>Expected cash now</span>
            <span className="font-mono">{formatCurrency(shift.expectedCash)}</span>
          </div>
          {(report.payments || []).filter((p) => p.category === 'cash_collection').length > 0 && (
            <div className="pt-2 space-y-1">
              <p className="font-semibold">Cash payments (refund)</p>
              {report.payments.filter((p) => p.category === 'cash_collection').map((p) => (
                <div key={String(p.paymentId)} className="flex justify-between gap-2 items-center">
                  <span className="font-mono">{formatCurrency(p.amount)} · …{String(p.paymentId).slice(-6)}</span>
                  <Button
                    size="small"
                    onClick={() => {
                      setRefundTarget(p);
                      setRefundAmount(p.amount);
                      setRefundReason('');
                      setRefundKey(uuid());
                    }}
                  >
                    Cash refund
                  </Button>
                </div>
              ))}
            </div>
          )}
          <Space wrap className="pt-2">
            <Button onClick={() => load()} className="touch-target">Refresh totals</Button>
            <Button
              type="primary"
              icon={<Lock size={14} />}
              className="touch-target"
              onClick={() => {
                setCountedCash(shift.expectedCash || 0);
                setCloseKey(uuid());
                setCloseOpen(true);
              }}
            >
              Close shift
            </Button>
          </Space>
        </div>
      )}

      <Modal
        title="Close cashier shift"
        open={closeOpen}
        onCancel={() => setCloseOpen(false)}
        onOk={closeShift}
        okText="Close shift"
        confirmLoading={busy}
      >
        <p className="text-xs mb-3" style={{ color: 'var(--muted)' }}>
          Expected cash {formatCurrency(shift?.expectedCash || 0)}. Enter the actual cash counted in the drawer.
        </p>
        <label className="block text-xs">
          Counted cash
          <InputNumber
            className="w-full mt-1"
            min={0}
            value={countedCash}
            onChange={(v) => setCountedCash(v ?? 0)}
          />
        </label>
      </Modal>

      <Modal
        title="Cash refund"
        open={Boolean(refundTarget)}
        onCancel={() => setRefundTarget(null)}
        onOk={async () => {
          setBusy(true);
          try {
            await tenantService.refundCashPayment(refundTarget.paymentId, {
              amount: Number(refundAmount),
              reason: refundReason,
              idempotencyKey: refundKey,
            });
            toast.success('Cash refund recorded');
            setRefundTarget(null);
            notifyShiftTotalsChanged({ reason: 'cash_refund' });
            await load({ silent: true });
          } catch (err) {
            toast.error(err.response?.data?.message || 'Refund failed');
          } finally {
            setBusy(false);
          }
        }}
        okButtonProps={{ disabled: !refundAmount || refundReason.trim().length < 3, loading: busy }}
        okText="Record refund"
      >
        <InputNumber className="w-full mb-2" min={0.01} value={refundAmount} onChange={setRefundAmount} />
        <Input.TextArea rows={2} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Reason (required)" />
      </Modal>
    </section>
  );
}
