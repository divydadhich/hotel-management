import { useEffect, useMemo, useState } from 'react';
import {
  Button, Checkbox, Drawer, Input, Modal, Radio, Tag,
} from 'antd';
import { Minus, Plus, Search, Send } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import { formatCurrency } from '../../utils/formatters';
import toast from 'react-hot-toast';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random()}`);

export default function CounterOrderDrawer({ open, onClose, onCreated }) {
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [activeCategory, setActiveCategory] = useState(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [choice, setChoice] = useState(null);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('pay_at_counter');
  const [issued, setIssued] = useState(null);
  const [submitKey, setSubmitKey] = useState(uuid());

  const loadMenu = async () => {
    setLoading(true);
    try {
      const [catRes, itemRes] = await Promise.all([
        tenantService.getCategories(),
        tenantService.getMenuItems(),
      ]);
      const cats = catRes.data?.categories || catRes.data || [];
      setCategories(cats);
      setItems(itemRes.data?.items || itemRes.data || []);
      if (cats[0]) setActiveCategory(cats[0]._id);
    } catch {
      toast.error('Could not load menu');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      loadMenu();
      setIssued(null);
      setSubmitKey(uuid());
    }
  }, [open]);

  const visibleItems = useMemo(() => {
    let list = items.filter((i) => i.isAvailable !== false);
    if (activeCategory) list = list.filter((i) => String(i.categoryId?._id || i.categoryId) === String(activeCategory));
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter((i) => i.name.toLowerCase().includes(q) || i.description?.toLowerCase().includes(q));
    }
    return list;
  }, [items, activeCategory, search]);

  const cartTotal = cart.reduce((sum, line) => sum + line.unitPrice * line.quantity, 0);

  const addConfigured = (item, variant, extras) => {
    const unit = (variant?.price ?? item.discountedPrice ?? item.price)
      + extras.reduce((s, x) => s + (x.price || 0), 0);
    const key = JSON.stringify([item._id, variant?.name || '', extras.map((x) => x.name).sort()]);
    setCart((prev) => {
      const hit = prev.find((p) => p.key === key);
      if (hit) return prev.map((p) => (p.key === key ? { ...p, quantity: Math.min(99, p.quantity + 1) } : p));
      return [...prev, {
        key,
        menuItemId: item._id,
        name: item.name,
        station: item.station || 'kitchen',
        variant,
        extras,
        unitPrice: unit,
        quantity: 1,
        specialInstructions: '',
      }];
    });
    setChoice(null);
  };

  const addItem = (item) => {
    if (item.variants?.length || item.addons?.length) {
      setChoice({
        item,
        variant: item.variants?.[0]?.name || null,
        extras: (item.addons || []).filter((a) => a.isRequired).map((a) => a.name),
      });
      return;
    }
    addConfigured(item, null, []);
  };

  const submit = async () => {
    if (!cart.length) return;
    setSending(true);
    try {
      const payload = {
        fulfillment: 'takeaway',
        paymentMethod,
        customerName: customerName.trim() || undefined,
        notes: note || undefined,
        idempotencyKey: submitKey,
        items: cart.map((line) => ({
          menuItemId: line.menuItemId,
          quantity: line.quantity,
          variant: line.variant ? { name: line.variant.name } : null,
          addons: (line.extras || []).map((x) => ({ name: x.name })),
          specialInstructions: line.specialInstructions || undefined,
        })),
      };
      const res = await tenantService.placeStaffOrder(payload);
      const order = res.data?.order;
      setIssued(order);
      setCart([]);
      setNote('');
      setCustomerName('');
      setSubmitKey(uuid());
      onCreated?.(order);
      toast.success(`Takeaway ${order.pickupToken} created`);
    } catch (err) {
      const details = err.response?.data?.details;
      if (details?.unavailable?.length) {
        toast.error(`${details.unavailable.map((u) => u.name).join(', ')} unavailable — cart kept`);
      } else {
        toast.error(err.response?.data?.message || 'Could not place counter order — cart kept');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Drawer
        title="New counter order"
        placement="right"
        width={Math.min(480, typeof window !== 'undefined' ? window.innerWidth : 480)}
        open={open}
        onClose={() => {
          if (!sending) onClose?.();
        }}
        destroyOnClose={false}
      >
        {issued ? (
          <div className="space-y-4">
            <div className="panel p-5 text-center">
              <p className="text-xs uppercase tracking-wide mb-2" style={{ color: 'var(--muted)' }}>Pickup token</p>
              <p className="font-mono text-4xl font-bold" style={{ color: 'var(--brand)' }}>{issued.pickupToken}</p>
              <p className="text-xs mt-2" style={{ color: 'var(--muted)' }}>
                {issued.orderNumber} · Takeaway · {formatCurrency(issued.grandTotal)}
              </p>
              <Tag className="mt-3">Payment {issued.paymentStatus}</Tag>
            </div>
            <ul className="text-xs space-y-1" style={{ color: 'var(--muted)' }}>
              {(issued.items || []).map((i) => (
                <li key={i.lineId || i.name}>{i.quantity}× {i.name} · {i.station || 'kitchen'}</li>
              ))}
            </ul>
            <Button type="primary" block className="touch-target" onClick={() => { setIssued(null); onClose?.(); }}>
              Done
            </Button>
            <Button block className="touch-target" onClick={() => setIssued(null)}>
              New counter order
            </Button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-xs" style={{ color: 'var(--muted)' }}>
              Walk-in takeaway — no table or QR required. Prices are confirmed on the server.
            </p>
            <Input
              placeholder="Customer name (optional)"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
            <div className="flex gap-2 overflow-x-auto no-scrollbar">
              {categories.map((cat) => (
                <button
                  key={cat._id}
                  type="button"
                  onClick={() => setActiveCategory(cat._id)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold flex-shrink-0"
                  style={{
                    background: String(activeCategory) === String(cat._id) ? 'var(--brand)' : 'var(--surface)',
                    color: String(activeCategory) === String(cat._id) ? '#fff' : 'var(--ink)',
                    border: '1px solid var(--line)',
                  }}
                >
                  {cat.name}
                </button>
              ))}
            </div>
            <Input
              allowClear
              prefix={<Search size={14} aria-hidden />}
              placeholder="Search dishes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              disabled={loading}
            />
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {visibleItems.map((item) => (
                <button
                  key={item._id}
                  type="button"
                  onClick={() => addItem(item)}
                  className="w-full panel p-3 text-left touch-target"
                >
                  <div className="flex justify-between gap-2">
                    <span className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>{item.name}</span>
                    <span className="font-mono text-sm">{formatCurrency(item.discountedPrice ?? item.price)}</span>
                  </div>
                  <div className="mt-1 flex gap-1">
                    <Tag>{item.station === 'barista' ? 'Barista' : 'Kitchen'}</Tag>
                  </div>
                </button>
              ))}
            </div>

            <div className="panel p-3 space-y-2">
              <h3 className="text-xs font-semibold">Cart · Takeaway</h3>
              {!cart.length && <p className="text-xs" style={{ color: 'var(--muted)' }}>Add dishes to submit.</p>}
              {cart.map((line) => (
                <div key={line.key} className="flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium">{line.quantity}× {line.name}</span>
                    <span className="block" style={{ color: 'var(--muted)' }}>{line.station}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button size="small" icon={<Minus size={12} />} onClick={() => setCart((prev) => prev.flatMap((p) => {
                      if (p.key !== line.key) return [p];
                      if (p.quantity <= 1) return [];
                      return [{ ...p, quantity: p.quantity - 1 }];
                    }))} />
                    <Button size="small" icon={<Plus size={12} />} onClick={() => setCart((prev) => prev.map((p) => (p.key === line.key ? { ...p, quantity: Math.min(99, p.quantity + 1) } : p)))} />
                  </div>
                </div>
              ))}
              <Input.TextArea
                rows={2}
                placeholder="Prep notes (optional)"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div>
                <p className="text-xs mb-1" style={{ color: 'var(--muted)' }}>Payment method</p>
                <Radio.Group value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                  <Radio value="pay_at_counter">Pay at counter</Radio>
                  <Radio value="cash">Cash</Radio>
                </Radio.Group>
              </div>
              <div className="flex justify-between text-sm font-semibold">
                <span>Estimate</span>
                <span className="font-mono">{formatCurrency(cartTotal)}</span>
              </div>
              <Button
                type="primary"
                block
                icon={<Send size={14} />}
                loading={sending}
                disabled={!cart.length}
                className="touch-target h-11"
                onClick={submit}
              >
                Submit takeaway order
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <Modal
        title={choice?.item?.name}
        open={Boolean(choice)}
        onCancel={() => setChoice(null)}
        onOk={() => {
          const item = choice.item;
          const variant = item.variants?.find((v) => v.name === choice.variant) || null;
          const extras = (item.addons || []).filter((a) => choice.extras.includes(a.name));
          const missing = (item.addons || []).filter((a) => a.isRequired && !choice.extras.includes(a.name));
          if (missing.length) return toast.error(`Select ${missing.map((m) => m.name).join(', ')}`);
          addConfigured(item, variant, extras);
        }}
        okText="Add to cart"
      >
        {choice?.item?.variants?.length > 0 && (
          <div className="mb-3">
            <p className="text-xs mb-1">Variant</p>
            <Radio.Group
              value={choice.variant}
              onChange={(e) => setChoice((c) => ({ ...c, variant: e.target.value }))}
            >
              {choice.item.variants.map((v) => (
                <Radio key={v.name} value={v.name}>{v.name} · {formatCurrency(v.price)}</Radio>
              ))}
            </Radio.Group>
          </div>
        )}
        {choice?.item?.addons?.length > 0 && (
          <Checkbox.Group
            value={choice.extras}
            onChange={(vals) => setChoice((c) => ({ ...c, extras: vals }))}
            options={(choice.item.addons || []).map((a) => ({
              label: `${a.name}${a.isRequired ? ' (required)' : ''} · ${formatCurrency(a.price)}`,
              value: a.name,
            }))}
          />
        )}
      </Modal>
    </>
  );
}
