// Experience date ranges as stored for display ("sep 2026 – dec 2026", "2024 – 2025",
// "jan 2027 – present"), read as UTC. Any dash (-, –, —), with or without spaces.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// [start of the period, start of the one after], or null. "jun 2026" is a month, "2026" a year.
function period(s) {
  const m = s
    .trim()
    .toLowerCase()
    .match(/^(?:([a-z]{3})[a-z]*\.?\s+)?(\d{4})$/);
  if (!m) return null;
  const y = +m[2];
  if (!m[1]) return [Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1)];
  const mo = MONTHS.indexOf(m[1]);
  return mo < 0 ? null : [Date.UTC(y, mo, 1), Date.UTC(y, mo + 1, 1)];
}

// [start ms, end ms] of a whole range (end exclusive, Infinity when open-ended), or null when it
// doesn't read as one: two dash-separated parts at most, and it doesn't end before it starts.
// The one reading isCurrent and isRange share.
function span(range) {
  const [from, to, ...rest] = range.split(/\s*[–—-]\s*/);
  const start = period(from);
  if (rest.length || !start) return null;
  if (to === undefined) return start; // a single month or year
  if (/^(present|now)$/i.test(to.trim())) return [start[0], Infinity]; // open-ended
  const end = period(to);
  return end && start[0] < end[1] ? [start[0], end[1]] : null;
}

/** Whether `date` falls in `range`, from its first day through the end of its last period. */
export function isCurrent(range, date) {
  const s = span(range);
  const t = date.getTime();
  return !!s && s[0] <= t && t < s[1];
}

/** Whether `range` reads as a date range at all (one that doesn't is never current). */
export const isRange = (range) => span(range) !== null;
