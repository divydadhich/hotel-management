import { useSelector } from 'react-redux';
import { useEffect, useMemo, useState } from 'react';
import {
  Card,
  Tabs,
  Tag,
  Button,
  Space,
} from 'antd';
import {
  Bell,
  Check,
  Volume2,
  VolumeX,
  RotateCw,
  Clock,
  ConciergeBell,
  Plus,
} from 'lucide-react';
import useSocket from '../../hooks/useSocket';
import tenantService from '../../services/tenant.service';
import { formatTime } from '../../utils/formatters';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';
import CounterOrderDrawer from './CounterOrderDrawer';
import CashierShiftPanel from '../../components/shifts/CashierShiftPanel';
import { notifyShiftTotalsChanged } from '../../utils/shiftRefresh';

const isTakeaway = (order) => order.fulfillment === 'takeaway' || order.source === 'takeaway';

const prepLabel = (order) => {
  if (isTakeaway(order)) {
    if (order.status === 'ready') return 'Ready for pickup';
    if (['preparing', 'accepted', 'pending'].includes(order.status)) return 'Preparing';
    if (order.status === 'served') return 'Collected';
  }
  return order.status;
};

/** Same kitchen stages the KDS cares about — dine-in and takeaway; payment does not affect this. */
const hasKitchenActiveWork = (order) => {
  if (['cancelled', 'rejected', 'served', 'completed'].includes(order.status)) return false;
  const lines = (order.items || []).filter((i) => i.prepStatus !== 'voided');
  const linePreparing = lines.some((i) => ['queued', 'preparing'].includes(i.prepStatus));
  // Parent status stages previously used for dine-in Kitchen active (accepted → ready).
  if (['accepted', 'preparing', 'ready'].includes(order.status)) return true;
  // Item-level preparing even if parent status lags.
  if (linePreparing) return true;
  return false;
};

