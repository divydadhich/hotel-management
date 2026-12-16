import { DashboardCharts } from '../Records';
import { useEffect, useState } from 'react';
import { Row, Col, Card, Table, Tag, Button, Space } from 'antd';
import {
  Building2,
  Crown,
  Plus,
  Users,
  CheckCircle2,
  ClipboardList,
  ArrowRight,
  TrendingUp,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import StatCard from '../../components/common/StatCard';
import tenantService from '../../services/tenant.service';
import { formatDate } from '../../utils/formatters';
import EmptyState from '../../components/common/EmptyState';
import toast from 'react-hot-toast';

const SuperAdminDashboard = () => {
  const navigate = useNavigate();
  const [stats, setStats] = useState(null);
  const [tenants, setTenants] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [statsRes, tenantsRes] = await Promise.all([
          tenantService.getPlatformStats(),
          tenantService.fetchTenants({ limit: 5 }),
        ]);
        setStats(statsRes.data);
        setTenants(tenantsRes.data || []);
      } catch {
        toast.error('Failed to load platform analytics');
      } finally {
        setLoading(false);
      }
    };
    fetchData();
  }, []);

  const columns = [
    {
      title: 'Business Identity',
      dataIndex: 'name',
      key: 'name',
      render: (text, r) => (
        <div>
          <span className="font-semibold text-slate-900 text-xs block">{text}</span>
          <code className="text-[10px] text-slate-400 font-mono">/menu/{r.slug}</code>
        </div>
      ),
    },
    {
      title: 'Contact Email',
      dataIndex: 'email',
      key: 'email',
      render: (e) => <span className="text-slate-600 text-xs font-mono">{e || '-'}</span>,
    },
    {
      title: 'Location',
      dataIndex: 'city',
      key: 'city',
      render: (c, r) => <span className="text-slate-600 text-xs">{c ? `${c}, ${r.country || 'India'}` : '-'}</span>,
    },
    {
      title: 'Subscription Status',
      key: 'status',
      render: (_, r) => (
        <Tag
          color={r.isActive && !r.isSuspended ? 'success' : r.isSuspended ? 'error' : 'default'}
          className="rounded text-[10px] uppercase font-semibold"
        >
          {r.isSuspended ? 'Suspended' : r.isActive ? 'Active' : 'Inactive'}
        </Tag>
      ),
    },
    {
      title: 'Onboarded Date',
      dataIndex: 'createdAt',
      key: 'createdAt',
      render: (d) => <span className="text-slate-500 text-xs">{formatDate(d)}</span>,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Platform administration</h1>
          <p className="page-subtitle">
            Multi-tenant fleet metrics, tenant lifecycle, and subscription plans.
          </p>
        </div>
        <Space size="small" wrap>
          <Button
            icon={<Crown size={14} strokeWidth={2} aria-hidden />}
            onClick={() => navigate('/super/plans')}
          >
            Manage Plans
          </Button>
          <Button
            type="primary"
            icon={<Plus size={14} strokeWidth={2} aria-hidden />}
            onClick={() => navigate('/super/tenants/new')}
          >
            Provision Business
          </Button>
        </Space>
      </div>

      <Row gutter={[14, 14]}>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="Registered Businesses"
            value={stats?.totalTenants}
            icon={<Building2 size={18} strokeWidth={2.2} />}
            loading={loading}
            subtitle={loading ? undefined : `${stats?.activeTenants ?? 0} active businesses`}
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="Active Operations"
            value={stats?.activeTenants}
            icon={<CheckCircle2 size={18} strokeWidth={2.2} />}
            loading={loading}
            subtitle="Verified live tenants"
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="Platform Guest Orders"
            value={stats?.totalOrders}
            icon={<ClipboardList size={18} strokeWidth={2.2} />}
            loading={loading}
            subtitle="Across all tenants"
          />
        </Col>
        <Col xs={24} sm={12} lg={6}>
          <StatCard
            title="Platform Dining Guests"
            value={stats?.totalCustomers}
            icon={<Users size={18} strokeWidth={2.2} />}
            loading={loading}
            subtitle="Registered diners"
          />
        </Col>
      </Row>
      <DashboardCharts />

      <Card
        title={
          <div className="flex items-center justify-between py-1 gap-3">
            <span className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>Recently provisioned</span>
            <Button
              type="text"
              onClick={() => navigate('/super/tenants')}
              icon={<ArrowRight size={14} strokeWidth={2} aria-hidden />}
              className="text-xs font-semibold"
              style={{ color: 'var(--brand)' }}
            >
              View all tenants
            </Button>
          </div>
        }
        className="panel border-0"
      >
        <div className="table-scroll">
          <Table
            dataSource={tenants}
            columns={columns}
            rowKey="_id"
            loading={loading}
            pagination={false}
            size="middle"
            locale={{
              emptyText: loading ? null : (
                <EmptyState
                  title="No tenants onboarded yet"
                  description="Provision the first hospitality tenant on the platform."
                  action={() => navigate('/super/tenants/new')}
                  actionText="Provision Business"
                  icon={Building2}
                />
              ),
            }}
          />
        </div>
      </Card>
    </div>
  );
};

export default SuperAdminDashboard;









































































