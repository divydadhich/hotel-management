function normalizePhone(phone) {
  return String(phone || '').replace(/\s+/g, '').trim();
}

module.exports = { normalizePhone };
