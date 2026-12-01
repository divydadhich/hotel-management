const { Server } = require('socket.io');
const { principal } = require('../services/session.service');
const guest = require('../services/guest.service');
let io;
function cookies(header = '') {
  const values = {};
  for (const pair of header.split(';')) {
    const at = pair.indexOf('=');
    if (at > 0) values[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
  return values;
}
function initSocket(server) {
  const { frontendOrigin } = require('../config/env').readConfig();
  io = new Server(server, { cors: { origin: frontendOrigin, credentials: true },
    allowRequest: (req, cb) => cb(null, !req.headers.origin || req.headers.origin === frontendOrigin) });
  io.use(async (socket, next) => {
    try {
      const jar = cookies(socket.handshake.headers.cookie);
      const token = socket.handshake.auth?.accessToken || jar.accessToken;
      if (socket.handshake.auth?.guest === true && guest.read(jar.hotelGuest, 'hotelGuest')) socket.data.guest = jar;
      else if (token) socket.data.staff = await principal(token);
      else if (guest.read(jar.hotelGuest, 'hotelGuest')) socket.data.guest = jar;
      else throw new Error();
      next();
    } catch { next(new Error('Session unavailable')); }
  });
  io.on('connection', socket => {
    const staff = socket.data.staff;
    if (staff?.tenantId && ['owner', 'manager', 'receptionist', 'cashier', 'waiter', 'kitchen', 'chef'].includes(staff.role)) {
      socket.join('tenant:' + staff.tenantId);
      if (['kitchen', 'chef'].includes(staff.role)) socket.join('kitchen:' + staff.tenantId);
    }
    if (staff) {
      const timer = setTimeout(() => socket.disconnect(true), Math.max(1, staff.exp * 1000 - Date.now()));
      socket.on('disconnect', () => clearTimeout(timer));
    }
    socket.on('join:order', async id => {
      if (!socket.data.guest) return;
      try {
        const order = await guest.receipt(socket.data.guest, id);
        socket.join('order:' + order._id);
      } catch { socket.emit('order:unavailable'); }
    });
  });
  return io;
}
function getIO() {
  if (!io) throw new Error('Socket server is not initialized');
  return io;
}
module.exports = { initSocket, getIO };