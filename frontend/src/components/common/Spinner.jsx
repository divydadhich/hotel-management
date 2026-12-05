import { Spin } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';

const antIcon = <LoadingOutlined style={{ fontSize: 36, color: 'var(--brand)' }} spin />;

export const FullPageSpinner = () => (
  <div
    className="fixed inset-0 flex flex-col items-center justify-center z-50"
    style={{ background: 'color-mix(in srgb, var(--page) 88%, transparent)', backdropFilter: 'blur(6px)' }}
    role="status"
    aria-live="polite"
    aria-busy="true"
  >
    <Spin indicator={antIcon} />
    <p className="mt-4 font-medium text-sm" style={{ color: 'var(--muted)' }}>
      Preparing workspace...
    </p>
  </div>
);

export const InlineSpinner = ({ size = 'default', text = 'Loading...' }) => (
  <div className="flex flex-col items-center justify-center p-12" role="status" aria-live="polite" aria-busy="true">
    <Spin size={size} />
    {text && <p className="mt-3 text-xs" style={{ color: 'var(--muted)' }}>{text}</p>}
  </div>
);

export default FullPageSpinner;
