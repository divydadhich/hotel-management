/** Format a Date as YYYY-MM-DD in the given IANA timezone. */
function businessDateInTz(date = new Date(), timeZone = 'Asia/Kolkata') {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Start/end Instant bounds for a YYYY-MM-DD calendar day in a timezone (approx via offset sampling). */
function dayBoundsInTz(businessDate, timeZone = 'Asia/Kolkata') {
  // Interpret local midnight by constructing an ISO with offset discovery
  const probe = new Date(`${businessDate}T12:00:00.000Z`);
  const localDate = businessDateInTz(probe, timeZone);
  // Walk hours until local date matches, then find midnight
  let start = new Date(`${businessDate}T00:00:00.000Z`);
  for (let i = -14; i <= 14; i += 1) {
    const candidate = new Date(Date.parse(`${businessDate}T00:00:00.000Z`) + i * 3600000);
    if (businessDateInTz(candidate, timeZone) === businessDate
      && businessDateInTz(new Date(candidate.getTime() - 60000), timeZone) !== businessDate) {
      start = candidate;
      break;
    }
  }
  const next = new Date(start.getTime() + 36 * 3600000);
  let end = new Date(start.getTime() + 24 * 3600000);
  for (let t = start.getTime(); t < next.getTime(); t += 60000) {
    if (businessDateInTz(new Date(t), timeZone) !== businessDate) {
      end = new Date(t);
      break;
    }
  }
  return { start, end, localDate };
}

module.exports = { businessDateInTz, dayBoundsInTz };
