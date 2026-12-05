import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Tabs,
  Tag,
  TimePicker,
} from 'antd';
import dayjs from 'dayjs';
import { CalendarClock, Users } from 'lucide-react';
import tenantService from '../../services/tenant.service';
import EmptyState from '../../components/common/EmptyState';
import { InlineSpinner } from '../../components/common/Spinner';
import { formatDateTime } from '../../utils/formatters';
import toast from 'react-hot-toast';

const statusColor = {
  confirmed: 'blue',
  arrived: 'gold',
  seated: 'green',
  cancelled: 'default',
  no_show: 'red',
  waiting: 'processing',
};

export default function ReservationsWaitlist() {
  const [loading, setLoading] = useState(true);
  const [date, setDate] = useState(dayjs());
  const [reservations, setReservations] = useState([]);
  const [waitlist, setWaitlist] = useState([]);
  const [tables, setTables] = useState([]);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [waitOpen, setWaitOpen] = useState(false);
  const [seatTarget, setSeatTarget] = useState(null);
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bookingForm] = Form.useForm();
  const [waitForm] = Form.useForm();
  const [seatForm] = Form.useForm();
  const [rescheduleForm] = Form.useForm();

  const load = async () => {
    setLoading(true);
    try {
      const day = date.format('YYYY-MM-DD');
      const [res, wait, floor] = await Promise.all([
        tenantService.getReservations({ date: day }),
        tenantService.getWaitlist({ status: 'waiting' }),
        tenantService.getFloor(),
      ]);
      setReservations(res.data || []);
      setWaitlist(wait.data || []);
      setTables((floor.data?.tables || []).map((t) => ({
        id: t._id || t.id,
        number: t.number,
        capacity: t.capacity,
        operationalState: t.operationalState,
      })).filter((t) => t.id));
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to load schedule');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, [date]);

  const freeTables = useMemo(
    () => tables.filter((t) => t.operationalState === 'available' || !t.operationalState),
    [tables]
  );

  const createBooking = async () => {
    try {
      const values = await bookingForm.validateFields();
      setBusy(true);
      await tenantService.createReservation({
        guestName: values.guestName,
        guestPhone: values.guestPhone,
        partySize: values.partySize,
        date: values.date.format('YYYY-MM-DD'),
        time: values.time.format('HH:mm'),
        notes: values.notes,
        source: 'phone',
      });
      toast.success('Phone booking confirmed');
      setBookingOpen(false);
      bookingForm.resetFields();
      load();
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Booking failed');
    } finally {
      setBusy(false);
    }
  };

  const addWait = async () => {
    try {
      const values = await waitForm.validateFields();
      setBusy(true);
      await tenantService.joinWaitlist(values);
      toast.success('Guest added to waitlist');
      setWaitOpen(false);
      waitForm.resetFields();
      load();
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Could not join waitlist');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (id, status) => {
    try {
      await tenantService.updateReservationStatus(id, { status });
      toast.success(`Marked ${status.replace('_', ' ')}`);
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Update failed');
    }
  };

  const doSeat = async () => {
    try {
      const values = await seatForm.validateFields();
      setBusy(true);
      const res = await tenantService.seatParty({
        tableId: values.tableId,
        reservationId: seatTarget?.kind === 'reservation' ? seatTarget.id : undefined,
        waitlistId: seatTarget?.kind === 'waitlist' ? seatTarget.id : undefined,
      });
      toast.success(res.message || 'Party seated');
      setSeatTarget(null);
      seatForm.resetFields();
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Seating failed');
    } finally {
      setBusy(false);
    }
  };

  const doReschedule = async () => {
    try {
      const values = await rescheduleForm.validateFields();
      setBusy(true);
      await tenantService.rescheduleReservation(rescheduleTarget.id, {
        date: values.date.format('YYYY-MM-DD'),
        time: values.time.format('HH:mm'),
      });
      toast.success('Reservation rescheduled');
      setRescheduleTarget(null);
      rescheduleForm.resetFields();
      load();
    } catch (err) {
      toast.error(err.response?.data?.message || 'New slot unavailable — original booking kept');
    } finally {
      setBusy(false);
    }
  };

  if (loading && !reservations.length && !waitlist.length) {
    return (
      <div className="flex justify-center py-16">
        <InlineSpinner label="Loading reservations" />
      </div>
    );
  }

  return (
    <section className="space-y-4" aria-label="Reservations and waitlist">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="page-title">Reservations & Waitlist</h1>
          <p className="page-subtitle">Phone bookings, arrivals, and seating from the queue</p>
        </div>
        <Space wrap>
          <DatePicker value={date} onChange={(d) => d && setDate(d)} allowClear={false} />
          <Button onClick={load}>Refresh</Button>
          <Button type="primary" onClick={() => setBookingOpen(true)}>Phone booking</Button>
          <Button onClick={() => setWaitOpen(true)}>Add to waitlist</Button>
        </Space>
      </div>

      <Tabs
        items={[
          {
            key: 'reservations',
            label: `Reservations (${reservations.length})`,
            children: reservations.length === 0 ? (
              <EmptyState title="No reservations this day" description="Create a phone booking or wait for guest bookings." icon={CalendarClock} />
            ) : (
              <div className="space-y-3">
                {reservations.map((r) => (
                  <div key={r.id} className="panel p-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold" style={{ color: 'var(--ink)' }}>{r.reference}</span>
                        <Tag color={statusColor[r.status]}>{r.status.replace('_', ' ')}</Tag>
                        <span className="text-sm" style={{ color: 'var(--muted)' }}>{formatDateTime(r.startsAt)}</span>
                      </div>
                      <p className="mt-1 text-sm" style={{ color: 'var(--ink)' }}>
                        {r.guestName} · {r.guestPhone} · party of {r.partySize}
                        {r.table?.number ? ` · held ${r.table.number}` : ''}
                      </p>
                    </div>
                    <Space wrap>
                      {['confirmed', 'arrived'].includes(r.status) && (
                        <>
                          {r.status === 'confirmed' && (
                            <Button size="small" onClick={() => setStatus(r.id, 'arrived')}>Arrived</Button>
                          )}
                          <Button
                            size="small"
                            type="primary"
                            onClick={() => {
                              setSeatTarget({ kind: 'reservation', id: r.id, partySize: r.partySize, name: r.guestName });
                              seatForm.setFieldsValue({ tableId: undefined });
                            }}
                          >
                            Seat
                          </Button>
                          <Button size="small" onClick={() => {
                            setRescheduleTarget(r);
                            rescheduleForm.setFieldsValue({
                              date: dayjs(r.startsAt),
                              time: dayjs(r.startsAt),
                            });
                          }}
                          >
                            Reschedule
                          </Button>
                          <Button size="small" danger onClick={() => setStatus(r.id, 'cancelled')}>Cancel</Button>
                          <Button size="small" onClick={() => setStatus(r.id, 'no_show')}>No-show</Button>
                        </>
                      )}
                    </Space>
                  </div>
                ))}
              </div>
            ),
          },
          {
            key: 'waitlist',
            label: `Waitlist (${waitlist.length})`,
            children: waitlist.length === 0 ? (
              <EmptyState title="Queue is empty" description="Walk-ins can join from the guest page or here." icon={Users} />
            ) : (
              <div className="space-y-3">
                {waitlist.map((w) => (
                  <div key={w.id} className="panel p-4 flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold" style={{ color: 'var(--ink)' }}>{w.guestName}</span>
                        <Tag color="processing">waiting {w.waitedMinutes} min</Tag>
                      </div>
                      <p className="mt-1 text-sm" style={{ color: 'var(--muted)' }}>
                        Party of {w.partySize}
                        {w.guestPhone ? ` · ${w.guestPhone}` : ''}
                        {' · arrived '}
                        {formatDateTime(w.joinedAt)}
                      </p>
                    </div>
                    <Space>
                      <Button
                        type="primary"
                        size="small"
                        onClick={() => {
                          setSeatTarget({ kind: 'waitlist', id: w.id, partySize: w.partySize, name: w.guestName });
                          seatForm.resetFields();
                        }}
                      >
                        Seat at table
                      </Button>
                      <Button
                        size="small"
                        danger
                        onClick={async () => {
                          try {
                            await tenantService.cancelWaitlist(w.id);
                            toast.success('Removed from waitlist');
                            load();
                          } catch (err) {
                            toast.error(err.response?.data?.message || 'Could not remove');
                          }
                        }}
                      >
                        Remove
                      </Button>
                    </Space>
                  </div>
                ))}
              </div>
            ),
          },
        ]}
      />

      <Modal
        title="Phone booking"
        open={bookingOpen}
        onCancel={() => setBookingOpen(false)}
        onOk={createBooking}
        confirmLoading={busy}
        okText="Confirm booking"
      >
        <Form form={bookingForm} layout="vertical" initialValues={{ partySize: 2, date }}>
          <Form.Item name="guestName" label="Guest name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="guestPhone" label="Contact number" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="partySize" label="Party size" rules={[{ required: true }]}>
            <InputNumber min={1} max={50} className="w-full" />
          </Form.Item>
          <Form.Item name="date" label="Date" rules={[{ required: true }]}>
            <DatePicker className="w-full" />
          </Form.Item>
          <Form.Item name="time" label="Time" rules={[{ required: true }]}>
            <TimePicker className="w-full" format="HH:mm" minuteStep={15} />
          </Form.Item>
          <Form.Item name="notes" label="Notes">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Add to waitlist"
        open={waitOpen}
        onCancel={() => setWaitOpen(false)}
        onOk={addWait}
        confirmLoading={busy}
        okText="Join queue"
      >
        <Form form={waitForm} layout="vertical" initialValues={{ partySize: 2 }}>
          <Form.Item name="guestName" label="Guest name" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="guestPhone" label="Contact number">
            <Input />
          </Form.Item>
          <Form.Item name="partySize" label="Party size" rules={[{ required: true }]}>
            <InputNumber min={1} max={50} className="w-full" />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title={seatTarget ? `Seat ${seatTarget.name}` : 'Seat party'}
        open={Boolean(seatTarget)}
        onCancel={() => setSeatTarget(null)}
        onOk={doSeat}
        confirmLoading={busy}
        okText="Seat party"
      >
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          Party of {seatTarget?.partySize}. Capacity and upcoming reservations are checked before opening a session.
        </p>
        <Form form={seatForm} layout="vertical">
          <Form.Item name="tableId" label="Table" rules={[{ required: true, message: 'Choose a table' }]}>
            <Select
              placeholder="Select table"
              options={freeTables
                .filter((t) => t.capacity >= (seatTarget?.partySize || 1))
                .map((t) => ({
                  value: t.id,
                  label: `${t.number} · seats ${t.capacity}`,
                }))}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Reschedule reservation"
        open={Boolean(rescheduleTarget)}
        onCancel={() => setRescheduleTarget(null)}
        onOk={doReschedule}
        confirmLoading={busy}
        okText="Save new time"
      >
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          If the new slot is unavailable, the original booking stays.
        </p>
        <Form form={rescheduleForm} layout="vertical">
          <Form.Item name="date" label="Date" rules={[{ required: true }]}>
            <DatePicker className="w-full" />
          </Form.Item>
          <Form.Item name="time" label="Time" rules={[{ required: true }]}>
            <TimePicker className="w-full" format="HH:mm" minuteStep={15} />
          </Form.Item>
        </Form>
      </Modal>
    </section>
  );
}
