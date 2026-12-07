// Every error reply says whether sending the same request again can succeed ("retry").
// A plain Error carries a message written for the person and means the request itself
// is at fault. Any other exception, such as a SQLite or network failure, is unexpected:
// the server logs it, keeps its details private, and tells the client to try again.
const requestFaults = new Set([400, 404, 405, 413, 415]);
const statuses = new Set([401, 403, 404, 405, 409, 413, 415, 503]);

export function errorReply(error) {
  const plain = error instanceof Error && Object.getPrototypeOf(error) === Error.prototype && error.code === undefined;
  const status = statuses.has(error?.status) ? error.status : plain ? 400 : 500;
  return {
    status,
    unexpected: status === 500,
    data: {
      error: status === 500 ? "The server could not finish this request. Try again." : error.message,
      retry: typeof error?.retry === "boolean" ? error.retry : !requestFaults.has(status),
      // The gate admitted a signed-in identity that has no account here.
      ...(error?.signIn === "rejected" && {signIn: "rejected"}),
    },
  };
}

export function withRetry(data, status) {
  return status >= 400 && data?.error !== undefined && typeof data.retry !== "boolean"
    ? {...data, retry: !requestFaults.has(status)} : data;
}
