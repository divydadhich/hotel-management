import api from '../../services/api';
import { useSelector } from 'react-redux';
import { useEffect, useState } from 'react';
import {
  Row,
  Col,
  Card,
  Button,
  Modal,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Divider,
} from 'antd';
import {
  Plus,
  QrCode,
  Download,
  Printer,
  RotateCw,
  Trash2,
  Users,
  Eye,
  ExternalLink,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import tenantService from '../../services/tenant.service';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import toast from 'react-hot-toast';

/** Accept only http(s) guest menu URLs that look like /menu/:slug/table/:token */
function getCustomerViewHref(table) {
  const raw = typeof table?.qrCodeData === 'string' ? table.qrCodeData.trim() : '';
  if (!raw) return null;
  try {
    const url = new URL(raw, window.location.origin);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!/^\/menu\/[^/]+\/table\/[^/]+\/?$/.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

const TableManagement = () => {
  const navigate = useNavigate();
  const staff = useSelector(state => state.auth.user);
  const canEdit = staff?.role === 'owner' || staff?.permissions?.includes('tables.write');
  const [archived, setArchived] = useState([]);
  const [tables, setTables] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tableModalOpen, setTableModalOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [selectedTable, setSelectedTable] = useState(null);
  const [form] = Form.useForm();

  const loadTables = async () => {
    setLoading(true);
    try {
      const res = await tenantService.getTables();
      setTables(res.data?.tables || []);
      if (canEdit) setArchived((await api.get('/tables/archived')).data.data.tables);
    } catch {
      toast.error('Failed to load tables');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTables();
  }, []);

  const handleCreateTable = async () => {
    try {
      const values = await form.validateFields();
      await tenantService.createTable(values);
      toast.success(`Table ${values.number} created with QR code`);
      setTableModalOpen(false);
      form.resetFields();
      loadTables();
    } catch (err) {
      if (!err.errorFields) toast.error(err.response?.data?.message || 'Could not create table');
    }
  };

  const handleRegenerateQR = async (id) => {
    try {
      const res = await tenantService.regenerateQR(id);
      toast.success('QR Code regenerated. Previous QR revoked.');
      setSelectedTable(res.data?.table);
      loadTables();
    } catch {
      toast.error('Failed to regenerate QR');
    }
  };

  const handleResetTable = async (id) => {
    try {
      await tenantService.resetTable(id);
      toast.success('Table session cleared and marked Available');
      loadTables();
    } catch {
      toast.error('Failed to reset table');
    }
  };

  const handleDeleteTable = async (id) => {
    try {
      await tenantService.deleteTable(id);
      toast.success('Table removed');
      loadTables();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Cannot delete table with active orders');
    }
  };

  const downloadQRPNG = (table) => {
    if (!table.qrCodeUrl) return;
    const a = document.createElement('a');
    a.href = table.qrCodeUrl;
    a.download = `QRCode-Table-${table.number}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success(`Downloaded QR Code for Table ${table.number}`);
  };

  const printQR = table => {
    if (!table.qrCodeUrl?.startsWith('data:image/png;base64,')) return toast.error('QR image unavailable');
    const popup = window.open('', '_blank');
    if (!popup) return toast.error('Allow pop-ups to print this table card');
    popup.opener = null;
    const doc = popup.document;
    doc.title = 'Table ' + table.number;
    doc.body.style.cssText = 'font:18px system-ui;text-align:center;margin:3rem auto;max-width:26rem';
    const heading = doc.createElement('h1');
    heading.textContent = table.label || 'Table ' + table.number;
    const image = doc.createElement('img');
    image.width = 280;
    image.height = 280;
    image.alt = 'Menu QR for table ' + table.number;
    const instruction = doc.createElement('p');
    instruction.textContent = 'Scan to view the menu and order at table ' + table.number;
    image.onload = () => { popup.focus(); popup.print(); };
    image.src = table.qrCodeUrl;
    doc.body.replaceChildren(heading, image, instruction);
  };

  const statusStyles = {
    available: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    occupied: 'bg-amber-50 text-amber-700 border-amber-200/80',
    order_pending: 'bg-purple-50 text-purple-700 border-purple-200/80',
    cleaning: 'bg-blue-50 text-blue-700 border-blue-200/80',
  };

  if (loading && tables.length === 0) {
    return <InlineSpinner text="Loading tables..." />;
  }

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div className="min-w-0">
          <h1 className="page-title">Tables & QR Codes</h1>
          {canEdit && archived.length > 0 && <details className="mt-3">
            <summary className="cursor-pointer">Archived tables ({archived.length})</summary>
            {archived.map(table => <div className="my-3 flex items-center gap-3" key={table._id}>
              <span>{table.numberHeld || table.number} · {table.archivedAt ? new Date(table.archivedAt).toLocaleDateString() : 'Inactive'}</span>
              <Button size="small" onClick={async () => {
                const number = window.prompt('Restore with table number', table.numberHeld || table.number);
                if (!number?.trim()) return;
                try {
                  await api.post('/tables/' + table._id + '/restore', { number });
                  await loadTables();
                  toast.success('Table restored');
                } catch (err) { toast.error(err.response?.data?.message || 'Could not restore table'); }
              }}>Restore</Button>
            </div>)}
          </details>}
          <p className="page-subtitle">
            Provision unique QR tokens, print table cards, and open the guest ordering view for testing.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon={<Eye size={14} strokeWidth={2} aria-hidden />}
            onClick={() => navigate('/demo/customer')}
          >
            Preview Guest Menu
          </Button>
          <Button
            type="primary"
            disabled={!canEdit}
            icon={<Plus size={14} strokeWidth={2} aria-hidden />}
            onClick={() => {
              form.resetFields();
              setTableModalOpen(true);
            }}
          >
            Add New Table
          </Button>
        </div>
      </div>

      {tables.length === 0 && !loading ? (
        <Card className="panel border-0">
          <EmptyState
            title="No dining tables created"
            description="Add your first table to automatically generate a cryptographic ordering QR code."
            action={canEdit ? () => setTableModalOpen(true) : undefined}
            actionText="Create Table"
            icon={QrCode}
            retry={loadTables}
          />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {tables.map((table) => (
            <Col xs={24} sm={12} md={8} lg={6} key={table._id}>
              <Card className="panel border-0 overflow-hidden">
                <div className="p-4">
                  {/* Card Header */}
                  <div className="flex items-start justify-between mb-3">
                    <div>
                      <span className="text-[10px] font-semibold tracking-wider uppercase text-slate-400 block mb-0.5">
                        {table.section || 'Dining Hall'}
                      </span>
                      <h3 className="text-base font-bold leading-none" style={{ color: 'var(--ink)' }}>
                        Table {table.number}
                      </h3>
                    </div>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold border capitalize ${
                        statusStyles[table.status] || ''
                      }`}
                      style={!statusStyles[table.status] ? { background: 'var(--page)', color: 'var(--muted)', borderColor: 'var(--line)' } : undefined}
                    >
                      {table.status?.replace('_', ' ')}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTable(table);
                      setQrModalOpen(true);
                    }}
                    className="cursor-pointer group relative my-3 p-3 w-full rounded-lg flex flex-col items-center justify-center transition-colors"
                    style={{ background: 'var(--page)', border: '1px solid var(--line)' }}
                    aria-label={`Open QR details for table ${table.number}`}
                  >
                    {table.qrCodeUrl ? (
                      <img
                        src={table.qrCodeUrl}
                        alt={`Table ${table.number} QR`}
                        className="w-28 h-28 object-contain rounded"
                      />
                    ) : (
                      <div className="w-28 h-28 flex items-center justify-center text-slate-400">
                        <QrCode size={36} strokeWidth={1.5} />
                      </div>
                    )}
                    <span className="text-[10px] font-medium mt-1 flex items-center gap-1" style={{ color: 'var(--muted)' }}>
                      <Eye size={11} strokeWidth={2} aria-hidden /> View QR actions
                    </span>
                  </button>

                  {/* Metadata info */}
                  <div className="flex items-center justify-between text-xs text-slate-500 py-1.5 border-t border-slate-100">
                    <span className="flex items-center gap-1.5">
                      <Users size={13} strokeWidth={2} className="text-slate-400" />
                      <span>{table.capacity || 4} Guests</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400 truncate max-w-[100px]">
                      {table.qrToken ? `...${table.qrToken.slice(-6)}` : '-'}
                    </span>
                  </div>

                  {/* Quick Card Actions */}
                  <div className="grid grid-cols-3 gap-1.5 pt-3 border-t border-slate-100">
                    <Button
                      size="small"
                      icon={<Download size={12} strokeWidth={2} />}
                      onClick={() => downloadQRPNG(table)}
                      className="rounded text-[11px] h-7 px-1 text-slate-600"
                    >
                      PNG
                    </Button>
                    <Button
                      size="small"
                      icon={<Printer size={12} strokeWidth={2} />}
                      onClick={() => printQR(table)}
                      className="rounded text-[11px] h-7 px-1 text-slate-600"
                    >
                      Print
                    </Button>
                    <Popconfirm
                      title="Clear table session?"
                      description="Marks this table Available and closes active session."
                      onConfirm={() => handleResetTable(table._id)}
                      okText="Reset"
                      cancelText="Cancel"
                    >
                      <Button
                        size="small"
                        icon={<RotateCw size={12} strokeWidth={2} />}
                        className="rounded text-[11px] h-7 px-1 text-slate-600"
                      >
                        Reset
                      </Button>
                    </Popconfirm>
                  </div>
                </div>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      {/* Create Table Modal */}
      <Modal
        title={<span className="font-semibold text-slate-900 text-sm">Add Table & Generate QR</span>}
        open={tableModalOpen}
        onCancel={() => setTableModalOpen(false)}
        onOk={handleCreateTable}
        okText="Create Table"
        okButtonProps={{ style: { backgroundColor: '#386b58', borderColor: '#386b58' }, className: 'rounded-lg text-xs font-medium' }}
        cancelButtonProps={{ className: 'rounded-lg text-xs' }}
      >
        <Form form={form} layout="vertical" className="mt-4" requiredMark={false}>
          <Form.Item
            name="number"
            label={<span className="text-xs font-medium text-slate-700">Table Number / Identifier</span>}
            rules={[{ required: true, message: 'Please enter table number (e.g. 01, T-12, Rooftop-3)' }]}
          >
            <Input placeholder="e.g. 01" className="rounded-lg text-xs" />
          </Form.Item>
          <Form.Item
            name="section"
            label={<span className="text-xs font-medium text-slate-700">Dining Section (Optional)</span>}
            initialValue="Main Hall"
          >
            <Input placeholder="e.g. Indoor, Rooftop, Patio, AC Section" className="rounded-lg text-xs" />
          </Form.Item>
          <Form.Item
            name="capacity"
            label={<span className="text-xs font-medium text-slate-700">Seating Capacity</span>}
            initialValue={4}
          >
            <InputNumber min={1} max={50} className="w-full rounded-lg text-xs" />
          </Form.Item>
        </Form>
      </Modal>

      {/* QR Details & Actions Modal */}
      <Modal
        title={
          <span className="font-semibold text-sm" style={{ color: 'var(--ink)' }}>
            Table {selectedTable?.number} — Contactless QR Code
          </span>
        }
        open={qrModalOpen}
        onCancel={() => setQrModalOpen(false)}
        footer={null}
        width={420}
      >
        {selectedTable && (
          <div className="py-2 text-center">
            <div className="p-4 rounded-xl inline-block my-2" style={{ background: 'var(--page)', border: '1px solid var(--line)' }}>
              <img
                src={selectedTable.qrCodeUrl}
                alt={`Table ${selectedTable.number} QR`}
                className="w-56 h-56 mx-auto object-contain"
              />
            </div>
            <p className="text-xs font-mono mt-1 break-all px-4" style={{ color: 'var(--muted)' }}>
              {selectedTable.token || selectedTable.qrToken
                ? `Token: ${selectedTable.token || selectedTable.qrToken}`
                : ''}
            </p>

            <Divider className="my-4" />

            {getCustomerViewHref(selectedTable) && (
              <div className="mb-3">
                <Button
                  block
                  icon={<ExternalLink size={14} strokeWidth={2} aria-hidden />}
                  href={getCustomerViewHref(selectedTable)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="rounded-lg text-xs font-medium h-10 touch-target"
                  aria-label={`Open customer view for table ${selectedTable.number}`}
                >
                  Open customer view
                </Button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-left mb-4">
              <Button
                icon={<Download size={14} strokeWidth={2} aria-hidden />}
                onClick={() => downloadQRPNG(selectedTable)}
                className="rounded-lg text-xs font-medium h-9"
              >
                Download PNG
              </Button>
              <Button
                type="primary"
                icon={<Printer size={14} strokeWidth={2} aria-hidden />}
                onClick={() => printQR(selectedTable)}
                className="rounded-lg text-xs font-medium h-9"
              >
                Print Standee Card
              </Button>
            </div>

            <div hidden={!canEdit} style={canEdit ? undefined : { display: "none" }} className="flex items-center justify-between pt-2 border-t border-slate-100">
              <Popconfirm
                title="Regenerate QR Code?"
                description="The printed QR code will stop working immediately."
                onConfirm={() => handleRegenerateQR(selectedTable._id)}
                okText="Regenerate"
                cancelText="Cancel"
                okButtonProps={{ danger: true }}
              >
                <Button size="small" icon={<RotateCw size={12} strokeWidth={2} />} className="text-xs text-amber-700">
                  Revoke & Regenerate
                </Button>
              </Popconfirm>

              <Popconfirm
                title="Remove this table?"
                description="Unused tables are permanently deleted. Tables with history are archived."
                onConfirm={async () => {
                  await handleDeleteTable(selectedTable._id);
                  setQrModalOpen(false);
                }}
                okText="Remove"
                cancelText="Cancel"
                okButtonProps={{ danger: true }}
              >
                <Button size="small" danger icon={<Trash2 size={12} strokeWidth={2} />} className="text-xs">
                  Remove table
                </Button>
              </Popconfirm>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export default TableManagement;









































































