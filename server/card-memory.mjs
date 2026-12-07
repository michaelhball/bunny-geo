// A card's stored scheduling memory as the scheduler reads it, with dates for its times.
export const hydrate = (c) => ({
  ...c,
  due: new Date(c.due),
  ...(c.last_review ? { last_review: new Date(c.last_review) } : {}),
});
