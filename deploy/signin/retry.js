// The sign-in library attaches retry() to failures it treats as recoverable, such as a request to
// Google that timed out after the visitor chose an account. The page tries those again after a
// short wait, twice at most, before it shows an error.
export const RETRY_DELAYS = [1000, 3000];

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

// Returns true when the error will be retried, and false when the page should show it.
export function retryLater(error, attempt, wait = pause) {
  if (typeof error?.retry !== "function" || attempt >= RETRY_DELAYS.length) return false;
  // A failed retry reaches the page's error handler again, so its rejection needs no handling here.
  wait(RETRY_DELAYS[attempt]).then(() => error.retry()).catch(() => {});
  return true;
}
