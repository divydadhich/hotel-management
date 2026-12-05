import { Card, Skeleton } from 'antd';
import { TrendingUp, TrendingDown } from 'lucide-react';

const StatCard = ({
  title,
  value,
  icon,
  change,
  changeType = 'up',
  color = 'var(--brand)',
  loading = false,
  prefix,
  subtitle,
}) => {
  if (loading) {
    return (
      <Card className="rounded-xl panel border-0" styles={{ body: { padding: 16 } }}>
        <Skeleton active paragraph={{ rows: 1 }} title={{ width: '55%' }} />
      </Card>
    );
  }

  const isPositive = changeType === 'up';

  return (
    <Card className="rounded-xl panel border-0 hover:border-[var(--line-strong)] transition-colors duration-200" styles={{ body: { padding: 16 } }}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold tracking-wider uppercase mb-1.5 truncate" style={{ color: 'var(--muted)' }}>
            {title}
          </p>
          <div className="text-[22px] sm:text-[24px] font-bold tracking-tight leading-none font-mono" style={{ color: 'var(--ink)' }}>
            {prefix && <span className="text-[17px] mr-1 font-sans font-normal" style={{ color: 'var(--muted)' }}>{prefix}</span>}
            {value ?? '—'}
          </div>

          <div className="flex items-center gap-2 mt-2.5">
            {change !== undefined && change !== null ? (
              <span
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold tracking-tight"
                style={{
                  background: isPositive ? 'var(--brand-soft)' : 'color-mix(in srgb, var(--danger) 12%, transparent)',
                  color: isPositive ? 'var(--success)' : 'var(--danger)',
                }}
              >
                {isPositive ? <TrendingUp size={12} strokeWidth={2.5} aria-hidden /> : <TrendingDown size={12} strokeWidth={2.5} aria-hidden />}
                <span>{Math.abs(change)}%</span>
                <span className="sr-only">{isPositive ? 'increase' : 'decrease'}</span>
              </span>
            ) : null}
            <span className="text-[11px] truncate" style={{ color: 'var(--muted)' }}>
              {subtitle || (change !== undefined && change !== null ? 'vs previous day' : '')}
            </span>
          </div>
        </div>

        {icon && (
          <div
            className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
            style={{
              color,
              background: 'var(--brand-soft)',
              border: '1px solid var(--line)',
            }}
            aria-hidden
          >
            {icon}
          </div>
        )}
      </div>
    </Card>
  );
};

export default StatCard;
