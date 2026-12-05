import { useEffect, useMemo, useState } from 'react';
import {
  Button, DatePicker, Form, Input, InputNumber, Modal, Select, Space, Switch, Table, Tabs, Tag,
} from 'antd';
import { Package, Plus, RotateCw, Trash2 } from 'lucide-react';
import dayjs from 'dayjs';
import tenantService from '../../services/tenant.service';
import { formatCurrency } from '../../utils/formatters';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `inv-${Date.now()}-${Math.random()}`);

const InventoryManagement = () => {
  const [loading, setLoading] = useState(true);
  const [items, setItems] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [foodCost, setFoodCost] = useState(null);
  const [lastImpact, setLastImpact] = useState([]);
  const [purchaseOpen, setPurchaseOpen] = useState(false);
  const [wastageOpen, setWastageOpen] = useState(false);
  const [itemOpen, setItemOpen] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [menuItems, setMenuItems] = useState([]);
  const [purchaseForm] = Form.useForm();
  const [wastageForm] = Form.useForm();
  const [itemForm] = Form.useForm();
  const [supplierForm] = Form.useForm();
  const [recipeForm] = Form.useForm();
  const [purchaseKey, setPurchaseKey] = useState(uuid());
  const [wastageKey, setWastageKey] = useState(uuid());
  const [busy, setBusy] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [itemRes, supplierRes, txnRes, costRes] = await Promise.all([
        tenantService.getInventoryItems({ limit: 100 }),
        tenantService.getSuppliers(),
        tenantService.getStockTransactions({ limit: 40 }),
        tenantService.getFoodCostAnalysis(),
      ]);
      setItems(itemRes.data || []);
      setSuppliers(supplierRes.data || supplierRes.data?.suppliers || []);
      setTransactions(txnRes.data || []);
      setFoodCost(costRes.data || null);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load inventory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const itemOptions = useMemo(
    () => items.map((i) => ({ value: i._id, label: `${i.name} (${i.currentStock} ${i.unit})`, unit: i.unit })),
    [items]
  );

  const savePurchase = async () => {
    try {
      const values = await purchaseForm.validateFields();
      setBusy(true);
      const res = await tenantService.recordPurchase({
        supplierId: values.supplierId,
        purchaseDate: values.purchaseDate.toISOString(),
        invoiceNumber: values.invoiceNumber || undefined,
        idempotencyKey: purchaseKey,
        lines: values.lines.map((l) => ({
          inventoryItemId: l.inventoryItemId,
          quantity: l.quantity,
          unit: l.unit,
          lineCost: l.lineCost,
        })),
      });
      const purchase = res.data?.purchase;
      setLastImpact(purchase?.marginImpact || []);
      toast.success(`Purchase saved · ${formatCurrency(purchase?.totalCost || 0)}`);
      setPurchaseOpen(false);
      purchaseForm.resetFields();
      setPurchaseKey(uuid());
      await load();
    } catch (err) {
      if (err?.errorFields) return;
      toast.error(err.response?.data?.message || 'Purchase failed');
    } finally {
      setBusy(false);
    }
  };

  const saveWastage = async () => {
    try {
      const values = await wastageForm.validateFields();
      setBusy(true);
      const res = await tenantService.recordWastage({
        inventoryItemId: values.inventoryItemId,
        quantity: values.quantity,
        unit: values.unit,
        reason: values.reason,
        idempotencyKey: wastageKey,
      });
      toast.success(`Wastage recorded · value lost ${formatCurrency(res.data?.valueLost || 0)}`);
      setWastageOpen(false);
      wastageForm.resetFields();
      setWastageKey(uuid());
      await load();
    } catch (err) {
      if (err?.errorFields) return;
      toast.error(err.response?.data?.message || 'Wastage failed');
    } finally {
      setBusy(false);
    }
  };

  const saveItem = async () => {
    try {
      const values = await itemForm.validateFields();
      setBusy(true);
      await tenantService.createInventoryItem(values);
      toast.success('Ingredient added');
      setItemOpen(false);
      itemForm.resetFields();
      await load();
    } catch (err) {
      if (err?.errorFields) return;
      toast.error(err.response?.data?.message || 'Could not create ingredient');
    } finally {
      setBusy(false);
    }
  };

  const saveSupplier = async () => {
    try {
      const values = await supplierForm.validateFields();
      setBusy(true);
      await tenantService.createSupplier(values);
      toast.success('Supplier added');
      setSupplierOpen(false);
      supplierForm.resetFields();
      await load();
    } catch (err) {
      if (err?.errorFields) return;
      toast.error(err.response?.data?.message || 'Could not create supplier');
    } finally {
      setBusy(false);
    }
  };

  const openRecipeEditor = async () => {
    try {
      const menuRes = await tenantService.getMenuItems();
      setMenuItems(menuRes.data?.items || menuRes.data || []);
      recipeForm.resetFields();
      recipeForm.setFieldsValue({ servings: 1, autoDeductOnOrder: true, ingredients: [{}] });
      setRecipeOpen(true);
    } catch {
      toast.error('Could not load menu dishes');
    }
  };

  const saveRecipe = async () => {
    try {
      const values = await recipeForm.validateFields();
      setBusy(true);
      await tenantService.upsertRecipe({
        menuItemId: values.menuItemId,
        servings: values.servings,
        autoDeductOnOrder: values.autoDeductOnOrder,
        ingredients: values.ingredients.map((ing) => ({
          inventoryItemId: ing.inventoryItemId,
          quantity: ing.quantity,
          unit: ing.unit,
        })),
      });
      toast.success('Recipe saved');
      setRecipeOpen(false);
      await load();
    } catch (err) {
      if (err?.errorFields) return;
      toast.error(err.response?.data?.message || 'Could not save recipe');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !items.length) return <InlineSpinner text="Loading inventory..." />;

  const stockColumns = [
    {
      title: 'Ingredient',
      dataIndex: 'name',
      render: (name, row) => (
        <div>
          <div className="font-semibold text-xs" style={{ color: 'var(--ink)' }}>{name}</div>
          <div className="text-[11px]" style={{ color: 'var(--muted)' }}>{row.sku || row.unit}</div>
        </div>
      ),
    },
    {
      title: 'Stock',
      key: 'stock',
      render: (_, row) => (
        <span className="font-mono text-xs">
          {row.currentStock} {row.unit}
          {row.currentStock <= row.minimumStock && <Tag color="warning" className="ml-2">Low</Tag>}
        </span>
      ),
    },
    {
      title: 'Avg cost / unit',
      dataIndex: 'averageCost',
      render: (v) => <span className="font-mono text-xs">{formatCurrency(v || 0)}</span>,
    },
    {
      title: 'Stock value',
      key: 'value',
      render: (_, row) => (
        <span className="font-mono text-xs">{formatCurrency((row.currentStock || 0) * (row.averageCost || 0))}</span>
      ),
    },
  ];

  const foodColumns = [
    {
      title: 'Dish',
      dataIndex: 'menuItemName',
      render: (name, row) => (
        <div>
          <div className="font-semibold text-xs">{name}</div>
          {!row.complete && (
            <div className="text-[11px]" style={{ color: 'var(--warning)' }}>
              Incomplete: {(row.flags || []).join(', ')}
            </div>
          )}
        </div>
      ),
    },
    {
      title: 'Selling (ex tax)',
      dataIndex: 'sellingPrice',
      render: (v) => <span className="font-mono text-xs">{formatCurrency(v || 0)}</span>,
    },
    {
      title: 'Ingredient cost / serving',
      dataIndex: 'costPerServing',
      render: (v, row) => (
        <span className="font-mono text-xs">{row.complete ? formatCurrency(v) : '—'}</span>
      ),
    },
    {
      title: 'Gross margin',
      key: 'margin',
      render: (_, row) => (
        row.complete ? (
          <span className="font-mono text-xs">
            {formatCurrency(row.grossProfit)} ({row.marginPercent}%)
          </span>
        ) : <span className="text-xs" style={{ color: 'var(--muted)' }}>Not shown</span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Inventory & food cost</h1>
          <p className="page-subtitle">
            Record supplier deliveries and wastage on the same stock balance used by kitchen deductions. Selling prices stay on the Digital Menu.
          </p>
        </div>
        <Space wrap>
          <Button icon={<RotateCw size={14} />} onClick={load} loading={loading} className="touch-target">Refresh</Button>
          <Button onClick={() => setSupplierOpen(true)} className="touch-target">Add supplier</Button>
          <Button onClick={() => setItemOpen(true)} className="touch-target">Add ingredient</Button>
          <Button onClick={openRecipeEditor} className="touch-target">Edit recipe</Button>
          <Button onClick={() => setWastageOpen(true)} className="touch-target">Record wastage</Button>
          <Button type="primary" icon={<Plus size={14} />} onClick={() => {
            purchaseForm.resetFields();
            purchaseForm.setFieldsValue({
              purchaseDate: dayjs(),
              lines: [{ unit: 'l' }],
            });
            setPurchaseKey(uuid());
            setPurchaseOpen(true);
          }} className="touch-target">
            Record purchase
          </Button>
        </Space>
      </div>

      {lastImpact.length > 0 && (
        <section className="panel p-4">
          <h2 className="text-sm font-semibold mb-2">Margin impact from last purchase</h2>
          <ul className="text-xs space-y-1" style={{ color: 'var(--muted)' }}>
            {lastImpact.map((row) => (
              <li key={String(row.menuItemId)}>
                {row.menuItemName}: cost {formatCurrency(row.costPerServingBefore)} → {formatCurrency(row.costPerServingAfter)}
                {' · '}margin change {formatCurrency(row.marginChange)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="panel p-2">
        <Tabs
          items={[
            {
              key: 'stock',
              label: `Stock (${items.length})`,
              children: (
                <Table
                  rowKey="_id"
                  size="middle"
                  columns={stockColumns}
                  dataSource={items}
                  pagination={{ pageSize: 12 }}
                  locale={{ emptyText: <EmptyState title="No ingredients" description="Add milk, spices, and other stock items first." icon={Package} action={() => setItemOpen(true)} actionText="Add ingredient" /> }}
                />
              ),
            },
            {
              key: 'food',
              label: 'Dish costs & margins',
              children: (
                <div className="space-y-3">
                  <p className="text-xs" style={{ color: 'var(--muted)' }}>
                    Complete recipes only. Incomplete rows (missing recipe, ingredient, or cost) never show a margin.
                    {foodCost?.summary ? ` · ${foodCost.summary.completeRecipes || 0} complete · ${foodCost.summary.dishesWithoutRecipe || 0} dishes without recipe` : ''}
                  </p>
                  <Table
                    rowKey="menuItemId"
                    size="middle"
                    columns={foodColumns}
                    dataSource={foodCost?.items || []}
                    pagination={{ pageSize: 12 }}
                    locale={{ emptyText: <EmptyState title="No recipe costs yet" description="Link dishes to ingredients with Edit recipe." icon={Package} action={openRecipeEditor} actionText="Edit recipe" /> }}
                  />
                  {(foodCost?.missingRecipes || []).length > 0 && (
                    <div className="text-xs" style={{ color: 'var(--warning)' }}>
                      Missing recipes: {foodCost.missingRecipes.map((m) => m.menuItemName).join(', ')}
                    </div>
                  )}
                </div>
              ),
            },
            {
              key: 'ledger',
              label: 'Stock movements',
              children: (
                <Table
                  rowKey="_id"
                  size="middle"
                  dataSource={transactions}
                  pagination={{ pageSize: 15 }}
                  columns={[
                    {
                      title: 'When',
                      dataIndex: 'createdAt',
                      render: (v) => <span className="text-xs font-mono">{dayjs(v).format('DD MMM HH:mm')}</span>,
                    },
                    {
                      title: 'Type',
                      dataIndex: 'type',
                      render: (t) => <Tag className="text-[10px] uppercase">{t}</Tag>,
                    },
                    {
                      title: 'Item',
                      dataIndex: ['inventoryItemId', 'name'],
                      render: (name, row) => <span className="text-xs">{name || row.inventoryItemId}</span>,
                    },
                    {
                      title: 'Qty',
                      dataIndex: 'quantity',
                      render: (q, row) => <span className="font-mono text-xs">{q} {row.inventoryItemId?.unit || ''}</span>,
                    },
                    {
                      title: 'Value',
                      dataIndex: 'totalCost',
                      render: (v) => <span className="font-mono text-xs">{formatCurrency(v || 0)}</span>,
                    },
                    {
                      title: 'Reason',
                      dataIndex: 'reason',
                      render: (r) => <span className="text-xs" style={{ color: 'var(--muted)' }}>{r || '—'}</span>,
                    },
                  ]}
                />
              ),
            },
          ]}
        />
      </div>

      <Modal
        title="Record supplier purchase"
        open={purchaseOpen}
        onCancel={() => setPurchaseOpen(false)}
        onOk={savePurchase}
        okText="Save purchase"
        confirmLoading={busy}
        width={720}
        destroyOnClose
      >
        <Form form={purchaseForm} layout="vertical" className="mt-2">
          <Form.Item name="supplierId" label="Supplier" rules={[{ required: true }]}>
            <Select options={suppliers.map((s) => ({ value: s._id, label: s.name }))} placeholder="Select supplier" />
          </Form.Item>
          <Form.Item name="purchaseDate" label="Purchase date" rules={[{ required: true }]}>
            <DatePicker className="w-full" />
          </Form.Item>
          <Form.Item name="invoiceNumber" label="Invoice number (optional)">
            <Input />
          </Form.Item>
          <Form.List name="lines">
            {(fields, { add, remove }) => (
              <div className="space-y-3">
                {fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-12 gap-2 items-end">
                    <Form.Item
                      className="col-span-5 mb-0"
                      name={[field.name, 'inventoryItemId']}
                      label="Ingredient"
                      rules={[{ required: true }]}
                    >
                      <Select
                        options={itemOptions}
                        onChange={(value) => {
                          const hit = items.find((i) => i._id === value);
                          if (hit) {
                            const lines = purchaseForm.getFieldValue('lines') || [];
                            lines[field.name] = { ...lines[field.name], unit: hit.unit };
                            purchaseForm.setFieldsValue({ lines });
                          }
                        }}
                      />
                    </Form.Item>
                    <Form.Item className="col-span-2 mb-0" name={[field.name, 'quantity']} label="Qty" rules={[{ required: true }]}>
                      <InputNumber min={0.001} className="w-full" />
                    </Form.Item>
                    <Form.Item className="col-span-2 mb-0" name={[field.name, 'unit']} label="Unit" rules={[{ required: true }]}>
                      <Select options={['l', 'ml', 'kg', 'g', 'mg', 'pcs'].map((u) => ({ value: u, label: u }))} />
                    </Form.Item>
                    <Form.Item className="col-span-2 mb-0" name={[field.name, 'lineCost']} label="Line cost ₹" rules={[{ required: true }]}>
                      <InputNumber min={0} className="w-full" />
                    </Form.Item>
                    <Button className="col-span-1" icon={<Trash2 size={14} />} onClick={() => remove(field.name)} disabled={fields.length === 1} />
                  </div>
                ))}
                <Button type="dashed" onClick={() => add({ unit: 'l' })} block>Add line</Button>
              </div>
            )}
          </Form.List>
        </Form>
      </Modal>

      <Modal
        title="Record wastage"
        open={wastageOpen}
        onCancel={() => setWastageOpen(false)}
        onOk={saveWastage}
        okText="Save wastage"
        confirmLoading={busy}
        destroyOnClose
      >
        <Form form={wastageForm} layout="vertical" className="mt-2">
          <Form.Item name="inventoryItemId" label="Ingredient" rules={[{ required: true }]}>
            <Select
              options={itemOptions}
              onChange={(value) => {
                const hit = items.find((i) => i._id === value);
                if (hit) wastageForm.setFieldsValue({ unit: hit.unit });
              }}
            />
          </Form.Item>
          <Form.Item name="quantity" label="Quantity wasted" rules={[{ required: true }]}>
            <InputNumber min={0.001} className="w-full" />
          </Form.Item>
          <Form.Item name="unit" label="Unit" rules={[{ required: true }]}>
            <Select options={['l', 'ml', 'kg', 'g', 'mg', 'pcs'].map((u) => ({ value: u, label: u }))} />
          </Form.Item>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, min: 3 }]}>
            <Input.TextArea rows={3} placeholder="e.g. Spoiled after power cut" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal title="Add ingredient" open={itemOpen} onCancel={() => setItemOpen(false)} onOk={saveItem} confirmLoading={busy} destroyOnClose>
        <Form form={itemForm} layout="vertical" className="mt-2" initialValues={{ unit: 'l', currentStock: 0, purchaseCost: 0, minimumStock: 0 }}>
          <Form.Item name="name" label="Name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="unit" label="Stock unit" rules={[{ required: true }]}>
            <Select options={['l', 'ml', 'kg', 'g', 'pcs', 'packet'].map((u) => ({ value: u, label: u }))} />
          </Form.Item>
          <Form.Item name="currentStock" label="Opening stock"><InputNumber min={0} className="w-full" /></Form.Item>
          <Form.Item name="purchaseCost" label="Opening unit cost ₹"><InputNumber min={0} className="w-full" /></Form.Item>
          <Form.Item name="minimumStock" label="Minimum stock"><InputNumber min={0} className="w-full" /></Form.Item>
        </Form>
      </Modal>

      <Modal title="Add supplier" open={supplierOpen} onCancel={() => setSupplierOpen(false)} onOk={saveSupplier} confirmLoading={busy} destroyOnClose>
        <Form form={supplierForm} layout="vertical" className="mt-2">
          <Form.Item name="name" label="Supplier name" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="phone" label="Phone"><Input /></Form.Item>
          <Form.Item name="email" label="Email"><Input /></Form.Item>
        </Form>
      </Modal>

      <Modal title="Edit recipe" open={recipeOpen} onCancel={() => setRecipeOpen(false)} onOk={saveRecipe} confirmLoading={busy} width={680} destroyOnClose>
        <Form form={recipeForm} layout="vertical" className="mt-2">
          <Form.Item name="menuItemId" label="Dish" rules={[{ required: true }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={menuItems.map((m) => ({ value: m._id, label: m.name }))}
            />
          </Form.Item>
          <Form.Item name="servings" label="Servings per recipe batch" rules={[{ required: true }]}>
            <InputNumber min={1} className="w-full" />
          </Form.Item>
          <Form.Item name="autoDeductOnOrder" label="Deduct stock when preparation starts" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.List name="ingredients">
            {(fields, { add, remove }) => (
              <div className="space-y-2">
                {fields.map((field) => (
                  <div key={field.key} className="grid grid-cols-12 gap-2 items-end">
                    <Form.Item className="col-span-5 mb-0" name={[field.name, 'inventoryItemId']} label="Ingredient" rules={[{ required: true }]}>
                      <Select
                        options={itemOptions}
                        onChange={(value) => {
                          const hit = items.find((i) => i._id === value);
                          if (hit) {
                            const ingredients = recipeForm.getFieldValue('ingredients') || [];
                            ingredients[field.name] = { ...ingredients[field.name], unit: hit.unit };
                            recipeForm.setFieldsValue({ ingredients });
                          }
                        }}
                      />
                    </Form.Item>
                    <Form.Item className="col-span-3 mb-0" name={[field.name, 'quantity']} label="Qty / batch" rules={[{ required: true }]}>
                      <InputNumber min={0.001} className="w-full" />
                    </Form.Item>
                    <Form.Item className="col-span-3 mb-0" name={[field.name, 'unit']} label="Unit" rules={[{ required: true }]}>
                      <Select options={['l', 'ml', 'kg', 'g', 'mg', 'pcs'].map((u) => ({ value: u, label: u }))} />
                    </Form.Item>
                    <Button className="col-span-1" icon={<Trash2 size={14} />} onClick={() => remove(field.name)} disabled={fields.length === 1} />
                  </div>
                ))}
                <Button type="dashed" onClick={() => add()} block>Add ingredient</Button>
              </div>
            )}
          </Form.List>
        </Form>
      </Modal>
    </div>
  );
};

export default InventoryManagement;
