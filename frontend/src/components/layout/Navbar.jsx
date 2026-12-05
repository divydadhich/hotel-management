import { Avatar, Badge, Dropdown, Space, Typography } from 'antd';
import {
  PanelLeftClose,
  PanelLeft,
  Menu,
  Bell,
  Settings,
  LogOut,
  Building,
} from 'lucide-react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate } from 'react-router-dom';
import { toggleSidebar, markNotificationsRead } from '../../store/slices/uiSlice';
import { logoutUser } from '../../store/slices/authSlice';
import { getInitials } from '../../utils/formatters';
import ThemeToggle from '../common/ThemeToggle';
import toast from 'react-hot-toast';

const { Text } = Typography;

const Navbar = ({ onMenuClick, menuButtonRef }) => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { sidebarCollapsed, notifications } = useSelector((state) => state.ui);
  const { user } = useSelector((state) => state.auth);
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const handleLogout = async () => {
    const result = await dispatch(logoutUser());
    if (logoutUser.rejected.match(result)) return toast.error(result.payload || 'Please retry sign out');
    toast.success('Signed out safely');
    navigate('/login');
  };

  const userMenuItems = [
    {
      key: 'profile',
      icon: <Settings size={15} strokeWidth={2} />,
      label: user?.role === 'owner' ? 'Property settings' : 'My account',
      onClick: () => navigate(user?.role === 'owner' ? '/profile' : '/staff-account'),
    },
    { type: 'divider' },
    {
      key: 'logout',
      icon: <LogOut size={15} strokeWidth={2} />,
      label: 'Sign Out',
      danger: true,
      onClick: handleLogout,
    },
  ];

  const roleLabels = {
    super_admin: 'Platform Super Admin',
    owner: 'Property Owner',
    receptionist: 'Reception & Front Desk',
    kitchen: 'Kitchen Operations',
    chef: 'Kitchen Chef',
    cashier: 'Cash Desk',
    waiter: 'Table Service',
    manager: 'Operations Manager',
    accountant: 'Revenue',
    housekeeping: 'Housekeeping',
  };

  return (
    <header className="dashboard-navbar sticky top-0 z-40 flex items-center justify-between px-4 sm:px-6">
      <div className="flex items-center gap-3 min-w-0">
        <button
          ref={menuButtonRef}
          type="button"
          aria-label="Toggle navigation"
          className="theme-toggle flex-shrink-0"
          onClick={() => {
            if (window.matchMedia('(max-width: 767px)').matches) {
              onMenuClick?.();
            } else {
              dispatch(toggleSidebar());
            }
          }}
        >
          <span className="hidden sm:inline-flex desktop-nav-toggle" aria-hidden>
            {sidebarCollapsed ? <PanelLeft size={18} strokeWidth={2} /> : <PanelLeftClose size={18} strokeWidth={2} />}
          </span>
          <span className="inline-flex sm:hidden mobile-nav-toggle" aria-hidden>
            <Menu size={18} strokeWidth={2} />
          </span>
        </button>

        <div className="flex items-center gap-2 min-w-0">
          <div className="hidden sm:flex items-center justify-center w-7 h-7 rounded-lg flex-shrink-0" style={{ background: 'var(--brand-soft)', color: 'var(--brand)' }}>
            <Building size={14} strokeWidth={2} aria-hidden />
          </div>
          <div className="min-w-0">
            <span className="block text-[13px] font-semibold leading-tight truncate" style={{ color: 'var(--ink)' }}>
              {user?.name || 'Workspace User'}
            </span>
            <span className="block text-[11px] font-medium leading-none truncate" style={{ color: 'var(--muted)' }}>
              {roleLabels[user?.role] || user?.role}
            </span>
          </div>
        </div>
      </div>

      <Space size="middle" className="items-center flex-shrink-0">
        <ThemeToggle size="sm" />

        <Badge count={unreadCount > 0 ? unreadCount : 0} size="small" color="var(--brand)" overflowCount={9}>
          <button
            type="button"
            aria-label={unreadCount > 0 ? `${unreadCount} unread notifications` : 'Notifications'}
            onClick={() => {
              if (unreadCount > 0) {
                dispatch(markNotificationsRead());
                toast('Notifications marked as read');
              } else {
                toast('Inbox is up to date');
              }
            }}
            className="theme-toggle"
          >
            <Bell size={17} strokeWidth={2} aria-hidden />
          </button>
        </Badge>

        <Dropdown menu={{ items: userMenuItems }} placement="bottomRight" trigger={['click']}>
          <button
            type="button"
            className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 border border-transparent hover:border-[var(--line)]"
            style={{ background: 'transparent', cursor: 'pointer' }}
            aria-label="Account menu"
          >
            <Avatar
              size={34}
              style={{
                backgroundColor: 'var(--brand)',
                color: '#ffffff',
                fontWeight: 600,
                fontSize: 12,
              }}
              src={user?.avatar}
            >
              {getInitials(user?.name)}
            </Avatar>
            <div className="hidden md:block text-left min-w-0 max-w-[140px]">
              <Text className="block text-[12px] font-semibold leading-tight truncate" style={{ color: 'var(--ink)' }}>
                {user?.name}
              </Text>
              <Text className="block text-[10px] leading-tight truncate" style={{ color: 'var(--muted)' }}>
                {user?.email}
              </Text>
            </div>
          </button>
        </Dropdown>
      </Space>
    </header>
  );
};

export default Navbar;
