/**
 * The interface's seasonal touches. Pure date logic: no setting, no network. The date is the browser's local one.
 */

/** Christmas: from 28 November to 6 January, both days included. `date` is the day to check (default: today). */
export function isChristmasSeason(date = new Date()) {
  const month = date.getMonth(); // 0 = January
  const day = date.getDate();
  return (month === 10 && day >= 28) || month === 11 || (month === 0 && day <= 6);
}
