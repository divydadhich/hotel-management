const { DateTime } = require('luxon');
const { now } = require('../utils/clock');
const { fail } = require('../utils/transaction');
function local(tenant) {
  const date = DateTime.fromJSDate(now(), { zone: tenant.timezone || 'Asia/Kolkata' });
  if (!date.isValid) fail(422, 'Check restaurant timezone');
  return date;
}
function period(tenant, year, quarter) {
  const time = local(tenant);
  if (
    !Number.isInteger(year) ||
    year < 2000 ||
    year > time.year ||
    !['Q1', 'Q2', 'Q3', 'Q4', 'annual'].includes(quarter)
  )
    fail(422, 'Invalid reporting period');
  const annual = quarter === 'annual';
  const start = time.startOf('year').set({ year, month: annual ? 1 : 3 * Number(quarter[1]) - 2 });
  const end = start.plus({ months: annual ? 12 : 3 });
  if (end > time) fail(422, 'Select a completed period');
  return {
    tenantId: tenant._id,
    timezone: time.zoneName,
    reportingYear: year,
    quarter,
    reportType: annual ? 'annual' : 'quarterly',
    periodStart: start.toJSDate(),
    periodEnd: end.toJSDate(),
    scheduledDeletionAt: start.startOf('year').plus({ years: 1, months: 1 }).toJSDate(),
  };
}
module.exports = { period, local };



