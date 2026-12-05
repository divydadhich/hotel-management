import { Skeleton } from 'antd';

/** Route-level placeholder while a lazy page chunk loads. */
export const RouteFallback = () => (
  <div className="route-fallback" role="status" aria-live="polite" aria-busy="true">
    <span className="sr-only">Loading page</span>
    <Skeleton active title={{ width: '40%' }} paragraph={{ rows: 2 }} />
    <div className="route-fallback-grid">
      <Skeleton.Button active block style={{ height: 96, borderRadius: 12 }} />
      <Skeleton.Button active block style={{ height: 96, borderRadius: 12 }} />
      <Skeleton.Button active block style={{ height: 96, borderRadius: 12 }} />
      <Skeleton.Button active block style={{ height: 96, borderRadius: 12 }} />
    </div>
    <Skeleton active paragraph={{ rows: 6 }} />
  </div>
);

export default RouteFallback;
