import { Menu, Layout, Drawer } from 'antd';
import {
  LayoutDashboard,
  Building2,
  Users,
  UtensilsCrossed,
  QrCode,
  ClipboardList,
  Settings,
  Crown,
  ChefHat,
  Percent,
  Star,
  ConciergeBell,
  Sparkles,
  LayoutGrid,
  Package,
  CalendarClock,
} from 'lucide-react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { ROLES, APP_NAME, ROLE_DASHBOARD_ROUTES } from '../../utils/constants';

const { Sider } = Layout;

const getMenuItems = (role) => {
  const menus = {
    [ROLES.SUPER_ADMIN]: [
      { key: '/super/dashboard', icon: <LayoutDashboard size={18} strokeWidth={2} />, label: 'Overview' },
      { key: '/super/tenants', icon: <Building2 size={18} strokeWidth={2} />, label: 'Tenants & Properties' },
      { key: '/super/data', icon: <ClipboardList size={18} />, label: 'Data Management' },
      { key: '/super/plans', icon: <Crown size={18} strokeWidth={2} />, label: 'Subscription Plans' },
    ],
    [ROLES.OWNER]: [
      { key: '/dashboard', icon: <LayoutDashboard size={18} strokeWidth={2} />, label: 'Operations & KPIs' },
      { key: '/data-archives', icon: <Package size={18} />, label: 'Data Archives & Logs' },
      { key: '/shift-reports', icon: <ClipboardList size={18} strokeWidth={2} />, label: 'Shift Reports' },
      { key: '/repeat-customers', icon: <Users size={18} strokeWidth={2} />, label: 'Repeat Customers' },
      { key: '/floor', icon: <LayoutGrid size={18} strokeWidth={2} />, label: 'Floor & POS' },
      { key: '/reservations', icon: <CalendarClock size={18} strokeWidth={2} />, label: 'Reservations & Waitlist' },
      { key: '/orders', icon: <ClipboardList size={18} strokeWidth={2} />, label: 'Live Orders' },
      { key: '/menu', icon: <UtensilsCrossed size={18} strokeWidth={2} />, label: 'Digital Menu' },
      { key: '/inventory', icon: <Package size={18} strokeWidth={2} />, label: 'Inventory & Food Cost' },
      { key: '/tables', icon: <QrCode size={18} strokeWidth={2} />, label: 'Tables & QR Codes' },
      { key: '/staff', icon: <Users size={18} strokeWidth={2} />, label: 'Staff Roster' },
      { key: '/coupons', icon: <Percent size={18} strokeWidth={2} />, label: 'Promotions & Coupons' },
      { key: '/reviews', icon: <Star size={18} strokeWidth={2} />, label: 'Guest Feedback' },
      { key: '/profile', icon: <Settings size={18} strokeWidth={2} />, label: 'Property Settings' },
    ],
    [ROLES.RECEPTIONIST]: [
      { key: '/floor', icon: <LayoutGrid size={18} strokeWidth={2} />, label: 'Floor board' },
      { key: '/reservations', icon: <CalendarClock size={18} strokeWidth={2} />, label: 'Reservations & Waitlist' },
      { key: '/receptionist', icon: <ConciergeBell size={18} strokeWidth={2} />, label: 'Front Desk Orders' },
      { key: '/tables', icon: <QrCode size={18} strokeWidth={2} />, label: 'Table Sessions' },
    ],
    [ROLES.KITCHEN]: [
      { key: '/kitchen', icon: <ChefHat size={18} strokeWidth={2} />, label: 'Kitchen Display (KDS)' },
    ],
  };

  if (role === 'chef') return menus[ROLES.KITCHEN];

  const aliases = {
    cashier: [
      { key: '/floor', icon: <LayoutGrid size={18} strokeWidth={2} />, label: 'Floor & checkout' },
      { key: '/receptionist', icon: <ConciergeBell size={18} strokeWidth={2} />, label: 'Order desk' },
    ],
    waiter: [
      { key: '/floor', icon: <LayoutGrid size={18} strokeWidth={2} />, label: 'Floor & POS' },
      { key: '/receptionist', icon: <ConciergeBell size={18} strokeWidth={2} />, label: 'Order desk' },
    ],
    manager: [
      { key: '/floor', icon: <LayoutGrid size={18} strokeWidth={2} />, label: 'Floor board' },
      { key: '/reservations', icon: <CalendarClock size={18} strokeWidth={2} />, label: 'Reservations & Waitlist' },
      { key: '/repeat-customers', icon: <Users size={18} strokeWidth={2} />, label: 'Repeat Customers' },
      { key: '/orders', icon: <ClipboardList size={18} strokeWidth={2} />, label: 'Orders' },
      { key: '/data-archives', icon: <Package size={18} />, label: 'Data Archives & Logs' },
      { key: '/shift-reports', icon: <ClipboardList size={18} strokeWidth={2} />, label: 'Shift Reports' },
      { key: '/inventory', icon: <Package size={18} strokeWidth={2} />, label: 'Inventory & Food Cost' },
    ],
    accountant: [
      { key: '/dashboard', icon: <LayoutDashboard size={18} strokeWidth={2} />, label: 'Revenue' },
      { key: '/data-archives', icon: <Package size={18} />, label: 'Data Archives & Logs' },
      { key: '/shift-reports', icon: <ClipboardList size={18} strokeWidth={2} />, label: 'Shift Reports' },
    ],
    housekeeping: [{ key: '/staff-account', icon: <Users size={18} strokeWidth={2} />, label: 'My account' }],
  };

  if (aliases[role]) return aliases[role];
  return menus[role] || [{
    key: ROLE_DASHBOARD_ROUTES[role] || '/staff-account',
    icon: <LayoutDashboard size={18} strokeWidth={2} />,
    label: 'Home',
  }];
};

