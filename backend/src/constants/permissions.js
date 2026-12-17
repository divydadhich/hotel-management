const rolePermissions = {
  owner: ['orders.read','orders.create','orders.status','orders.prep','cash.collect','bills.read','bills.settle','bills.adjust','menu.read','menu.write','menu.availability','tables.read','tables.write','tables.reset','tables.transfer','stock.manage','analytics.read','shifts.manage','shifts.read','staff.manage','coupons.manage','reviews.manage','property.manage','reservations.manage','loyalty.manage','loyalty.read','audit.read','reports.read','reports.manage'],
  manager: ['orders.read','orders.create','orders.status','orders.prep','cash.collect','bills.read','bills.settle','bills.adjust','menu.read','menu.write','menu.availability','tables.read','tables.write','tables.reset','tables.transfer','stock.manage','analytics.read','shifts.manage','shifts.read','coupons.manage','reviews.manage','reservations.manage','loyalty.read','audit.read','reports.read'],
  receptionist: ['orders.read','orders.create','orders.status','cash.collect','bills.read','bills.settle','menu.read','menu.availability','tables.read','tables.reset','tables.transfer','shifts.manage','reservations.manage','loyalty.read'],
  waiter: ['orders.read','orders.create','orders.status','bills.read','menu.read','tables.read','reservations.manage'],
  cashier: ['orders.read','orders.create','cash.collect','bills.read','bills.settle','menu.read','tables.read','shifts.manage','loyalty.read'],
  kitchen: ['orders.read','orders.status','orders.prep','menu.read','menu.availability'],
  chef: ['orders.read','orders.status','orders.prep','menu.read','menu.availability'],
  accountant: ['analytics.read','orders.read','bills.read','shifts.read','loyalty.read','reports.read','audit.read'],
  housekeeping: [],
};

function can(user, capability) {
  if (typeof capability !== 'string' || !capability) return false;
  if (!Object.hasOwn(rolePermissions, user?.role)) return false;
  return rolePermissions[user.role].includes(capability) ||
    (rolePermissions.owner.includes(capability) && user.permissions?.includes(capability) === true);
}

module.exports = { can, rolePermissions };
