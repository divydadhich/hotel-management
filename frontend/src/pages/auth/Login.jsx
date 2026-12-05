import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { loginUser } from '../../store/slices/authSlice';

export default function Login() {
  const dispatch = useDispatch();
  const { isLoading, error } = useSelector((state) => state.auth);

  return (
    <Card className="login-card" bordered={false}>
      <div className="login-intro">
        <p className="login-eyebrow">STAFF ACCESS</p>
        <Typography.Title level={2} className="!mb-1">
          Staff sign in
        </Typography.Title>
        <Typography.Paragraph type="secondary" className="!mb-0 text-xs">
          Use your property credentials. Guests should scan a table QR instead.
        </Typography.Paragraph>
      </div>

      {error && (
        <Alert
          type="error"
          showIcon
          role="alert"
          message={error}
          className="mb-4"
        />
      )}

      <Form
        layout="vertical"
        requiredMark={false}
        onFinish={({ email, password, propertySlug }) =>
          dispatch(
            loginUser({
              email,
              password,
              ...(propertySlug?.trim() && { propertySlug: propertySlug.trim() }),
            })
          )
        }
      >
        <Form.Item
          label="Email"
          name="email"
          rules={[{ required: true, type: 'email', message: 'Enter a valid email address' }]}
        >
          <Input autoComplete="username" type="email" size="large" autoFocus />
        </Form.Item>
        <Form.Item
          label="Password"
          name="password"
          rules={[{ required: true, message: 'Password is required' }]}
        >
          <Input.Password autoComplete="current-password" size="large" />
        </Form.Item>
        <Form.Item
          label="Property slug (optional)"
          name="propertySlug"
          extra="Enter your property's menu URL slug if you use this email at multiple properties."
        >
          <Input autoCapitalize="none" spellCheck={false} size="large" placeholder="e.g. royal-palace" />
        </Form.Item>
        <Button htmlType="submit" type="primary" block size="large" loading={isLoading}>
          Sign in
        </Button>
      </Form>

      <p className="mt-4 text-sm" style={{ color: 'var(--muted)' }}>
        Dining as a guest?{' '}
        <Link to="/demo/customer" style={{ color: 'var(--brand)', fontWeight: 600 }}>
          Open a restaurant menu
        </Link>
      </p>
    </Card>
  );
}
