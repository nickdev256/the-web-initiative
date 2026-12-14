// Christmas decorations (falling stars and the hat on the logo) only
// show in the Christmas season: 1st December to 6th January.
export function isChristmasSeason(date = new Date()) {
  const month = date.getMonth(); // 0 = January, 11 = December
  return month === 11 || (month === 0 && date.getDate() <= 6);
}
