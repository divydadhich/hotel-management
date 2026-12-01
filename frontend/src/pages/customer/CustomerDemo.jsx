import { Button, Card, Form, Input } from 'antd';
import { useNavigate } from 'react-router-dom';

export default function CustomerDemo() {
  const navigate = useNavigate();
  return <main className="mx-auto max-w-md p-5"><Card title="Open a restaurant menu">
    <Form layout="vertical" onFinish={({ slug }) => navigate('/menu/' + encodeURIComponent(slug.trim().toLowerCase()))}>
      <Form.Item name="slug" label="Property slug" extra="You can also scan the QR code on your table to order."
        rules={[{ required: true, pattern: /^[a-z0-9-]+$/i, message: 'Enter the slug from the restaurant’s menu URL.' }]}>
        <Input autoCapitalize="none" spellCheck={false} />
      </Form.Item>
      <Button type="primary" htmlType="submit">Open menu</Button>
    </Form>
  </Card></main>;
}