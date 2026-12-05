import { useEffect, useState } from 'react';
import { Button, DatePicker, Drawer, Select, Space, Table, Tag } from 'antd';
import { ClipboardList, RotateCw } from 'lucide-react';
import dayjs from 'dayjs';
import tenantService from '../../services/tenant.service';
import { formatCurrency, formatDateTime } from '../../utils/formatters';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';

export default function ShiftReports() {
  const [loading, setLoading] = useState(true);
  const [shifts, setShifts] = useState([]);
  const [cashiers, setCashiers] = useState([]);
  const [businessDate, setBusinessDate] = useState(dayjs());
  const [cashierId, setCashierId] = useState(undefined);
  const [report, setReport] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [listRes, cashierRes] = await Promise.all([
        tenantService.listShifts({
          businessDate: businessDate ? businessDate.format('YYYY-MM-DD') : undefined,
          cashierId: cashierId || undefined,
          limit: 50,
        }),
        tenantService.listShiftCashiers(),
      ]);
      setShifts(listRes.data || []);
      setCashiers(cashierRes.data?.cashiers || []);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not load shift reports');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [businessDate, cashierId]);

  const openReport = async (id) => {
    try {
      const res = await tenantService.getShiftReport(id);
      setReport(res.data);
      setDrawerOpen(true);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not open shift report');
    }
  };

  if (loading && !shifts.length) return <InlineSpinner text="Loading shift reports..." />;

  const columns = [
    {
      title: 'Cashier',
      dataIndex: ['cashier', 'name'],
      render: (name, row) => <span className="text-xs font-semibold">{name || row.cashierId}</span>,
    },
    {
      title: 'Business date',
      dataIndex: 'businessDate',
      render: (v) => <span className="font-mono text-xs">{v}</span>,
    },
    {
      title: 'Status',
      dataIndex: 'status',
      render: (s) => <Tag>{s}</Tag>,
    },
    {
      title: 'Opened',
      dataIndex: 'openedAt',
      render: (v) => <span className="text-xs">{formatDateTime(v)}</span>,
    },
    {
      title: 'Closed',
      dataIndex: 'closedAt',
      render: (v) => <span className="text-xs">{v ? formatDateTime(v) : '—'}</span>,
    },
    {
      title: 'Variance',
      key: 'variance',
      render: (_, row) => {
        if (row.status !== 'closed') return <span className="text-xs" style={{ color: 'var(--muted)' }}>—</span>;
        if (row.variance === 'short') return <Tag color="error">Short {formatCurrency(Math.abs(row.difference || 0))}</Tag>;
        if (row.variance === 'over') return <Tag color="warning">Over {formatCurrency(Math.abs(row.difference || 0))}</Tag>;
        return <Tag color="success">Balanced</Tag>;
      },
    },
    {
      title: '',
      key: 'actions',
      render: (_, row) => (
        <Button size="small" onClick={() => openReport(row._id)}>Open report</Button>
      ),
    },
  ];

  const shift = report?.shift;

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Shift Reports</h1>
          <p className="page-subtitle">
            Cash drawer opens and closes, collections by method, refunds, discounts, and outstanding bills frozen at close.
          </p>
        </div>
        <Button icon={<RotateCw size={14} />} onClick={load} loading={loading} className="touch-target">Refresh</Button>
      </div>

      <section className="panel p-4">
        <Space wrap className="mb-4">
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--muted)' }}>Business date</div>
            <DatePicker value={businessDate} onChange={setBusinessDate} allowClear />
          </div>
          <div>
            <div className="text-xs mb-1" style={{ color: 'var(--muted)' }}>Cashier</div>
            <Select
              allowClear
              placeholder="All cashiers"
              className="min-w-48"
              value={cashierId}
              onChange={setCashierId}
              options={cashiers.map((c) => ({ value: c._id, label: `${c.name} (${c.role})` }))}
            />
          </div>
        </Space>

        <Table
          rowKey="_id"
          size="middle"
          loading={loading}
          columns={columns}
          dataSource={shifts}
          pagination={false}
          locale={{
            emptyText: (
              <EmptyState
                title="No shifts for this filter"
                description="Open and close a cashier shift from Front Desk Orders to populate reports."
                icon={ClipboardList}
              />
            ),
          }}
        />
      </section>

      <Drawer
        title={shift ? `Shift · ${shift.cashier?.name || 'Cashier'}` : 'Shift report'}
        width={Math.min(560, typeof window !== 'undefined' ? window.innerWidth : 560)}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
      >
        {shift && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div><span style={{ color: 'var(--muted)' }}>Status</span><div className="font-semibold capitalize">{shift.status}</div></div>
              <div><span style={{ color: 'var(--muted)' }}>Business date</span><div className="font-mono">{shift.businessDate}</div></div>
              <div><span style={{ color: 'var(--muted)' }}>Opened</span><div>{formatDateTime(shift.openedAt)}</div></div>
              <div><span style={{ color: 'var(--muted)' }}>Closed</span><div>{shift.closedAt ? formatDateTime(shift.closedAt) : '—'}</div></div>
            </div>

            <section className="panel p-3 space-y-1">
              <h3 className="font-semibold text-sm mb-2">Cash drawer</h3>
              <div className="flex justify-between"><span>Opening cash</span><span className="font-mono">{formatCurrency(shift.openingCash)}</span></div>
              <div className="flex justify-between"><span>Expected cash</span><span className="font-mono">{formatCurrency(shift.expectedCash)}</span></div>
              <div className="flex justify-between"><span>Counted cash</span><span className="font-mono">{formatCurrency(shift.countedCash ?? 0)}</span></div>
              <div className="flex justify-between font-semibold">
                <span>Result</span>
                <span>{shift.varianceLabel || '—'}</span>
              </div>
            </section>

            <section className="panel p-3 space-y-1">
              <h3 className="font-semibold text-sm mb-2">Collections by method</h3>
              <div className="flex justify-between"><span>Cash</span><span className="font-mono">{formatCurrency(report.collectionsByMethod?.cash || 0)}</span></div>
              <div className="flex justify-between"><span>UPI</span><span className="font-mono">{formatCurrency(report.collectionsByMethod?.upi || 0)}</span></div>
              <div className="flex justify-between"><span>Digital / online</span><span className="font-mono">{formatCurrency(report.collectionsByMethod?.digital || 0)}</span></div>
              <div className="flex justify-between"><span>Cash refunds</span><span className="font-mono">{formatCurrency(report.refundsByMethod?.cash || 0)}</span></div>
              <div className="flex justify-between"><span>Discounts</span><span className="font-mono">{formatCurrency(report.discounts || 0)}</span></div>
            </section>

            <section className="panel p-3 space-y-2">
              <h3 className="font-semibold text-sm">Outstanding at close · {formatCurrency(report.outstandingTotal || 0)}</h3>
              {(report.outstanding || []).length === 0 && (
                <p style={{ color: 'var(--muted)' }}>None</p>
              )}
              {(report.outstanding || []).map((row) => (
                <div key={String(row.referenceId)} className="flex justify-between gap-2">
                  <span>{row.label}</span>
                  <span className="font-mono">{formatCurrency(row.balance)}</span>
                </div>
              ))}
            </section>

            <section className="panel p-3 space-y-2">
              <h3 className="font-semibold text-sm mb-1">Payment references</h3>
              {(report.payments || []).length === 0 && <p style={{ color: 'var(--muted)' }}>No payments on this shift</p>}
              {(report.payments || []).map((p) => (
                <div key={String(p.paymentId)} className="flex justify-between gap-2 border-b pb-1" style={{ borderColor: 'var(--line)' }}>
                  <span>
                    <span className="uppercase text-[10px]">{p.category}</span>
                    <span className="block font-mono text-[10px]" style={{ color: 'var(--muted)' }}>{String(p.paymentId).slice(-8)}</span>
                  </span>
                  <span className="font-mono">{formatCurrency(p.amount)}</span>
                </div>
              ))}
            </section>
          </div>
        )}
      </Drawer>
    </div>
  );
}
