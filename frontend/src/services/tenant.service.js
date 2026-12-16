import api from './api';

const tenantService = {
  // Super Admin
  fetchTenants: async (params = {}) => {
    const { data } = await api.get('/super/tenants', { params });
    return data;
  },

  createTenant: async (payload) => {
    const { data } = await api.post('/super/tenants', payload);
    return data;
  },

  updateTenant: async (id, payload) => {
    const { data } = await api.put(`/super/tenants/${id}`, payload);
    return data;
  },

  toggleStatus: async (id, payload) => {
    const { data } = await api.patch(`/super/tenants/${id}/status`, payload);
    return data;
  },

  getPlans: async () => {
    const { data } = await api.get('/super/plans');
    return data;
  },

  createPlan: async (payload) => {
    const { data } = await api.post('/super/plans', payload);
    return data;
  },

  updatePlan: async (id, payload) => {
    const { data } = await api.put(`/super/plans/${id}`, payload);
    return data;
  },

  deletePlan: async (id) => {
    const { data } = await api.delete(`/super/plans/${id}`);
    return data;
  },

  getPlatformStats: async () => {
    const { data } = await api.get('/super/stats');
    return data;
  },

  // Tenant / Owner Profile
  getMyTenantProfile: async () => {
    const { data } = await api.get('/tenants/me');
    return data;
  },

  updateMyTenantProfile: async (payload) => {
    const { data } = await api.put('/tenants/me', payload);
    return data;
  },

  // Public Customer Endpoints
  getPublicMenu: async (slug) => {
    const { data } = await api.get(`/public/menu/${slug}`);
    return data;
  },

  verifyTable: async (slug, token) => {
    const { data } = await api.get(`/public/menu/${slug}/table/${token}`);
    return data;
  },

  publicPlaceOrder: async (payload) => {
    const { data } = await api.post('/public/orders', payload);
    return data;
  },

  getPublicOrderStatus: async (orderId) => {
    const { data } = await api.get(`/public/orders/${orderId}/status`);
    return data;
  },

  validateCoupon: async (payload) => {
    const { data } = await api.post('/coupons/validate', payload);
    return data;
  },

  submitReview: async (payload) => {
    const { data } = await api.post('/reviews/submit', payload);
    return data;
  },

  // Payments
  createPaymentOrder: async (payload) => {
    const { data } = await api.post('/payments/create-order', payload);
    return data;
  },

  verifyPayment: async (payload) => {
    const { data } = await api.post('/payments/verify', payload);
    return data;
  },

  // Menu Management
  getCategories: async () => {
    const { data } = await api.get('/menu/categories');
    return data;
  },

  createCategory: async (payload) => {
    const { data } = await api.post('/menu/categories', payload);
    return data;
  },

  updateCategory: async (id, payload) => {
    const { data } = await api.put(`/menu/categories/${id}`, payload);
    return data;
  },

  deleteCategory: async (id) => {
    const { data } = await api.delete(`/menu/categories/${id}`);
    return data;
  },

  getMenuItems: async (params = {}) => {
    const { data } = await api.get('/menu/items', { params });
    return data;
  },

  createMenuItem: async (payload) => {
    const { data } = await api.post('/menu/items', payload);
    return data;
  },

  updateMenuItem: async (id, payload) => {
    const { data } = await api.put(`/menu/items/${id}`, payload);
    return data;
  },

  deleteMenuItem: async (id) => {
    const { data } = await api.delete(`/menu/items/${id}`);
    return data;
  },

  toggleItemAvailability: async (id) => {
    const { data } = await api.patch(`/menu/items/${id}/availability`);
    return data;
  },

  // Table Management
  getTables: async () => {
    const { data } = await api.get('/tables');
    return data;
  },

  createTable: async (payload) => {
    const { data } = await api.post('/tables', payload);
    return data;
  },

  updateTable: async (id, payload) => {
    const { data } = await api.put(`/tables/${id}`, payload);
    return data;
  },

  regenerateQR: async (id) => {
    const { data } = await api.post(`/tables/${id}/regenerate-qr`);
    return data;
  },

  resetTable: async (id) => {
    const { data } = await api.post(`/tables/${id}/reset`);
    return data;
  },

  deleteTable: async (id) => {
    const { data } = await api.delete(`/tables/${id}`, { data: { confirmPermanent: true } });
    return data;
  },

  getFloor: async () => {
    const { data } = await api.get('/tables/floor');
    return data;
  },

  getTableBill: async (tableId) => {
    const { data } = await api.get(`/tables/${tableId}/bill`);
    return data;
  },

  openTableSession: async (tableId, payload = {}) => {
    const { data } = await api.post(`/tables/${tableId}/session`, payload);
    return data;
  },

  collectTablePayment: async (tableId, payload) => {
    const { data } = await api.post(`/tables/${tableId}/payments`, payload);
    return data;
  },

  closeTableSession: async (tableId) => {
    const { data } = await api.post(`/tables/${tableId}/close`);
    return data;
  },

  transferTableSession: async (tableId, payload) => {
    const { data } = await api.post(`/tables/${tableId}/transfer`, payload);
    return data;
  },

  applyTableDiscount: async (tableId, payload) => {
    const { data } = await api.post(`/tables/${tableId}/discount`, payload);
    return data;
  },

  // Order Management
  placeStaffOrder: async (payload) => {
    const { data } = await api.post('/orders', payload);
    return data;
  },

  updateLinePrep: async (orderId, lineId, payload) => {
    const { data } = await api.patch(`/orders/${orderId}/items/${lineId}/prep`, payload);
    return data;
  },

  voidOrderLine: async (orderId, lineId, payload) => {
    const { data } = await api.post(`/orders/${orderId}/items/${lineId}/void`, payload);
    return data;
  },

  getActiveOrders: async () => {
    const orders = new Map();
    let page = 1;
    let more;
    do {
      const { data } = await api.get('/orders', { params: { active: true, page, limit: 100 } });
      data.data.forEach(order => orders.set(order._id, order));
      more = data.pagination.hasNext;
      page++;
    } while (more);
    return Array.from(orders.values());
  },

  getOrders: async (params = {}) => {
    const { data } = await api.get('/orders', { params });
    return data;
  },

  updateOrderStatus: async (id, payload) => {
    const { data } = await api.patch(`/orders/${id}/status`, payload);
    return data;
  },

  updatePaymentStatus: async (id, payload) => {
    const { data } = await api.patch(`/orders/${id}/payment`, payload);
    return data;
  },

  // Staff Management
  getStaff: async () => {
    const { data } = await api.get('/staff');
    return data;
  },

  createStaff: async (payload) => {
    const { data } = await api.post('/staff', payload);
    return data;
  },

  updateStaff: async (id, payload) => {
    const { data } = await api.put(`/staff/${id}`, payload);
    return data;
  },

  deleteStaff: async (id) => {
    const { data } = await api.delete(`/staff/${id}`);
    return data;
  },

  // Reviews
  getReviews: async (params = {}) => {
    const { data } = await api.get('/reviews', { params });
    return data;
  },

  replyReview: async (id, payload) => {
    const { data } = await api.post(`/reviews/${id}/reply`, payload);
    return data;
  },

  // Analytics
  getAnalyticsSummary: async () => {
    const { data } = await api.get('/analytics/summary');
    return data;
  },

  getRevenueAnalytics: async (params = {}) => {
    const { data } = await api.get('/analytics/revenue', { params });
    return data;
  },

  // Coupons
  getCoupons: async () => {
    const { data } = await api.get('/coupons');
    return data;
  },

  createCoupon: async (payload) => {
    const { data } = await api.post('/coupons', payload);
    return data;
  },

  deleteCoupon: async (id) => {
    const { data } = await api.delete(`/coupons/${id}`);
    return data;
  },

  // Inventory / purchasing / food cost (Phase 6)
  getInventoryDashboard: async () => {
    const { data } = await api.get('/inventory/dashboard');
    return data;
  },
  getInventoryItems: async (params = {}) => {
    const { data } = await api.get('/inventory/items', { params });
    return data;
  },
  createInventoryItem: async (payload) => {
    const { data } = await api.post('/inventory/items', payload);
    return data;
  },
  getSuppliers: async () => {
    const { data } = await api.get('/inventory/suppliers');
    return data;
  },
  createSupplier: async (payload) => {
    const { data } = await api.post('/inventory/suppliers', payload);
    return data;
  },
  recordPurchase: async (payload) => {
    const { data } = await api.post('/inventory/purchases', payload);
    return data;
  },
  getPurchases: async (params = {}) => {
    const { data } = await api.get('/inventory/purchases', { params });
    return data;
  },
  recordWastage: async (payload) => {
    const { data } = await api.post('/inventory/wastage', payload);
    return data;
  },
  getStockTransactions: async (params = {}) => {
    const { data } = await api.get('/inventory/transactions', { params });
    return data;
  },
  getFoodCostAnalysis: async () => {
    const { data } = await api.get('/recipes/food-cost');
    return data;
  },
  getRecipes: async (params = {}) => {
    const { data } = await api.get('/recipes', { params });
    return data;
  },
  upsertRecipe: async (payload) => {
    const { data } = await api.post('/recipes', payload);
    return data;
  },
  recalculateRecipeCosts: async () => {
    const { data } = await api.post('/recipes/recalculate');
    return data;
  },

  // Cashier shifts (Phase 7)
  getMyShift: async () => {
    const { data } = await api.get('/shifts/mine');
    return data;
  },
  openShift: async (payload) => {
    const { data } = await api.post('/shifts/open', payload);
    return data;
  },
  closeShift: async (payload) => {
    const { data } = await api.post('/shifts/close', payload);
    return data;
  },
  listShifts: async (params = {}) => {
    const { data } = await api.get('/shifts', { params });
    return data;
  },
  getShiftReport: async (id) => {
    const { data } = await api.get(`/shifts/${id}`);
    return data;
  },
  listShiftCashiers: async () => {
    const { data } = await api.get('/shifts/cashiers');
    return data;
  },
  refundCashPayment: async (paymentId, payload) => {
    const { data } = await api.post(`/shifts/payments/${paymentId}/refund`, payload);
    return data;
  },

  // Phase 8 — reservations, waitlist, loyalty
  getPublicReservationAvailability: async (slug, params = {}) => {
    const { data } = await api.get(`/public/${slug}/reservations/availability`, { params });
    return data;
  },
  createPublicReservation: async (slug, payload) => {
    const { data } = await api.post(`/public/${slug}/reservations`, payload);
    return data;
  },
  joinPublicWaitlist: async (slug, payload) => {
    const { data } = await api.post(`/public/${slug}/waitlist`, payload);
    return data;
  },
  enrollLoyalty: async (slug, payload) => {
    const { data } = await api.post(`/public/${slug}/loyalty/enroll`, payload);
    return data;
  },
  lookupLoyalty: async (slug, payload) => {
    const { data } = await api.post(`/public/${slug}/loyalty/lookup`, payload);
    return data;
  },
  optOutLoyalty: async (slug, payload) => {
    const { data } = await api.post(`/public/${slug}/loyalty/opt-out`, payload);
    return data;
  },
  getReservationAvailability: async (params = {}) => {
    const { data } = await api.get('/reservations/availability', { params });
    return data;
  },
  getReservations: async (params = {}) => {
    const { data } = await api.get('/reservations', { params });
    return data;
  },
  createReservation: async (payload) => {
    const { data } = await api.post('/reservations', payload);
    return data;
  },
  rescheduleReservation: async (id, payload) => {
    const { data } = await api.patch(`/reservations/${id}/reschedule`, payload);
    return data;
  },
  updateReservationStatus: async (id, payload) => {
    const { data } = await api.patch(`/reservations/${id}/status`, payload);
    return data;
  },
  getWaitlist: async (params = {}) => {
    const { data } = await api.get('/reservations/waitlist/queue', { params });
    return data;
  },
  joinWaitlist: async (payload) => {
    const { data } = await api.post('/reservations/waitlist', payload);
    return data;
  },
  cancelWaitlist: async (id) => {
    const { data } = await api.post(`/reservations/waitlist/${id}/cancel`);
    return data;
  },
  seatParty: async (payload) => {
    const { data } = await api.post('/reservations/seat', payload);
    return data;
  },
  getLoyaltyMembers: async () => {
    const { data } = await api.get('/loyalty/members');
    return data;
  },
  getLoyaltyRules: async () => {
    const { data } = await api.get('/loyalty/rules');
    return data;
  },
  updateLoyaltyRules: async (payload) => {
    const { data } = await api.put('/loyalty/rules', payload);
    return data;
  },
  redeemLoyaltyPoints: async (tableId, payload) => {
    const { data } = await api.post(`/loyalty/tables/${tableId}/redeem`, payload);
    return data;
  },
};

export default tenantService;









































































