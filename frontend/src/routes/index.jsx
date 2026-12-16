import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import ProtectedRoute from './ProtectedRoute';
import DashboardLayout from '../components/layout/DashboardLayout';
import AuthLayout from '../components/layout/AuthLayout';
import CustomerLayout from '../components/layout/CustomerLayout';
import { RouteFallback } from '../components/common/PageSkeleton';
import { ROLES, ROLE_DASHBOARD_ROUTES } from '../utils/constants';

// Public guest paths stay eager so QR menu is usable without waiting on staff chunks.
import Login from '../pages/auth/Login';
import CustomerMenu from '../pages/customer/CustomerMenu';
import CustomerDemo from '../pages/customer/CustomerDemo';
import NotFound from '../pages/NotFound';
import Unauthorized from '../pages/Unauthorized';

const Records = lazy(() => import('../pages/Records'));
const SuperAdminDashboard = lazy(() => import('../pages/super-admin/SuperAdminDashboard'));
const TenantList = lazy(() => import('../pages/super-admin/TenantList'));
const TenantCreate = lazy(() => import('../pages/super-admin/TenantCreate'));
const SubscriptionPlans = lazy(() => import('../pages/super-admin/SubscriptionPlans'));
const OwnerDashboard = lazy(() => import('../pages/owner/OwnerDashboard'));
const MenuManagement = lazy(() => import('../pages/owner/MenuManagement'));
const TableManagement = lazy(() => import('../pages/owner/TableManagement'));
const OrderManagement = lazy(() => import('../pages/owner/OrderManagement'));
const StaffManagement = lazy(() => import('../pages/owner/StaffManagement'));
const CouponManagement = lazy(() => import('../pages/owner/CouponManagement'));
const ReviewManagement = lazy(() => import('../pages/owner/ReviewManagement'));
const BusinessProfile = lazy(() => import('../pages/owner/BusinessProfile'));
const ReceptionistDashboard = lazy(() => import('../pages/receptionist/ReceptionistDashboard'));
const KitchenDashboard = lazy(() => import('../pages/kitchen/KitchenDashboard'));
const FloorBoard = lazy(() => import('../pages/floor/FloorBoard'));
const WaiterPOS = lazy(() => import('../pages/floor/WaiterPOS'));
const TableCheckout = lazy(() => import('../pages/floor/TableCheckout'));
const InventoryManagement = lazy(() => import('../pages/owner/InventoryManagement'));
const ShiftReports = lazy(() => import('../pages/owner/ShiftReports'));
const RepeatCustomers = lazy(() => import('../pages/owner/RepeatCustomers'));
const ReservationsWaitlist = lazy(() => import('../pages/receptionist/ReservationsWaitlist'));

const AuthRedirect = ({ children }) => {
  const { isAuthenticated, user } = useSelector((state) => state.auth);
  if (isAuthenticated && user) {
    return <Navigate to={ROLE_DASHBOARD_ROUTES[user.role] || '/dashboard'} replace />;
  }
  return children;
};

function StaffAccount() {
  const user = useSelector((state) => state.auth.user);
  return (
    <section className="panel p-6" aria-label="Staff account">
      <h1 className="page-title">{user?.name}</h1>
      <p className="page-subtitle">{user?.email}</p>
      <p className="mt-3 text-sm capitalize" style={{ color: 'var(--ink)' }}>Role: {user?.role}</p>
    </section>
  );
}

const Lazy = ({ children }) => <Suspense fallback={<RouteFallback />}>{children}</Suspense>;

const AppRoutes = () => (
  <Routes>
    <Route element={<CustomerLayout />}>
      <Route path="/demo/customer" element={<CustomerDemo />} />
      <Route path="/menu/:slug/table/:token" element={<CustomerMenu />} />
      <Route path="/menu/:slug" element={<CustomerMenu />} />
    </Route>

    <Route element={<AuthLayout />}>
      <Route
        path="/login"
        element={
          <AuthRedirect>
            <Login />
          </AuthRedirect>
        }
      />
    </Route>

    <Route
      element={
        <ProtectedRoute>
          <DashboardLayout />
        </ProtectedRoute>
      }
    >
      <Route path="/super/data" element={<ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}><Lazy><Records admin /></Lazy></ProtectedRoute>} />
      <Route path="/data-archives" element={<ProtectedRoute allowedRoles={[ROLES.OWNER, 'manager', 'accountant']}><Lazy><Records /></Lazy></ProtectedRoute>} />
      <Route path="/staff-account"  element={<StaffAccount />} />

      <Route
        path="/super/dashboard"
        element={
          <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
            <Lazy><SuperAdminDashboard /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/super/tenants"
        element={
          <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
            <Lazy><TenantList /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/super/tenants/new"
        element={
          <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
            <Lazy><TenantCreate /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/super/plans"
        element={
          <ProtectedRoute allowedRoles={[ROLES.SUPER_ADMIN]}>
            <Lazy><SubscriptionPlans /></Lazy>
          </ProtectedRoute>
        }
      />

      <Route
        path="/dashboard"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, 'accountant']}>
            <Lazy><OwnerDashboard /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/shift-reports"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, 'manager', 'accountant']}>
            <Lazy><ShiftReports /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/repeat-customers"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, 'manager']}>
            <Lazy><RepeatCustomers /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/reservations"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, ROLES.RECEPTIONIST, 'manager', 'waiter']}>
            <Lazy><ReservationsWaitlist /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/menu"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER]}>
            <Lazy><MenuManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/inventory"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, 'manager']}>
            <Lazy><InventoryManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/tables"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, ROLES.RECEPTIONIST]}>
            <Lazy><TableManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/orders"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, 'manager']}>
            <Lazy><OrderManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/staff"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER]}>
            <Lazy><StaffManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/coupons"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER]}>
            <Lazy><CouponManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/reviews"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER]}>
            <Lazy><ReviewManagement /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/profile"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER]}>
            <Lazy><BusinessProfile /></Lazy>
          </ProtectedRoute>
        }
      />

      <Route
        path="/floor"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, ROLES.RECEPTIONIST, 'manager', 'cashier', 'waiter']}>
            <Lazy><FloorBoard /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/floor/:tableId/order"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, ROLES.RECEPTIONIST, 'manager', 'cashier', 'waiter']}>
            <Lazy><WaiterPOS /></Lazy>
          </ProtectedRoute>
        }
      />
      <Route
        path="/floor/:tableId/bill"
        element={
          <ProtectedRoute allowedRoles={[ROLES.OWNER, ROLES.RECEPTIONIST, 'manager', 'cashier', 'waiter']}>
            <Lazy><TableCheckout /></Lazy>
          </ProtectedRoute>
        }
      />

      <Route
        path="/receptionist"
        element={
          <ProtectedRoute allowedRoles={[ROLES.RECEPTIONIST, 'cashier', 'waiter']}>
            <Lazy><ReceptionistDashboard /></Lazy>
          </ProtectedRoute>
        }
      />

      <Route
        path="/kitchen"
        element={
          <ProtectedRoute allowedRoles={[ROLES.KITCHEN, 'chef']}>
            <Lazy><KitchenDashboard /></Lazy>
          </ProtectedRoute>
        }
      />
    </Route>

    <Route path="/" element={<Navigate to="/login" replace />} />
    <Route path="/unauthorized" element={<Unauthorized />} />
    <Route path="*" element={<NotFound />} />
  </Routes>
);

export default AppRoutes;









































































