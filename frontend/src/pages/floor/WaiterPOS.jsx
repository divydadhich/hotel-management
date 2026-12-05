import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Button, Checkbox, Drawer, Input, Modal, Select, Tag,
} from 'antd';
import { ArrowLeft, Minus, Plus, Send, Search } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import { formatCurrency } from '../../utils/formatters';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `k-${Date.now()}-${Math.random()}`);

export default function WaiterPOS() {
  const { tableId } = useParams();
  const navigate = useNavigate();
  const [bill, setBill] = useState(null);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeCategory, setActiveCategory] = useState(null);
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [choice, setChoice] = useState(null);
  const [sending, setSending] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [note, setNote] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [billRes, catRes, itemRes] = await Promise.all([
        tenantService.getTableBill(tableId),
        tenantService.getCategories(),
        tenantService.getMenuItems(),
      ]);
      setBill(billRes.data);
      const cats = catRes.data?.categories || catRes.data || [];
      setCategories(cats);
      setItems(itemRes.data?.items || itemRes.data || []);
      if (cats[0]) setActiveCategory(cats[0]._id);
      if (!billRes.data?.session) {
        await tenantService.openTableSession(tableId);
        const refreshed = await tenantService.getTableBill(tableId);
        setBill(refreshed.data);
      }
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not open waiter POS');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [tableId]);

  const visibleItems = useMemo(() => {
    let list = items.filter((i) => i.isAvailable !== false);
    if (activeCategory) list = list.filter((i) => String(i.categoryId) === String(activeCategory));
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
        variant,
        extras,
        unitPrice: unit,
        quantity: 1,
        specialInstructions: '',
      }];
    });
    setChoice(null);
    setCartOpen(true);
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

  const sendToKitchen = async () => {
    if (!cart.length) return;
    setSending(true);
    try {
      const payload = {
        tableId,
        paymentMethod: 'pay_at_counter',
        notes: note || undefined,
        idempotencyKey: uuid(),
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
      toast.success(`Round ${order.roundNumber || ''} sent · ${order.orderNumber}`);
      setCart([]);
      setNote('');
      setCartOpen(false);
      const refreshed = await tenantService.getTableBill(tableId);
      setBill(refreshed.data);
    } catch (err) {
      const details = err.response?.data?.details;
      if (details?.unavailable?.length) {
        toast.error(`${details.unavailable.map((u) => u.name).join(', ')} unavailable — cart kept`);
      } else {
        toast.error(err.response?.data?.message || 'Send failed — cart kept');
      }
    } finally {
      setSending(false);
    }
  };

  if (loading) return <InlineSpinner text="Opening table POS..." />;

  return (
    <div className="space-y-4">
      <div className="page-header">
        <div className="min-w-0">
          <Button type="text" icon={<ArrowLeft size={16} />} onClick={() => navigate('/floor')} className="mb-1 px-0">
            Floor
          </Button>
          <h1 className="page-title">Table {bill?.table?.number} · Take order</h1>
          <p className="page-subtitle">
            Existing rounds stay on the bill. Only the cart below is sent as the next kitchen ticket.
          </p>
        </div>
        <Button type="primary" className="touch-target" onClick={() => setCartOpen(true)}>
          Cart ({cart.reduce((s, l) => s + l.quantity, 0)}) · {formatCurrency(cartTotal)}
        </Button>
      </div>

      <section className="panel p-4">
        <h2 className="text-sm font-semibold mb-3" style={{ color: 'var(--ink)' }}>On this bill</h2>
        {!bill?.rounds?.length ? (
          <p className="text-xs" style={{ color: 'var(--muted)' }}>No rounds yet — build a cart and send to kitchen.</p>
        ) : (
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {bill.rounds.map((round) => (
              <div key={round.orderId} className="text-xs flex justify-between gap-2 border-b pb-2" style={{ borderColor: 'var(--line)' }}>
                <span>
                  <Tag>{round.source}</Tag> Round {round.roundNumber} · {round.orderNumber}
                  <span className="block mt-1" style={{ color: 'var(--muted)' }}>
                    {round.items?.filter((i) => i.prepStatus !== 'voided').map((i) => `${i.quantity}× ${i.name}`).join(', ')}
                  </span>
                </span>
                <span className="font-mono">{formatCurrency(round.grandTotal)}</span>
              </div>
            ))}
          </div>
        )}
      </section>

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
        size="large"
      />

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {visibleItems.map((item) => (
          <button
            key={item._id}
            type="button"
            onClick={() => addItem(item)}
            className="panel p-3 text-left touch-target"
          >
            <div className="flex justify-between gap-2">
              <span className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>{item.name}</span>
              <span className="font-mono text-sm">{formatCurrency(item.discountedPrice ?? item.price)}</span>
            </div>
            {item.station === 'barista' && <Tag className="mt-1">Barista</Tag>}
            <p className="text-[11px] mt-1 line-clamp-2" style={{ color: 'var(--muted)' }}>{item.description}</p>
          </button>
        ))}
      </div>

      <Modal
        open={Boolean(choice)}
        title={choice?.item.name}
        onCancel={() => setChoice(null)}
        okText="Add"
        onOk={() => {
          const variant = choice.item.variants?.find((v) => v.name === choice.variant) || null;
          const extras = (choice.item.addons || []).filter((a) => choice.extras.includes(a.name));
          addConfigured(choice.item, variant, extras);
        }}
      >
        {choice?.item.variants?.length > 0 && (
          <label className="block mb-3 text-xs">
            Variant
            <Select
              className="w-full mt-1"
              value={choice.variant}
              onChange={(variant) => setChoice({ ...choice, variant })}
              options={choice.item.variants.map((v) => ({ value: v.name, label: `${v.name} · ${formatCurrency(v.price)}` }))}
            />
          </label>
        )}
        {choice?.item.addons?.length > 0 && (
          <Checkbox.Group
            className="flex flex-col gap-2"
            value={choice.extras}
            onChange={(extras) => setChoice({ ...choice, extras })}
            options={choice.item.addons.map((a) => ({
              value: a.name,
              disabled: a.isRequired,
              label: `${a.name} · ${formatCurrency(a.price)}${a.isRequired ? ' (required)' : ''}`,
            }))}
          />
        )}
      </Modal>

      <Drawer
        title="Unsent cart → kitchen"
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        placement="bottom"
        height="auto"
        extra={(
          <Button type="primary" icon={<Send size={14} />} loading={sending} disabled={!cart.length} onClick={sendToKitchen} className="touch-target">
            Send to kitchen
          </Button>
        )}
      >
        <div className="space-y-3 pb-6">
          {!cart.length && <p className="text-xs" style={{ color: 'var(--muted)' }}>Cart is empty.</p>}
          {cart.map((line) => (
            <div key={line.key} className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold truncate">{line.name}{line.variant ? ` · ${line.variant.name}` : ''}</p>
                <p className="text-[11px]" style={{ color: 'var(--muted)' }}>{formatCurrency(line.unitPrice)} each</p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="small" icon={<Minus size={12} />} onClick={() => setCart((prev) => prev.flatMap((p) => (p.key === line.key ? (p.quantity > 1 ? [{ ...p, quantity: p.quantity - 1 }] : []) : [p])))} />
                <span className="font-mono w-6 text-center">{line.quantity}</span>
                <Button size="small" icon={<Plus size={12} />} onClick={() => setCart((prev) => prev.map((p) => (p.key === line.key ? { ...p, quantity: p.quantity + 1 } : p)))} />
              </div>
            </div>
          ))}
          <Input.TextArea rows={2} placeholder="Round note for kitchen" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex justify-between font-semibold">
            <span>Ticket total</span>
            <span className="font-mono">{formatCurrency(cartTotal)}</span>
          </div>
        </div>
      </Drawer>
    </div>
  );
}
