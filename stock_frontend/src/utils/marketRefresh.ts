// Work in Beijing time even on a phone set to another time zone.
export function marketRefresh(interval: number, now = Date.now()) {
  const local = new Date(now + 8 * 3600000);
  const weekday = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const workday = weekday > 0 && weekday < 6;
  if (workday && ((minute >= 570 && minute <= 690) || (minute >= 780 && minute <= 900))) {
    return interval;
  }
  // Schedule one wake-up at the next session instead of polling during breaks.
  const next = new Date(local);
  if (workday && minute > 690 && minute < 780) {
    next.setUTCHours(13, 0, 0, 0);
  } else {
    if (minute > 900) next.setUTCDate(next.getUTCDate() + 1);
    while (next.getUTCDay() === 0 || next.getUTCDay() === 6) {
      next.setUTCDate(next.getUTCDate() + 1);
    }
    next.setUTCHours(9, 30, 0, 0);
  }
  return next.getTime() - local.getTime();
}
