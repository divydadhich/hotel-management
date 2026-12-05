import { Inbox, Plus } from 'lucide-react';
import { Button } from 'antd';

const EmptyState = ({
  title = 'No records found',
  description = 'Get started by creating your first record in this view.',
  action,
  actionText = 'Create New',
  icon: CustomIcon,
  retry,
  retryText = 'Try again',
}) => {
  const IconComponent = CustomIcon || Inbox;

  return (
    <div className="flex flex-col items-center justify-center py-12 px-4 text-center max-w-sm mx-auto" role="status">
      <div
        className="w-12 h-12 rounded-xl flex items-center justify-center mb-3.5"
        style={{
          background: 'var(--brand-soft)',
          border: '1px solid var(--line)',
          color: 'var(--muted)',
        }}
      >
        <IconComponent size={22} strokeWidth={1.75} aria-hidden />
      </div>
      <h3 className="font-semibold text-sm mb-1" style={{ color: 'var(--ink)' }}>{title}</h3>
      {description && (
        <p className="text-xs leading-relaxed mb-4" style={{ color: 'var(--muted)' }}>
          {description}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {retry && (
          <Button onClick={retry} className="rounded-lg font-medium text-xs h-9 px-4">
            {retryText}
          </Button>
        )}
        {action && (
          <Button
            type="primary"
            onClick={action}
            icon={<Plus size={14} strokeWidth={2.5} aria-hidden />}
            className="rounded-lg font-medium text-xs h-9 px-4"
          >
            {actionText}
          </Button>
        )}
      </div>
    </div>
  );
};

export default EmptyState;
