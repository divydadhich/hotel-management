import { useEffect, useState } from 'react';
import { Button, Form, InputNumber, Switch, Table } from 'antd';
import { Users } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import EmptyState from '../../components/common/EmptyState';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import toast from 'react-hot-toast';

export default function RepeatCustomers() {
  const [members, setMembers] = useState([]);
  const [rules, setRules] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      const [m, r] = await Promise.all([
        tenantService.getLoyaltyMembers(),
        tenantService.getLoyaltyRules(),
      ]);
      setMembers(m.data || []);
      setRules(r.data);
      form.setFieldsValue({
        enableLoyalty: r.data?.enableLoyalty !== false,
        loyaltyEarnPointsPerUnit: r.data?.earnPointsPerUnit ?? 1,
        loyaltyRedeemUnitPerPoint: r.data?.redeemUnitPerPoint ?? 0.1,
      });
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load loyalty data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const saveRules = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      const res = await tenantService.updateLoyaltyRules(values);
      setRules(res.data);
      toast.success('Reward rules updated');
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Could not save rules');
    } finally {
      setSaving(false);
    }
  };

  const columns = [
    { title: 'Guest', dataIndex: 'name', key: 'name' },
    { title: 'Phone', dataIndex: 'phone', key: 'phone' },
    { title: 'Visits', dataIndex: 'visitCount', key: 'visitCount', width: 90 },
    {
      title: 'Last visit',
      dataIndex: 'lastVisitAt',
      key: 'lastVisitAt',
      render: (v) => (v ? formatDateTime(v) : '—'),
    },
    {
      title: 'Eligible spend',
      dataIndex: 'eligibleSpend',
      key: 'eligibleSpend',
      render: (v) => formatCurrency(v || 0),
    },
    {
      title: 'Points',
      dataIndex: 'pointsBalance',
      key: 'pointsBalance',
      width: 100,
    },
  ];

  return (
    <section className="space-y-5" aria-label="Repeat customers">
      <div>
        <h1 className="page-title">Repeat Customers</h1>
        <p className="page-subtitle">Enrolled loyalty guests for this restaurant only</p>
      </div>

      <div className="panel p-5 space-y-3">
        <h2 className="text-base font-semibold" style={{ color: 'var(--ink)' }}>Reward rules</h2>
        <p className="text-sm" style={{ color: 'var(--muted)' }}>
          Visible to staff before redemption. Earn on settled eligible spend; redeem through table checkout.
        </p>
        <Form form={form} layout="vertical" className="max-w-xl">
          <Form.Item name="enableLoyalty" label="Loyalty enabled" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item
            name="loyaltyEarnPointsPerUnit"
            label="Points earned per ₹1 spent"
            rules={[{ required: true }]}
          >
            <InputNumber min={0} step={0.1} className="w-full" />
          </Form.Item>
          <Form.Item
            name="loyaltyRedeemUnitPerPoint"
            label="₹ value per redeemed point"
            rules={[{ required: true }]}
          >
            <InputNumber min={0} step={0.01} className="w-full" />
          </Form.Item>
          <Button type="primary" loading={saving} onClick={saveRules}>Save rules</Button>
        </Form>
        {rules && (
          <p className="text-sm" style={{ color: 'var(--muted)' }}>
            Current: earn {rules.earnPointsPerUnit} pt / ₹1 · redeem ₹{rules.redeemUnitPerPoint} / pt
          </p>
        )}
      </div>

      <div className="panel p-0 overflow-hidden">
        <Table
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={members}
          pagination={{ pageSize: 20 }}
          locale={{
            emptyText: (
              <EmptyState
                title="No enrolled guests yet"
                description="Guests opt in separately from booking or ordering."
                icon={Users}
              />
            ),
          }}
        />
      </div>
    </section>
  );
}
