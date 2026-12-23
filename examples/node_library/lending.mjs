// The host never imports Chartmaker.
// @chartmaker: library.loan.duration role=parameter
const STANDARD_DAYS = 14;
// @chartmaker: library.loan.duration role=parameter
const PREMIUM_DAYS = 30;

// @chartmaker: library.loan.duration
export function offer(collection, member) {
  if (collection === "reference") return {allowed: false, days: null};
  return {allowed: true, days: member === "premium" ? PREMIUM_DAYS : STANDARD_DAYS};
}
