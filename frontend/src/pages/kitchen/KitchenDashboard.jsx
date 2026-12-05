import { useEffect, useMemo, useState } from 'react';
import { Row, Col, Button, Segmented } from 'antd';
import {
  ChefHat,
  Clock,
  RotateCw,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Coffee,
} from 'lucide-react';
import useSocket from '../../hooks/useSocket';
import tenantService from '../../services/tenant.service';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';

const formatElapsed = (createdAt) => {
  const mins = Math.floor((Date.now() - new Date(createdAt).getTime()) / 60000);
  if (mins < 1) return 'Just now';
  return `${mins}m ago`;
};

const KitchenDashboard = () => {
  const { onEvent, connected } = useSocket();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [station, setStation] = useState('all');

  const loadKitchenOrders = async () => {
    setLoading(true);
    try {
      setOrders(await tenantService.getActiveOrders());
    } catch {
      toast.error('Failed to load kitchen queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadKitchenOrders();
    const interval = setInterval(loadKitchenOrders, 60000);
    return () => clearInterval(interval);
  }, [connected]);

  useEffect(() => {
    const cleanupNew = onEvent('kitchen:new_order', ({ order }) => {
      toast.custom(
        () => (
          <div className="panel p-3.5 flex items-center gap-3 text-xs font-medium">
            <ChefHat size={18} style={{ color: 'var(--warning)' }} />
            <span>
              New ticket: {order.pickupToken || `#${order.orderNumber}`}
              {order.fulfillment === 'takeaway' ? ' · Takeaway' : ` · round ${order.roundNumber || 1}`}
            </span>
          </div>
        ),
        { duration: 8000 }
      );
      setOrders((prev) => [order, ...prev.filter((o) => o._id !== order._id)]);
    });

    const cleanupUpdate = onEvent('kitchen:order_updated', ({ orderId, status, order }) => {
      setOrders((prev) =>
        prev.map((o) => (o._id === orderId ? { ...o, status, ...(order || {}) } : o))
      );
    });

    return () => {
      cleanupNew?.();
      cleanupUpdate?.();
    };
  }, [onEvent]);

  const tickets = useMemo(() => {
    const rows = [];
    for (const order of orders) {
      const lines = (order.items || [])
        .map((item, index) => ({
          ...item,
          lineId: item.lineId || `legacy-${order._id}-${index}`,
          station: item.station || 'kitchen',
          prepStatus: item.prepStatus || (['preparing', 'ready', 'served'].includes(order.status)
            ? order.status === 'preparing' ? 'preparing' : order.status === 'ready' ? 'ready' : order.status === 'served' ? 'served' : 'queued'
            : 'queued'),
        }))
        .filter((item) => item.prepStatus !== 'voided')
        .filter((item) => station === 'all' || item.station === station);
      if (!lines.length) continue;
      rows.push({ order, lines });
    }
    return rows;
  }, [orders, station]);

  const toPrepare = tickets
    .map(({ order, lines }) => ({
      order,
      lines: lines.filter((l) => l.prepStatus === 'queued' || (['pending', 'accepted'].includes(order.status) && l.prepStatus === 'queued')),
    }))
    .filter((t) => t.lines.length);

  const onStove = tickets
    .map(({ order, lines }) => ({ order, lines: lines.filter((l) => l.prepStatus === 'preparing') }))
    .filter((t) => t.lines.length);

  const ready = tickets
    .map(({ order, lines }) => ({ order, lines: lines.filter((l) => l.prepStatus === 'ready') }))
    .filter((t) => t.lines.length);

  const advanceLine = async (orderId, lineId, prepStatus) => {
    try {
      if (String(lineId).startsWith('legacy-')) {
        // Legacy tickets without lineId: fall back to order-level transition
        const map = { preparing: 'preparing', ready: 'ready', served: 'served' };
        await tenantService.updateOrderStatus(orderId, { status: map[prepStatus] });
      } else {
        await tenantService.updateLinePrep(orderId, lineId, { prepStatus });
      }
      toast.success(`Marked ${prepStatus}`);
      loadKitchenOrders();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Update failed');
    }
  };

  const renderTicket = (order, lines, nextStatus, actionLabel) => {
    const elapsedMinutes = Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000);
    const isDelayed = elapsedMinutes >= 20;
    return (
      <div key={`${order._id}-${lines.map((l) => l.lineId).join('-')}`} className="panel p-4 mb-3.5">
        <div className="flex items-start justify-between pb-2.5 mb-3" style={{ borderBottom: '1px solid var(--line)' }}>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono font-bold text-lg" style={{ color: 'var(--ink)' }}>
                {order.pickupToken || order.orderNumber}
              </span>
              <span className="text-xs font-semibold px-2 py-0.5 rounded border" style={{ borderColor: 'var(--line)' }}>
                {order.fulfillment === 'takeaway' || order.source === 'takeaway'
                  ? `Takeaway · ${order.pickupToken || order.orderNumber}`
                  : `Table ${order.table?.number || '—'} · Round ${order.roundNumber || 1}`}
              </span>
            </div>
            <p className="text-[11px] mt-1 font-mono" style={{ color: 'var(--muted)' }}>
              {order.fulfillment === 'takeaway' ? 'takeaway' : (order.source || 'order')}
              {' · '}
              {order.customerName || 'Guest'}
              {order.pickupToken ? ` · ${order.orderNumber}` : ''}
            </p>
          </div>
          <span
            className="inline-flex items-center gap-1 font-mono text-xs px-2 py-0.5 rounded font-semibold"
            style={{
              background: isDelayed ? 'color-mix(in srgb, var(--danger) 12%, transparent)' : 'var(--page)',
              color: isDelayed ? 'var(--danger)' : 'var(--muted)',
            }}
          >
            <Clock size={12} aria-hidden />
            {formatElapsed(order.createdAt)}
          </span>
        </div>

        <div className="space-y-2 mb-4">
          {lines.map((it) => (
            <div key={it.lineId} className="p-2.5 rounded-lg border" style={{ background: 'var(--page)', borderColor: 'var(--line)' }}>
              <div className="flex justify-between items-start gap-2 text-xs font-semibold" style={{ color: 'var(--ink)' }}>
                <span>
                  <span className="font-mono mr-1.5" style={{ color: 'var(--muted)' }}>{it.quantity}×</span>
                  {[it.name, it.variant?.name, ...(it.addons || []).map((x) => x.name)].filter(Boolean).join(' · ')}
                </span>
                <span className="text-[10px] uppercase" style={{ color: 'var(--muted)' }}>{it.station || 'kitchen'}</span>
              </div>
              {it.specialInstructions && (
                <div className="mt-1 pt-1 flex items-start gap-1 text-[11px] font-medium" style={{ borderTop: '1px solid var(--line)', color: 'var(--warning)' }}>
                  <AlertTriangle size={12} className="flex-shrink-0 mt-0.5" aria-hidden />
                  <span>{it.specialInstructions}</span>
                </div>
              )}
              <Button
                type="primary"
                block
                className="mt-2 touch-target h-11"
                onClick={() => advanceLine(order._id, it.lineId, nextStatus)}
              >
                {actionLabel}
              </Button>
            </div>
          ))}
        </div>
      </div>
    );
  };

  if (loading && !orders.length) return <InlineSpinner text="Loading kitchen queue..." />;

  const columnStyle = {
    background: 'var(--page)',
    border: '1px solid var(--line)',
    minHeight: 480,
  };

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Kitchen display</h1>
          <p className="page-subtitle">
            New rounds send only new items. Filter by station; advance each line once.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <Segmented
            value={station}
            onChange={setStation}
            options={[
              { label: 'All', value: 'all' },
              { label: <span className="inline-flex items-center gap-1"><Flame size={12} /> Kitchen</span>, value: 'kitchen' },
              { label: <span className="inline-flex items-center gap-1"><Coffee size={12} /> Barista</span>, value: 'barista' },
            ]}
          />
          <Button icon={<RotateCw size={14} aria-hidden />} onClick={loadKitchenOrders} loading={loading} className="touch-target">
            Refresh
          </Button>
        </div>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} md={8}>
          <div className="p-3.5 rounded-xl" style={columnStyle}>
            <div className="flex items-center gap-1.5 pb-3 mb-3.5 font-bold text-xs uppercase tracking-wider" style={{ borderBottom: '1px solid var(--line)', color: 'var(--ink)' }}>
              <Flame size={14} style={{ color: 'var(--warning)' }} aria-hidden /> To prepare ({toPrepare.length})
            </div>
            {!toPrepare.length ? (
              <EmptyState title="No tickets" description="New rounds appear here." icon={ChefHat} retry={loadKitchenOrders} />
            ) : toPrepare.map(({ order, lines }) => renderTicket(order, lines, 'preparing', 'Start'))}
          </div>
        </Col>
        <Col xs={24} md={8}>
          <div className="p-3.5 rounded-xl" style={columnStyle}>
            <div className="flex items-center gap-1.5 pb-3 mb-3.5 font-bold text-xs uppercase tracking-wider" style={{ borderBottom: '1px solid var(--line)', color: 'var(--ink)' }}>
              <Clock size={14} style={{ color: 'var(--info)' }} aria-hidden /> Preparing ({onStove.length})
            </div>
            {!onStove.length ? (
              <EmptyState title="Clear" description="Lines being prepared appear here." icon={Clock} />
            ) : onStove.map(({ order, lines }) => renderTicket(order, lines, 'ready', 'Mark ready'))}
          </div>
        </Col>
        <Col xs={24} md={8}>
          <div className="p-3.5 rounded-xl" style={columnStyle}>
            <div className="flex items-center gap-1.5 pb-3 mb-3.5 font-bold text-xs uppercase tracking-wider" style={{ borderBottom: '1px solid var(--line)', color: 'var(--ink)' }}>
              <CheckCircle2 size={14} style={{ color: 'var(--success)' }} aria-hidden /> Ready ({ready.length})
            </div>
            {!ready.length ? (
              <EmptyState title="Nothing waiting" description="Ready lines await pickup." icon={CheckCircle2} />
            ) : ready.map(({ order, lines }) => renderTicket(order, lines, 'served', 'Confirm served'))}
          </div>
        </Col>
      </Row>
    </div>
  );
};

export default KitchenDashboard;
