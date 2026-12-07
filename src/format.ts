// Text helpers shared by the study and browse pages.

// A card's scheduling state, indexed by the state number the server sends.
export const states = ["New", "Learning", "Review", "Relearning"];

// The time until a card's next review, as a rating button shows it.
export function interval({ seconds, days }: { seconds: number; days: number | null }) {
  if (days !== null) return `${days} day${days === 1 ? "" : "s"}`;
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} min`;
  return `${Math.round(seconds / 3600)} hr`;
}

// A place note with its HTML tags removed.
export function plain(s: string) {
  return s.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&");
}
