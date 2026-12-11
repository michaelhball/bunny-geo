// Text helpers shared by the study and browse pages.

// A card's scheduling state, indexed by the state number the server sends.
export const states = ["New", "Learning", "Review", "Relearning"];

// A place note with its HTML tags removed.
export function plain(s: string) {
  return s.replace(/<[^>]*>/g, "").replace(/&amp;/g, "&");
}
