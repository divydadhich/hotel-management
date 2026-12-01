const rolePermissions = {
  owner: ['orders.read','orders.create','orders.status','cash.collect','menu.read','menu.write','menu.availability','tables.read','tables.write','tables.reset','stock.manage','analytics.read','staff.manage','coupons.manage','reviews.manage','property.manage'],
  manager: ['orders.read','orders.create','orders.status','cash.collect','menu.read','menu.write','menu.availability','tables.read','tables.write','tables.reset','stock.manage','analytics.read','coupons.manage','reviews.manage'],
  receptionist: ['orders.read','orders.create','orders.status','cash.collect','menu.read','menu.availability','tables.read','tables.reset'],
  waiter: ['orders.read','orders.create','orders.status','menu.read','tables.read'],
  cashier: ['orders.read','orders.create','cash.collect','menu.read','tables.read'],
  kitchen: ['orders.read','orders.status','menu.read','menu.availability'],
  chef: ['orders.read','orders.status','menu.read','menu.availability'],
  accountant: ['analytics.read','orders.read'],
  housekeeping: [],
};
function can(user, capability) {
  if (!Object.hasOwn(rolePermissions, user?.role)) return false;
  return rolePermissions[user.role].includes(capability) ||
    (rolePermissions.owner.includes(capability) && user.permissions?.includes(capability) === true);
}
module.exports = { can, rolePermissions };