const Sidebar = ({ collapsed, mobileOpen, onClose }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useSelector((state) => state.auth);
  const items = getMenuItems(user?.role);
  const selectedKey =
    items.find((item) => location.pathname === item.key || location.pathname.startsWith(`${item.key}/`))?.key ||
    items[0]?.key ||
    '';

  const renderContent = (isCollapsed) => (
    <div className="dashboard-sidebar-content flex flex-col h-full select-none">
      <div className="dashboard-brand flex h-16 items-center gap-3 px-5 flex-shrink-0">
        <div className="dashboard-brand-mark" aria-hidden>
          <Sparkles size={18} strokeWidth={2.2} />
        </div>
        {!isCollapsed && (
          <div className="min-w-0">
            <h1 className="dashboard-brand-name truncate">{APP_NAME}</h1>
            <p className="dashboard-brand-caption">Operations</p>
          </div>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-1.5" aria-label="Staff navigation">
        <Menu
          mode="inline"
          selectedKeys={[selectedKey]}
          items={items}
          onClick={({ key }) => {
            navigate(key);
            onClose?.();
          }}
          style={{ background: 'transparent', border: 'none' }}
        />
      </nav>

      {!isCollapsed && user?.name && (
        <div className="dashboard-sidebar-footer">
          <p className="m-0 font-semibold truncate" style={{ color: 'var(--ink)' }}>{user.name}</p>
          <p className="m-0 mt-1 truncate capitalize">{user.role?.replace('_', ' ')}</p>
        </div>
      )}
    </div>
  );

  return (
    <>
      <Sider
        collapsed={collapsed}
        width={250}
        collapsedWidth={76}
        className="dashboard-sidebar dashboard-sidebar-desktop"
        style={{
          position: 'fixed',
          height: '100vh',
          left: 0,
          top: 0,
          bottom: 0,
          zIndex: 100,
        }}
        aria-label="Desktop navigation"
      >
        {renderContent(collapsed)}
      </Sider>
      <Drawer
        placement="left"
        width={280}
        open={mobileOpen}
        onClose={onClose}
        closable={false}
        destroyOnClose={false}
        styles={{ body: { padding: 0 } }}
        className="dashboard-mobile-drawer"
        aria-label="Mobile navigation"
      >
        {renderContent(false)}
      </Drawer>
    </>
  );
};

export default Sidebar;









































































