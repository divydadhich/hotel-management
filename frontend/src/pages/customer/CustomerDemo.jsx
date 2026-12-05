import { Button, Card, Form, Input } from 'antd';
import { Link, useNavigate } from 'react-router-dom';
import ThemeToggle from '../../components/common/ThemeToggle';

export default function CustomerDemo() {
  const navigate = useNavigate();
  return (
    <main className="mx-auto max-w-md p-5 min-h-screen" style={{ background: 'var(--page)' }}>
      <div className="flex items-center justify-between mb-5">
        <Link to="/login" className="text-xs font-semibold" style={{ color: 'var(--brand)' }}>
          Staff sign in
        </Link>
        <ThemeToggle size="sm" />
      </div>
      <Card title="Open a restaurant menu" className="panel border-0">
        <Form
          layout="vertical"
          onFinish={({ slug }) => navigate('/menu/' + encodeURIComponent(slug.trim().toLowerCase()))}
        >
          <Form.Item
            name="slug"
            label="Property slug"
            extra="Browse without ordering, or scan the QR on your table to place an order."
            rules={[{ required: true, pattern: /^[a-z0-9-]+$/i, message: 'Enter the slug from the restaurant’s menu URL.' }]}
          >
            <Input autoCapitalize="none" spellCheck={false} size="large" placeholder="e.g. royal-palace" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block size="large">
            Open menu
          </Button>
        </Form>
      </Card>
    </main>
  );
}
