import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { Button, Modal, Select, Space } from 'antd';
import { ArrowRightLeft, ClipboardList, CreditCard, RefreshCw, Utensils } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import { formatCurrency } from '../../utils/formatters';
import { InlineSpinner } from '../../components/common/Spinner';
import EmptyState from '../../components/common/EmptyState';
import CashierShiftPanel from '../../components/shifts/CashierShiftPanel';
import useSocket from '../../hooks/useSocket';
import toast from 'react-hot-toast';

const STATE_LABEL = {
  available: 'Available',
  occupied: 'Occupied',
  preparing: 'Preparing',
  ready_to_serve: 'Ready to serve',
  awaiting_payment: 'Awaiting payment',
  cleaning: 'Cleaning',
};

const FloorBoard = () => {
  const navigate = useNavigate();
  const user = useSelector((s) => s.auth.user);
  const { connected, onEvent } = useSocket();
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [transferFrom, setTransferFrom] = useState(null);
  const [toTableId, setToTableId] = useState(null);

  const canOrder = ['owner', 'manager', 'receptionist', 'waiter', 'cashier'].includes(user?.role)
    || user?.permissions?.includes('orders.create');
  const canSettle = ['owner', 'manager', 'receptionist', 'cashier'].includes(user?.role)
    || user?.permissions?.includes('bills.settle');
  const canTransfer = ['owner', 'manager', 'receptionist'].includes(user?.role)
    || user?.permissions?.includes('tables.transfer');
  const canShift = ['owner', 'manager', 'receptionist', 'cashier'].includes(user?.role)
    || user?.permissions?.includes('shifts.manage');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await tenantService.getFloor();
      setTables(res.data?.tables || []);
    } catch {
      toast.error('Could not load floor board');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, connected]);

  useEffect(() => {
    const offNew = onEvent('order:new', () => load());
    const offUpd = onEvent('order:status_updated', () => load());
    return () => { offNew?.(); offUpd?.(); };
  }, [onEvent, load]);

  const handleTransfer = async () => {
    try {
      await tenantService.transferTableSession(transferFrom._id, { toTableId });
      toast.success('Party transferred');
      setTransferFrom(null);
      setToTableId(null);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Transfer failed');
    }
  };

  if (loading && !tables.length) return <InlineSpinner text="Loading floor..." />;

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <h1 className="page-title">Floor board</h1>
          <p className="page-subtitle">Tables, live sessions, and the next action for each party.</p>
        </div>
        <Button icon={<RefreshCw size={14} aria-hidden />} onClick={load} loading={loading}>
          Refresh
        </Button>
      </div>

      {canShift && <CashierShiftPanel compact />}

      {!tables.length ? (
        <EmptyState title="No tables" description="Create tables before taking dine-in orders." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {tables.map((table) => {
            const state = table.operationalState || 'available';
            return (
              <article key={table._id} className="panel p-4 flex flex-col gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--muted)' }}>
                      {table.section || 'Dining'}
                    </p>
                    <h2 className="text-lg font-bold" style={{ color: 'var(--ink)' }}>Table {table.number}</h2>
                  </div>
                  <span className="text-[10px] font-semibold px-2 py-1 rounded border" style={{ borderColor: 'var(--line)', color: 'var(--brand)', background: 'var(--brand-soft)' }}>
                    {STATE_LABEL[state] || state}
                  </span>
                </div>

                {table.session ? (
                  <div className="text-xs space-y-1" style={{ color: 'var(--muted)' }}>
                    <p>Bill {table.session.billNumber || '—'}</p>
                    <p>Total {formatCurrency(table.billTotal)} · Due {formatCurrency(table.balance)}</p>
                    <p>{table.openRounds || 0} round(s)</p>
                  </div>
                ) : (
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>Empty — ready for the next party</p>
                )}

                <div className="mt-auto flex flex-wrap gap-2">
                  {canOrder && (
                    <Button
                      type="primary"
                      className="touch-target"
                      icon={<Utensils size={14} aria-hidden />}
                      onClick={() => navigate(`/floor/${table._id}/order`)}
                    >
                      Take order
                    </Button>
                  )}
                  {canSettle && table.session && (
                    <Button
                      className="touch-target"
                      icon={<CreditCard size={14} aria-hidden />}
                      onClick={() => navigate(`/floor/${table._id}/bill`)}
                    >
                      Checkout
                    </Button>
                  )}
                  {table.session && (
                    <Button
                      className="touch-target"
                      icon={<ClipboardList size={14} aria-hidden />}
                      onClick={() => navigate(`/floor/${table._id}/bill`)}
                    >
                      Bill
                    </Button>
                  )}
                  {canTransfer && table.session && (
                    <Button
                      className="touch-target"
                      icon={<ArrowRightLeft size={14} aria-hidden />}
                      onClick={() => { setTransferFrom(table); setToTableId(null); }}
                    >
                      Transfer
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <Modal
        title="Transfer party"
        open={Boolean(transferFrom)}
        onCancel={() => setTransferFrom(null)}
        onOk={handleTransfer}
        okButtonProps={{ disabled: !toTableId }}
        okText="Move party"
      >
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          Move the active session from Table {transferFrom?.number} to an available table. Payments and tickets follow the session.
        </p>
        <Select
          className="w-full"
          placeholder="Destination table"
          value={toTableId}
          onChange={setToTableId}
          options={tables
            .filter((t) => t._id !== transferFrom?._id && (t.operationalState === 'available' || !t.session))
            .map((t) => ({ value: t._id, label: `Table ${t.number}` }))}
        />
      </Modal>
    </div>
  );
};

export default FloorBoard;
