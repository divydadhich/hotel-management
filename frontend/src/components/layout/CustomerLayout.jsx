import { Outlet } from 'react-router-dom';

const CustomerLayout = () => (
  <div className="customer-shell">
    <Outlet />
  </div>
);

export default CustomerLayout;
