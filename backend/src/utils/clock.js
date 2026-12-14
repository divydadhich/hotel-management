/** Controllable clock for quarter/year-end tests. */
let offsetMs = 0;

function now() {
  return new Date(Date.now() + offsetMs);
}

function setNow(isoOrDate) {
  const target = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  offsetMs = target.getTime() - Date.now();
}

function resetClock() {
  offsetMs = 0;
}

module.exports = { now, setNow, resetClock };
