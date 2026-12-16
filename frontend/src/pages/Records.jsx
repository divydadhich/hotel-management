import { useState, useEffect } from 'react';
import { useSelector } from 'react-redux';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Popconfirm,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Statistic,
} from 'antd';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  CartesianGrid,
} from 'recharts';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../services/api';

const current = new Date().getFullYear();
const date = (d) =>
  d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—';
const bytes = (n) =>
  n == null
    ? 'Unavailable'
    : n < 1024
      ? n + ' B'
      : n < 1048576
        ? (n / 1024).toFixed(1) + ' KB'
        : n < 1073741824
          ? (n / 1048576).toFixed(2) + ' MB'
          : (n / 1073741824).toFixed(2) + ' GB';
const column = (title, dataIndex, render) => ({ title, dataIndex, render: render || ((v) => v ?? '—') });
const choices = (items) => items.map((value) => ({ value, label: String(value) }));
function useData(url, revision) {
  const [state, set] = useState({});
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    set({ loading: true });
    api
      .get(url, { signal: controller.signal })
      .then(({ data }) => set({ data }))
      .catch((e) => {
        if (!controller.signal.aborted)
          set({ error: e.response?.data?.message || 'Could not load records.' });
      });
    return () => controller.abort();
  }, [url, revision]);
  return state;
}
function Chart({ title, rows, fields, x = 'month', line = false }) {
  const ChartType = line ? LineChart : BarChart,
    Shape = line ? Line : Bar;
  return (
    <Card title={title} size="small" className="min-w-0">
      {rows?.length ? (
        <ResponsiveContainer width="100%" height={225}>
          <ChartType data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeOpacity={0.17} />
            <XAxis dataKey={x} tick={{ fontSize: 10 }} />
            <YAxis width={54} tick={{ fontSize: 10 }} />
            <Tooltip contentStyle={{ background: 'var(--panel, #fff)', color: 'var(--ink)' }} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 12 }} />
            {Object.entries(fields).map(([key, name], i) => (
              <Shape
                key={key}
                dataKey={key}
                name={name}
                fill={['#289e7b', '#d79940', '#638acb', '#d46868'][i]}
                stroke={['#289e7b', '#d79940', '#638acb', '#d46868'][i]}
                strokeWidth={2}
                dot={false}
                maxBarSize={30}
              />
            ))}
          </ChartType>
        </ResponsiveContainer>
      ) : (
        <Empty description="No measurements yet" />
      )}
    </Card>
  );
}
function Summary({ data, compact = false, tenant }) {
  const navigate = useNavigate();
  const { series, trend, rows, current: m, deliveries } = data;
  const pending = rows.filter((t) => t.reports && !t.downloads).length;
  const deliveryRows = [1, 2, 3, 4].map((q) => ({
    quarter: 'Q' + q,
    ...Object.fromEntries(deliveries.filter((d) => d._id.quarter === q).map((d) => [d._id.status, d.count])),
  }));
  const top = [...rows]
    .filter((t) => t.bytes != null)
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 10)
    .map((t) => ({ name: t.name, mb: +(t.bytes / 1048576).toFixed(2) }));
  const cards = {
    'Orders today (UTC)': data.today,
    'Active staff': data.staff,
    'Active tables': rows.reduce((s, t) => s + t.tables, 0),
    'Reports ready': rows.reduce((s, t) => s + t.reports, 0),
    'Failed reports': data.failed,
    'Outlets awaiting download': pending,
    'Failed / bounced emails': deliveries
      .filter((d) => ['failed', 'bounced'].includes(d._id.status))
      .reduce((s, d) => s + d.count, 0),
    'Cleanup paused': rows.filter((t) => t.cleanup === 'paused').length,
  };
  if (!tenant)
    Object.assign(cards, {
      'Logical data': bytes(m?.dataSize),
      'Allocated data': bytes(m?.storageSize),
      Indexes: bytes(m?.indexSize),
      'Report files': bytes(m?.archiveBytes),
    });
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {Object.entries(cards).map(([title, value]) => (
          <Card key={title} size="small">
            <Statistic title={title} value={value} valueStyle={{ fontSize: 20 }} />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Chart title="Orders by month" rows={series} fields={{ orders: 'Orders' }} line />
        <Chart title="Subscription payments (INR)" rows={series} fields={{ revenue: 'Recorded payments' }} />
        {!compact && (
          <>
            <Chart title="Restaurant openings" rows={series} fields={{ newTenants: 'Restaurants' }} />
            <Chart
              title="Email delivery by quarter"
              rows={deliveryRows}
              x="quarter"
              fields={{ delivered: 'Delivered', sent: 'Sent', failed: 'Failed', bounced: 'Bounced' }}
            />
            {!tenant && (
              <Chart
                title="Measured storage (MB)"
                rows={trend}
                x="date"
                fields={{ primary: 'Logical data', archive: 'Reports' }}
                line
              />
            )}
            <Chart
              title="Largest outlets by document size"
              rows={top}
              x="name"
              fields={{ mb: 'Estimated MB' }}
            />
          </>
        )}
      </div>
      <div className="flex justify-between flex-wrap gap-3 text-xs">
        <span>
          Storage measured {date(m?.capturedAt)} · Last verified backup {date(data.backup?.verifiedAt)}
        </span>
        {compact && <Button onClick={() => navigate('/super/data')}>Open data management</Button>}
      </div>
    </div>
  );
}
export function DashboardCharts() {
  const { data, error } = useData('/records/overview?year=' + current);
  return error ? <Alert message={error} type="error" /> : data ? <Summary data={data} compact /> : <Spin />;
}
async function download(row, index) {
  const volume = row.volumes[index];
  const notice = toast.loading('Preparing download');
  try {
    const { data } = await api.get('/records/download/' + row._id + '/' + index, {
      responseType: 'blob',
      timeout: 0,
    });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(data);
    link.download = row.reference + '-' + volume.fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    toast.success('Download started', { id: notice });
  } catch {
    toast.error('File unavailable. Try again or contact the owner.', { id: notice });
  }
}
export default function Records({ admin = false, initial }) {
  const user = useSelector((s) => s.auth.user);
  const [tab, setTab] = useState(initial || (admin ? 'storage' : 'reports'));
  const [year, setYear] = useState(current),
    [quarter, setQuarter] = useState('Q1');
  const [tenant, choose] = useState(),
    [revision, revise] = useState(0),
    [filters, filter] = useState({}),
    [page, setPage] = useState(1);
  const reload = () => revise((n) => n + 1);
  const tabs = admin
    ? {
        storage: 'Restaurant storage',
        reports: 'Reports',
        emails: 'Email delivery',
        cleanup: 'Scheduled cleanup',
        activity: 'Activity logs',
        backups: 'Backups',
        policy: 'Retention settings',
      }
    : { reports: 'Data archives', activity: 'Activity logs' };
  const outlets = useData(admin ? '/records/overview?year=' + year : null, revision);
  const policy = useData(admin ? '/records/policy' : null, revision);
  const focus = useData(
    admin && tenant ? '/records/overview?year=' + year + '&tenant=' + tenant : null,
    revision,
  );
  const summary = tenant ? focus : outlets;
  const options = outlets.data?.rows.map((t) => ({ value: t._id, label: t.name })) || [];
  const scope = tab === 'backups' ? undefined : tenant;
  const query = new URLSearchParams({ page, ...(scope ? { tenant: scope } : {}), ...filters });
  if (['reports', 'cleanup'].includes(tab) && filters.year) query.set('year', filters.year);
  const list = useData(
    ['storage', 'policy'].includes(tab)
      ? null
      : '/records/' + (admin ? 'platform/' : 'mine/') + tab + '?' + query,
    revision,
  );
  const [pending, setPending] = useState(false);
  async function post(url, body) {
    setPending(true);
    try {
      await api.post('/records/' + url, body);
      toast.success('Request saved');
      reload();
    } catch (e) {
      toast.error(e.response?.data?.message || 'Request failed');
    } finally {
      setPending(false);
    }
  }
  const action = (row, name) => (
    <Popconfirm
      key={name}
      title={name + ' this record?'}
      onConfirm={() => post('admin/' + tab + '/' + row._id + '/' + name)}
    >
      <Button size="small" disabled={pending}>
        {name}
      </Button>
    </Popconfirm>
  );
  const restaurant = column(
    'Restaurant',
    'tenantId',
    (id) => options.find((o) => o.value === id)?.label || id || 'Platform',
  );
  const columns = {
    reports: [
      column('Period', 'quarter', (q, r) => q + ' ' + r.reportingYear + ' · v' + r.version),
      column('Generated', 'generatedAt', date),
      column('Size', 'fileSize', bytes),
      column('Report', 'deliveryStatus', (s, r) => (
        <Tag color={s === 'failed' ? 'red' : s === 'generated' ? 'green' : 'blue'}>{s}</Tag>
      )),
      column('Verification', 'verificationStatus'),
      column('Retention', 'retentionStatus'),
      column('Downloads', 'downloadCount'),
      column('Last download', 'lastDownloadedAt', date),
      column('Cleanup target', 'scheduledDeletionAt', date),
      column('Actions', 'volumes', (volumes, r) =>
        admin ? (
          <Space>
            {action(r, 'regenerate')}
            {r.retentionStatus !== 'deleted' && r.verificationStatus === 'verified' && action(r, 'resend')}
          </Space>
        ) : ['deleted', 'eligible'].includes(r.retentionStatus) ? (
          'Expired'
        ) : volumes.length && r.verificationStatus === 'verified' ? (
          <Space>
            <Button
              size="small"
              onClick={async () => {
                await download(r, 0);
                reload();
              }}
            >
              PDF
            </Button>
            <Button
              type="primary"
              size="small"
              onClick={async () => {
                await download(r, 1);
                reload();
              }}
            >
              Complete ZIP
            </Button>
          </Space>
        ) : (
          r.errorMessage || 'Waiting for worker'
        ),
      ),
    ],
    activity: [
      column('When', 'createdAt', date),
      column('Action', 'action'),
      column('Role', 'userRole'),
      column('Actor ID', 'userId'),
      column('Resource', 'resource'),
      column('Reference', 'resourceId'),
      column('Result', 'result'),
      column('Reason', 'reason'),
    ],
    emails: [
      column('Subject', 'subject'),
      column('Status', 'status', (v, r) => (r.payload?.preview ? 'Preview only' : v)),
      column('Attempts', 'attempt'),
      column('Sent', 'sentAt', date),
      column('Delivered', 'deliveredAt', date),
      column('Details', 'lastError'),
      column('Action', '_id', (_, r) => ['failed', 'bounced'].includes(r.status) && action(r, 'retry')),
    ],
    cleanup: [
      column('Year', 'reportingYear'),
      column('Status', 'status'),
      column('Deadline', 'downloadDeadline', date),
      column('Eligible', 'eligibleCounts', (v) => v?.notifications ?? '—'),
      column('Deleted', 'deletedCounts', (v) => v?.notifications ?? 0),
      column('Hold', 'holdReason'),
      column(
        'Actions',
        '_id',
        (_, r) =>
          r.status !== 'completed' && (
            <Space>
              {['preview', r.status === 'paused' ? 'resume' : 'pause', 'extend'].map((n) => action(r, n))}
            </Space>
          ),
      ),
    ],
    backups: [
      column('Snapshot ID', 'snapshotId'),
      column('Provider', 'provider'),
      column('Type', 'kind'),
      column('Status', 'status'),
      column('Verified', 'verifiedAt', date),
      column('Size', 'sizeBytes', bytes),
    ],
  };
  const update = (key, v) => {
    setPage(1);
    const next = { ...filters };
    if (v) next[key] = v;
    else delete next[key];
    filter(next);
  };
  const rows =
    summary.data?.rows.filter(
      (r) =>
        (!tenant || tenant === r._id) && r.name.toLowerCase().includes((filters.search || '').toLowerCase()),
    ) || [];
  const years = choices(Array.from({ length: current - 1999 }, (_, i) => current - i));
  const upcoming = list.data?.rows.find(
    (r) =>
      r.scheduledDeletionAt &&
      new Date(r.scheduledDeletionAt) > new Date() &&
      new Date(r.scheduledDeletionAt) - Date.now() < 62 * 86400000,
  );
  return (
    <section className="space-y-4 min-w-0">
      <div className="panel p-5 flex justify-between flex-wrap gap-3">
        <h1 className="page-title">{admin ? 'Data management' : 'Business records'}</h1>
        <Space wrap>
          {admin && tab !== 'backups' && (
            <Select
              style={{ width: 215 }}
              allowClear
              showSearch
              optionFilterProp="label"
              placeholder="All restaurants"
              options={options}
              value={tenant}
              onChange={(v) => {
                choose(v);
                setPage(1);
              }}
            />
          )}
          <Button onClick={reload}>Refresh</Button>
        </Space>
      </div>
      <Tabs
        activeKey={tab}
        items={Object.entries(tabs).map(([key, label]) => ({ key, label }))}
        onChange={(v) => {
          setTab(v);
          setPage(1);
          filter({});
        }}
      />
      {(summary.error || list.error || policy.error) && (
        <Alert type="error" message={summary.error || list.error || policy.error} />
      )}
      {tab === 'storage' && summary.data && (
        <>
          <Space wrap>
            <Select value={year} options={years} onChange={setYear} />
            <span className="text-xs">UTC reporting year · Storage and staff reflect current totals</span>
          </Space>
          <Summary data={{ ...summary.data, rows }} tenant={tenant} />
          <Input.Search
            placeholder="Search restaurant"
            onSearch={(v) => update('search', v)}
            style={{ maxWidth: 300 }}
          />
          <Table
            rowKey="_id"
            dataSource={rows}
            scroll={{ x: 1100 }}
            size="small"
            expandable={{
              expandedRowRender: (r) => (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                  {Object.entries(r.breakdown || {}).map(([k, v]) => (
                    <span key={k}>
                      {k} · {bytes(v)}
                    </span>
                  ))}
                </div>
              ),
            }}
            columns={[
              column('Restaurant', 'name', (name, r) => (
                <Button
                  type="link"
                  onClick={() => {
                    choose(r._id);
                    setTab('reports');
                    filter({});
                  }}
                >
                  {name}
                </Button>
              )),
              column('Plan status', 'subscription'),
              column('Tables', 'tables'),
              column('Orders', 'orders'),
              { ...column('Documents', 'bytes', bytes), sorter: (a, b) => a.bytes - b.bytes },
              column('Exports', 'archives', bytes),
              column('Reports', 'reports'),
              column('Downloads', 'downloads'),
              column('Cleanup', 'cleanup'),
              column('Deadline', 'deadline', date),
            ]}
          />
        </>
      )}
      {tab === 'policy' && policy.data && (
        <Card title="Worker configuration">
          <p>Storage · {policy.data.storage}</p>
          <p>Mail · {policy.data.mail}</p>
          <p>Cleanup · {policy.data.cleanupEnabled ? 'Enabled' : 'Dry run'}</p>
          <p>Expire report copies · {policy.data.expireCopies ? 'Enabled' : 'Disabled'}</p>
          <p>Minimum download window · {policy.data.days} days</p>
          <p>Reminders (MM-DD) · {policy.data.reminders.join(', ')}</p>
          <p>
            Only read notifications marked temporary qualify. Orders, bills and current business records are
            protected.
          </p>
        </Card>
      )}
      {!admin && tab === 'reports' && upcoming && (
        <Alert
          type="warning"
          message={
            'Download your full ZIP before ' +
            date(upcoming.scheduledDeletionAt) +
            '. Eligible temporary records are scheduled for cleanup.'
          }
        />
      )}
      {!admin && tab === 'reports' && user.role === 'owner' && (
        <Card size="small" title="Generate a completed period">
          <Space wrap>
            <Select options={years} value={year} onChange={setYear} />
            <Select
              style={{ width: 115 }}
              options={choices(['Q1', 'Q2', 'Q3', 'Q4', 'annual'])}
              value={quarter}
              onChange={setQuarter}
            />
            <Button type="primary" loading={pending} onClick={() => post('generate', { year, quarter })}>
              Generate report
            </Button>
          </Space>
        </Card>
      )}
      {columns[tab] && (
        <Card size="small">
          <Space wrap className="mb-4">
            <Input.Search key={tab} placeholder="Search records" onSearch={(v) => update('search', v)} />
            {['reports', 'cleanup'].includes(tab) && (
              <Select
                style={{ width: 125 }}
                placeholder="All years"
                allowClear
                options={years}
                value={filters.year}
                onChange={(v) => update('year', v)}
              />
            )}
            {tab === 'reports' && (
              <>
                <Select
                  allowClear
                  style={{ width: 135 }}
                  placeholder="All periods"
                  options={choices(['Q1', 'Q2', 'Q3', 'Q4', 'annual'])}
                  value={filters.quarter}
                  onChange={(v) => update('quarter', v)}
                />
                <Select
                  allowClear
                  style={{ width: 155 }}
                  placeholder="Downloads"
                  value={filters.download}
                  options={[
                    { value: 'yes', label: 'Downloaded' },
                    { value: 'no', label: 'No downloads' },
                  ]}
                  onChange={(v) => update('download', v)}
                />
              </>
            )}
            {tab === 'emails' && (
              <Select
                style={{ width: 140 }}
                allowClear
                placeholder="All statuses"
                options={choices(['queued', 'sent', 'delivered', 'failed', 'bounced'])}
                value={filters.status}
                onChange={(v) => update('status', v)}
              />
            )}
            {['activity', 'emails'].includes(tab) &&
              ['from', 'to'].map((k) => (
                <Input
                  key={k}
                  aria-label={k}
                  type="date"
                  value={filters[k] || ''}
                  onChange={(e) => update(k, e.target.value)}
                />
              ))}
          </Space>
          <Table
            rowKey="_id"
            loading={list.loading}
            size="small"
            scroll={{ x: 'max-content' }}
            dataSource={list.data?.rows || []}
            pagination={{
              current: page,
              pageSize: 20,
              total: list.data?.total || 0,
              onChange: setPage,
              showSizeChanger: false,
            }}
            columns={admin && tab !== 'backups' ? [restaurant, ...columns[tab]] : columns[tab]}
            expandable={
              ['reports', 'activity'].includes(tab)
                ? {
                    expandedRowRender: (r) =>
                      tab === 'activity' ? (
                        <pre className="whitespace-pre-wrap">
                          {JSON.stringify({ before: r.oldValues, after: r.newValues }, null, 2)}
                        </pre>
                      ) : (
                        <div className="max-w-3xl">
                          <p>
                            {r.reference} {r.errorMessage}
                          </p>
                          {!admin && (
                            <Space wrap>
                              {r.volumes.map(
                                (v, i) =>
                                  i >= 2 && (
                                    <Button size="small" key={v.fileName} onClick={() => download(r, i)}>
                                      {v.fileName}
                                    </Button>
                                  ),
                              )}
                            </Space>
                          )}
                        </div>
                      ),
                  }
                : undefined
            }
          />
        </Card>
      )}
    </section>
  );
}



