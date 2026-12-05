const STATIONS = {
  KITCHEN: 'kitchen',
  BARISTA: 'barista',
};

const PREP_STATUS = {
  QUEUED: 'queued',
  PREPARING: 'preparing',
  READY: 'ready',
  SERVED: 'served',
  VOIDED: 'voided',
};

const ORDER_SOURCE = {
  QR: 'qr',
  WAITER: 'waiter',
  CASHIER: 'cashier',
  STAFF: 'staff',
  TAKEAWAY: 'takeaway',
};

const FULFILLMENT = {
  DINE_IN: 'dine_in',
  TAKEAWAY: 'takeaway',
};

module.exports = { STATIONS, PREP_STATUS, ORDER_SOURCE, FULFILLMENT };
