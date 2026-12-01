import { Alert, Button, Card, Form, Input, Typography } from 'antd';
import { useDispatch, useSelector } from 'react-redux';
import { Link } from 'react-router-dom';
import { loginUser } from '../../store/slices/authSlice';

export default function Login() {
  const dispatch = useDispatch();
  const { isLoading, error } = useSelector(state => state.auth);

  return (
    <Card className="login-card">
      <Typography.Title level={2}>Staff sign in</Typography.Title>
      {error && <Alert type="error" showIcon message={error} className="mb-4" />}
      <Form layout="vertical" onFinish={({ email, password, propertySlug }) =>
        dispatch(loginUser({ email, password, ...(propertySlug?.trim() && { propertySlug: propertySlug.trim() }) }))}>
        <Form.Item label="Email" name="email" rules={[{ required: true, type: 'email' }]}>
          <Input autoComplete="username" type="email" />
        </Form.Item>
        <Form.Item label="Password" name="password" rules={[{ required: true }]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item label="Property slug (optional)" name="propertySlug"
          extra="Enter your property's menu URL slug if you use this email at multiple properties.">
          <Input autoCapitalize="none" spellCheck={false} />
        </Form.Item>
        <Button htmlType="submit" type="primary" block loading={isLoading}>Sign in</Button>
      </Form>
      <p className="mt-4"><Link to="/demo/customer">Open a restaurant menu</Link></p>
    </Card>
  );
}