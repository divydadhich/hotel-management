import { useEffect, useMemo, useState } from 'react';
import { Button, Checkbox, DatePicker, Form, Input, InputNumber, Modal, Select } from 'antd';
import dayjs from 'dayjs';
import tenantService from '../../services/tenant.service';
import toast from 'react-hot-toast';

const LOYALTY_KEY = (slug) => `hotel.loyalty:${slug}`;

export default function GuestDiningActions({ slug, settings }) {
  const [reserveOpen, setReserveOpen] = useState(false);
  const [waitOpen, setWaitOpen] = useState(false);
  const [loyaltyOpen, setLoyaltyOpen] = useState(false);
  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState(null);
  const [loyaltyProfile, setLoyaltyProfile] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(LOYALTY_KEY(slug)) || 'null');
    } catch {
      return null;
    }
  });
  const [reserveForm] = Form.useForm();
  const [waitForm] = Form.useForm();
  const [loyaltyForm] = Form.useForm();
  const [lookupForm] = Form.useForm();

  const showReserve = settings?.enableReservations !== false;
  const showWait = settings?.enableWaitlist !== false;
  const showLoyalty = settings?.enableLoyalty !== false;
  const timeZone = settings?.timezone || 'Asia/Kolkata';

  const partySize = Form.useWatch('partySize', reserveForm) || 2;
  const date = Form.useWatch('date', reserveForm);

  const availableTimes = useMemo(
    () => (slots || []).filter((s) => s.available).map((s) => ({ value: s.time, label: s.time })),
    [slots]
  );

  useEffect(() => {
    if (!reserveOpen || !date) return;
    let cancelled = false;
    (async () => {
      setLoadingSlots(true);
      try {
        const res = await tenantService.getPublicReservationAvailability(slug, {
          date: dayjs(date).format('YYYY-MM-DD'),
          partySize,
        });
        if (!cancelled) setSlots(res.data?.slots || []);
      } catch (err) {
        if (!cancelled) toast.error(err.response?.data?.message || 'Could not load times');
      } finally {
        if (!cancelled) setLoadingSlots(false);
      }
    })();
    return () => { cancelled = true; };
  }, [reserveOpen, date, partySize, slug]);

  const submitReserve = async () => {
    try {
      const values = await reserveForm.validateFields();
      setBusy(true);
      const res = await tenantService.createPublicReservation(slug, {
        guestName: values.guestName,
        guestPhone: values.guestPhone,
        partySize: values.partySize,
        date: values.date.format('YYYY-MM-DD'),
        time: values.time,
      });
      setConfirmation(res.data);
      setReserveOpen(false);
      reserveForm.resetFields();
      toast.success(`Booked — reference ${res.data.reference}`);
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Booking failed');
    } finally {
      setBusy(false);
    }
  };

  const submitWait = async () => {
    try {
      const values = await waitForm.validateFields();
      setBusy(true);
      await tenantService.joinPublicWaitlist(slug, values);
      toast.success('You are on the waitlist');
      setWaitOpen(false);
      waitForm.resetFields();
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Could not join waitlist');
    } finally {
      setBusy(false);
    }
  };

  const enroll = async () => {
    try {
      const values = await loyaltyForm.validateFields();
      if (!values.confirmOptIn) {
        toast.error('Confirm enrollment to join loyalty');
        return;
      }
      setBusy(true);
      const res = await tenantService.enrollLoyalty(slug, values);
      const saved = {
        phone: res.data.profile.phone,
        guestAccessToken: res.data.profile.guestAccessToken,
        name: res.data.profile.name,
      };
      localStorage.setItem(LOYALTY_KEY(slug), JSON.stringify(saved));
      setLoyaltyProfile(saved);
      toast.success('Loyalty joined — save your access code shown below');
      loyaltyForm.resetFields();
      setConfirmation({
        kind: 'loyalty',
        accessCode: saved.guestAccessToken,
        points: res.data.profile.pointsBalance,
        rules: res.data.rules,
      });
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Enrollment failed');
    } finally {
      setBusy(false);
    }
  };

  const lookup = async () => {
    try {
      const values = await lookupForm.validateFields();
      setBusy(true);
      const res = await tenantService.lookupLoyalty(slug, values);
      const saved = {
        phone: values.phone,
        guestAccessToken: values.guestAccessToken,
        name: res.data.profile.name,
      };
      localStorage.setItem(LOYALTY_KEY(slug), JSON.stringify(saved));
      setLoyaltyProfile({ ...saved, ...res.data.profile });
      toast.success(`${res.data.profile.pointsBalance} points · ${res.data.profile.visitCount} visits`);
    } catch (err) {
      if (err.response) toast.error(err.response.data?.message || 'Lookup failed');
    } finally {
      setBusy(false);
    }
  };

  const optOut = async () => {
    if (!loyaltyProfile?.guestAccessToken) return;
    try {
      setBusy(true);
      await tenantService.optOutLoyalty(slug, {
        phone: loyaltyProfile.phone,
        guestAccessToken: loyaltyProfile.guestAccessToken,
      });
      localStorage.removeItem(LOYALTY_KEY(slug));
      setLoyaltyProfile(null);
      toast.success('Opted out of loyalty');
      setLoyaltyOpen(false);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not opt out');
    } finally {
      setBusy(false);
    }
  };

  if (!showReserve && !showWait && !showLoyalty) return null;

  return (
    <>
      <div className="px-6 py-3 flex flex-wrap gap-2" style={{ borderBottom: '1px solid var(--line)' }}>
        {showReserve && (
          <Button
            onClick={() => {
              reserveForm.setFieldsValue({ partySize: 2, date: dayjs() });
              setReserveOpen(true);
            }}
          >
            Reserve a table
          </Button>
        )}
        {showWait && (
          <Button onClick={() => setWaitOpen(true)}>Join waitlist</Button>
        )}
        {showLoyalty && (
          <Button onClick={() => setLoyaltyOpen(true)}>
            {loyaltyProfile ? 'Loyalty rewards' : 'Join loyalty'}
          </Button>
        )}
      </div>

      <Modal
        title="Reserve a table"
        open={reserveOpen}
        onCancel={() => setReserveOpen(false)}
        onOk={submitReserve}
        confirmLoading={busy}
        okText="Confirm reservation"
      >
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          Times shown in {timeZone}. A booking reference is issued after confirmation.
        </p>
        <Form form={reserveForm} layout="vertical" initialValues={{ partySize: 2, date: dayjs() }}>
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
            <DatePicker className="w-full" disabledDate={(d) => d && d.isBefore(dayjs(), 'day')} />
          </Form.Item>
          <Form.Item name="time" label="Available time" rules={[{ required: true }]}>
            <Select
              loading={loadingSlots}
              placeholder={loadingSlots ? 'Loading times' : 'Select a time'}
              options={availableTimes}
              notFoundContent={loadingSlots ? 'Loading…' : 'No tables available'}
            />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        title="Join waitlist"
        open={waitOpen}
        onCancel={() => setWaitOpen(false)}
        onOk={submitWait}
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
        title="Loyalty"
        open={loyaltyOpen}
        onCancel={() => setLoyaltyOpen(false)}
        footer={null}
      >
        <p className="text-sm mb-3" style={{ color: 'var(--muted)' }}>
          Optional. You can book, queue, order, and pay without joining. Phone alone cannot open another guest’s history.
        </p>
        {loyaltyProfile?.guestAccessToken ? (
          <div className="space-y-3">
            <p className="text-sm" style={{ color: 'var(--ink)' }}>
              Signed in as {loyaltyProfile.name || loyaltyProfile.phone}
              {typeof loyaltyProfile.pointsBalance === 'number' ? ` · ${loyaltyProfile.pointsBalance} points` : ''}
            </p>
            <Form form={lookupForm} layout="vertical" initialValues={{
              phone: loyaltyProfile.phone,
              guestAccessToken: loyaltyProfile.guestAccessToken,
            }}
            >
              <Form.Item name="phone" label="Phone" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="guestAccessToken" label="Loyalty access code" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <div className="flex gap-2">
                <Button type="primary" loading={busy} onClick={lookup}>Refresh history</Button>
                <Button danger loading={busy} onClick={optOut}>Opt out</Button>
              </div>
            </Form>
          </div>
        ) : (
          <div className="space-y-4">
            <Form form={loyaltyForm} layout="vertical">
              <Form.Item name="name" label="Name" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="phone" label="Phone" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="confirmOptIn" valuePropName="checked" rules={[{
                validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm to enroll'))),
              }]}
              >
                <Checkbox>I want to join this restaurant’s loyalty program</Checkbox>
              </Form.Item>
              <Button type="primary" loading={busy} onClick={enroll}>Join loyalty</Button>
            </Form>
            <Form form={lookupForm} layout="vertical">
              <p className="text-sm font-medium" style={{ color: 'var(--ink)' }}>Already enrolled?</p>
              <Form.Item name="phone" label="Phone" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Form.Item name="guestAccessToken" label="Loyalty access code" rules={[{ required: true }]}>
                <Input />
              </Form.Item>
              <Button loading={busy} onClick={lookup}>View my rewards</Button>
            </Form>
          </div>
        )}
      </Modal>

      <Modal
        title={confirmation?.kind === 'loyalty' ? 'Loyalty access code' : 'Booking confirmed'}
        open={Boolean(confirmation)}
        onOk={() => setConfirmation(null)}
        onCancel={() => setConfirmation(null)}
        okText="Done"
        cancelButtonProps={{ style: { display: 'none' } }}
      >
        {confirmation?.kind === 'loyalty' ? (
          <div className="space-y-2 text-sm" style={{ color: 'var(--ink)' }}>
            <p>Keep this access code. You need it with your phone to view points.</p>
            <p className="font-mono break-all panel p-3">{confirmation.accessCode}</p>
          </div>
        ) : confirmation ? (
          <div className="space-y-2 text-sm" style={{ color: 'var(--ink)' }}>
            <p>Reference <strong>{confirmation.reference}</strong></p>
            <p>{confirmation.guestName} · party of {confirmation.partySize}</p>
            <p>{dayjs(confirmation.startsAt).format('ddd, D MMM YYYY · HH:mm')}</p>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