const ReceptionistDashboard = () => {
  const { onEvent, connected } = useSocket();
  const user = useSelector(state => state.auth.user);
  const canCollect = ['receptionist','cashier','owner','manager'].includes(user.role) || user.permissions?.includes('cash.collect');
  const canChange = ['receptionist','waiter','owner','manager'].includes(user.role) || user.permissions?.includes('orders.status');
  const canCreate = ['receptionist','cashier','owner','manager','waiter'].includes(user.role) || user.permissions?.includes('orders.create');
  const canShift = ['receptionist','cashier','owner','manager'].includes(user.role) || user.permissions?.includes('shifts.manage');
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [counterOpen, setCounterOpen] = useState(false);

  const loadLiveOrders = async () => {
    setLoading(true);
    try {
      const [active, recent] = await Promise.all([tenantService.getActiveOrders(), tenantService.getOrders({ limit: 50 })]);
      setOrders(Array.from(new Map([...(recent.data || []), ...active].map(o => [o._id, o])).values()));
    } catch {
      toast.error('Failed to load incoming orders');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLiveOrders();
    const timer = setInterval(loadLiveOrders, 60000);
    return () => clearInterval(timer);
  }, [connected]);

  // Real-time socket listener for incoming orders
  useEffect(() => {
    const cleanupNewOrder = onEvent('order:new', ({ order }) => {
      toast.custom(
        () => (
          <div className="bg-white text-slate-800 p-4 rounded-xl shadow-lg border border-slate-200 flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 text-emerald-800 flex items-center justify-center">
              <Bell size={18} strokeWidth={2.2} />
            </div>
            <div>
              <p className="font-bold text-xs text-slate-900">
                NEW ORDER: {order.pickupToken || order.orderNumber}
              </p>
              <p className="text-[11px] text-slate-500">
                {order.pickupToken
                  ? `Takeaway ${order.pickupToken}`
                  : order.table?.number
                    ? `Table ${order.table.number}`
                    : 'Counter'} • ₹{order.grandTotal}
              </p>
            </div>
          </div>
        ),
        { duration: 6000 }
      );

      // Play subtle chime if enabled
      if (soundEnabled) {
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(587.33, ctx.currentTime);
          osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
          gain.gain.setValueAtTime(0.15, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.5);
        } catch {}
      }

      setOrders((prev) => [order, ...prev.filter((o) => o._id !== order._id)]);
    });

    const cleanupStatusUpdate = onEvent('order:status_updated', ({ orderId, status, order }) => {
      setOrders((prev) =>
        prev.map((o) => (o._id === orderId ? { ...o, status, ...(order || {}) } : o))
      );
    });

    return () => {
      if (cleanupNewOrder) cleanupNewOrder();
      if (cleanupStatusUpdate) cleanupStatusUpdate();
    };
  }, [onEvent, soundEnabled]);

  const handleUpdateStatus = async (orderId, status) => {
    try {
      await tenantService.updateOrderStatus(orderId, { status });
      toast.success(`Order marked as ${status}`);
      setOrders((prev) => prev.map((o) => (o._id === orderId ? { ...o, status } : o)));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to update status');
    }
  };

  const handleCollectPayment = async (orderId) => {
    try {
      await tenantService.updatePaymentStatus(orderId, { paymentStatus: 'paid' });
      toast.success('Payment recorded as Paid');
      setOrders((prev) =>
        prev.map((o) => (o._id === orderId ? { ...o, paymentStatus: 'paid' } : o))
      );
      // Reload Cashier Shift from the server (do not increment totals in React).
      notifyShiftTotalsChanged({ reason: 'order_cash_collect' });
    } catch {
      toast.error('Failed to update payment status');
    }
  };

  // One list drives Kitchen active badge + tab contents (each order counted once).
  const kitchenActiveOrders = useMemo(
    () => orders.filter(hasKitchenActiveWork),
    [orders]
  );

  const filterOrders = (statusGroup) => {
    if (statusGroup === 'new') return orders.filter((o) => o.status === 'pending' && !isTakeaway(o));
    if (statusGroup === 'pickup') {
      // Takeaway waiting for handoff — may also appear under Kitchen active while still preparing.
      return orders.filter((o) => isTakeaway(o) && ['accepted', 'preparing', 'ready'].includes(o.status));
    }
    if (statusGroup === 'active') return kitchenActiveOrders;
    if (statusGroup === 'served') return orders.filter((o) => o.status === 'served');
    if (statusGroup === 'completed') return orders.filter((o) => ['completed', 'cancelled'].includes(o.status));
    return orders;
  };

  const renderOrderCard = (order) => (
    <Card
      key={order._id}
      className="panel border-0 mb-3.5"
      styles={{
        body: {
          borderLeft: order.status === 'pending' ? '3px solid var(--brand)' : '3px solid transparent',
        },
      }}
    >
      <div className="flex items-start justify-between mb-2.5 gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-mono font-bold text-sm" style={{ color: 'var(--ink)' }}>
              {order.pickupToken || order.orderNumber}
            </span>
            <span className="font-semibold px-2 py-0.5 rounded text-xs border" style={{ color: 'var(--brand)', background: 'var(--brand-soft)', borderColor: 'var(--line)' }}>
              {isTakeaway(order)
                ? 'Takeaway'
                : order.table?.number
                  ? `Table ${order.table.number}`
                  : 'Counter'}
            </span>
            <Tag className="rounded text-[10px] uppercase font-semibold m-0">{prepLabel(order)}</Tag>
          </div>
          <p className="text-xs mt-1" style={{ color: 'var(--muted)' }}>
            Guest: <strong style={{ color: 'var(--ink)' }}>{order.customerName || (isTakeaway(order) ? 'Takeaway' : 'Walk-in')}</strong>
            {order.orderNumber && order.pickupToken ? ` • ${order.orderNumber}` : ''} • {formatTime(order.createdAt)}
          </p>
        </div>
        <div className="text-right flex-shrink-0">
          <span className="font-mono text-base font-bold block leading-tight" style={{ color: 'var(--ink)' }}>
            ₹{order.grandTotal}
          </span>
          <Tag
            color={order.paymentStatus === 'paid' ? 'success' : 'warning'}
            className="rounded text-[10px] uppercase font-semibold m-0 mt-1"
          >
            Payment {order.paymentStatus}
          </Tag>
          <span className="block text-[10px] mt-0.5" style={{ color: 'var(--muted)' }}>
            {order.paymentMethod?.replaceAll('_', ' ')}
          </span>
        </div>
      </div>

      <div className="p-3 rounded-lg mb-3 space-y-1.5 border" style={{ background: 'var(--page)', borderColor: 'var(--line)' }}>
        {order.items?.map((it, idx) => (
          <div key={idx} className="flex justify-between items-center text-xs gap-2">
            <span className="font-medium" style={{ color: 'var(--ink)' }}>
              <span className="font-mono font-semibold" style={{ color: 'var(--muted)' }}>{it.quantity}×</span> {it.name}
              {it.specialInstructions && (
                <span className="block text-[11px] font-normal italic" style={{ color: 'var(--warning)' }}>
                  Note: {it.specialInstructions}
                </span>
              )}
            </span>
            <span className="font-mono" style={{ color: 'var(--muted)' }}>₹{it.subtotal}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2" style={{ borderTop: '1px solid var(--line)' }}>
        <div>
          {canCollect && order.paymentStatus === 'pending' && ['cash','pay_at_counter'].includes(order.paymentMethod) && !['cancelled','rejected'].includes(order.status) && (
            <Button
              onClick={() => handleCollectPayment(order._id)}
              className="rounded text-xs font-semibold h-10 touch-target"
            >
              Collect Cash (₹{order.grandTotal})
            </Button>
          )}
        </div>

        <Space size="small" wrap>
          {canChange && order.status === 'pending' && (
            <>
              <Button
                danger
                onClick={() => handleUpdateStatus(order._id, 'rejected')}
                className="rounded text-xs h-10 touch-target"
              >
                Reject
              </Button>
              <Button
                type="primary"
                onClick={() => handleUpdateStatus(order._id, 'accepted')}
                className="rounded text-xs font-semibold h-10 touch-target"
              >
                Accept Order
              </Button>
            </>
          )}

          {canChange && order.status === 'accepted' && (
            <Button
              onClick={() => handleUpdateStatus(order._id, 'preparing')}
              className="rounded text-xs font-medium h-10 touch-target"
            >
              Send to Kitchen
            </Button>
          )}

          {canChange && order.status === 'ready' && !isTakeaway(order) && (
            <Button
              type="primary"
              onClick={() => handleUpdateStatus(order._id, 'served')}
              className="rounded text-xs font-semibold h-10 touch-target"
            >
              Mark Served
            </Button>
          )}

          {canChange && isTakeaway(order) && order.status === 'ready' && (
            <Button
              type="primary"
              disabled={order.paymentStatus !== 'paid'}
              onClick={() => handleUpdateStatus(order._id, 'served')}
              className="rounded text-xs font-semibold h-10 touch-target"
            >
              Mark collected
            </Button>
          )}

          {canChange && order.status === 'served' && order.paymentStatus === 'paid' && (
            <Button
              onClick={() => handleUpdateStatus(order._id, 'completed')}
              className="rounded text-xs font-medium h-10 touch-target"
            >
              Close Order
            </Button>
          )}
        </Space>
      </div>
    </Card>
  );

  const pendingCount = filterOrders('new').length;
  const pickupCount = filterOrders('pickup').length;
  const kitchenActiveCount = kitchenActiveOrders.length;

  if (loading && orders.length === 0) {
    return <InlineSpinner text="Loading front desk orders..." />;
  }

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Front desk</h1>
          <p className="page-subtitle">
            Accept table orders, place takeaway at the counter, collect payment, and hand off pickups.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canCreate && (
            <Button
              type="primary"
              icon={<Plus size={14} strokeWidth={2} aria-hidden />}
              onClick={() => setCounterOpen(true)}
              className="touch-target"
            >
              New counter order
            </Button>
          )}
          <Button
            icon={soundEnabled ? <Volume2 size={14} strokeWidth={2} aria-hidden /> : <VolumeX size={14} strokeWidth={2} aria-hidden />}
            onClick={() => setSoundEnabled(!soundEnabled)}
            aria-pressed={soundEnabled}
            aria-label={soundEnabled ? 'Mute order chime' : 'Enable order chime'}
            className="touch-target"
          >
            {soundEnabled ? 'Chime on' : 'Muted'}
          </Button>
          <Button
            icon={<RotateCw size={14} strokeWidth={2} aria-hidden />}
            onClick={loadLiveOrders}
            loading={loading}
            className="touch-target"
          >
            Refresh
          </Button>
        </div>
      </div>

      {canShift && <CashierShiftPanel />}

      <Card className="panel border-0">
        <Tabs
          defaultActiveKey="new"
          items={[
            {
              key: 'new',
              label: (
                <span className="flex items-center gap-2 text-xs font-medium">
                  <span>Incoming</span>
                  {pendingCount > 0 && (
                    <span
                      className="min-w-5 h-5 px-1 rounded-full text-white font-bold text-[10px] flex items-center justify-center"
                      style={{ background: 'var(--brand)' }}
                      aria-label={`${pendingCount} pending`}
                    >
                      {pendingCount}
                    </span>
                  )}
                </span>
              ),
              children: (
                <div>
                  {filterOrders('new').length === 0 ? (
                    <EmptyState
                      title="No incoming orders"
                      description="New table QR or counter orders appear here in real time."
                      icon={ConciergeBell}
                      retry={loadLiveOrders}
                    />
                  ) : (
                    filterOrders('new').map(renderOrderCard)
                  )}
                </div>
              ),
            },
            {
              key: 'pickup',
              label: (
                <span className="flex items-center gap-2 text-xs font-medium">
                  <span>Takeaway pickup</span>
                  {pickupCount > 0 && (
                    <span
                      className="min-w-5 h-5 px-1 rounded-full text-white font-bold text-[10px] flex items-center justify-center"
                      style={{ background: 'var(--brand)' }}
                    >
                      {pickupCount}
                    </span>
                  )}
                </span>
              ),
              children: (
                <div>
                  {filterOrders('pickup').length === 0 ? (
                    <EmptyState
                      title="No active takeaway"
                      description="Counter orders wait here until collected. Payment and prep stay separate."
                      icon={ConciergeBell}
                      action={canCreate ? () => setCounterOpen(true) : undefined}
                      actionText={canCreate ? 'New counter order' : undefined}
                    />
                  ) : (
                    filterOrders('pickup').map(renderOrderCard)
                  )}
                </div>
              ),
            },
            {
              key: 'active',
              label: <span className="text-xs font-medium">Kitchen active ({kitchenActiveCount})</span>,
              children: (
                <div>
                  {kitchenActiveCount === 0 ? (
                    <EmptyState
                      title="No active preparation"
                      description="Dine-in and takeaway orders with kitchen work appear here until served or collected."
                      icon={Clock}
                    />
                  ) : (
                    kitchenActiveOrders.map(renderOrderCard)
                  )}
                </div>
              ),
            },
            {
              key: 'served',
              label: <span className="text-xs font-medium">Served / collected ({filterOrders('served').length})</span>,
              children: (
                <div>
                  {filterOrders('served').length === 0 ? (
                    <EmptyState title="No served or collected orders" description="Table served and takeaway collected orders appear here." icon={Check} />
                  ) : (
                    filterOrders('served').map(renderOrderCard)
                  )}
                </div>
              ),
            },
            {
              key: 'all',
              label: <span className="text-xs font-medium">All live ({orders.length})</span>,
              children: (
                <div>
                  {orders.length === 0 ? (
                    <EmptyState title="No orders yet" icon={ConciergeBell} retry={loadLiveOrders} />
                  ) : (
                    orders.map(renderOrderCard)
                  )}
                </div>
              ),
            },
          ]}
        />
      </Card>

      <CounterOrderDrawer
        open={counterOpen}
        onClose={() => setCounterOpen(false)}
        onCreated={(order) => {
          setOrders((prev) => [order, ...prev.filter((o) => o._id !== order._id)]);
        }}
      />
    </div>
  );
};

export default ReceptionistDashboard;