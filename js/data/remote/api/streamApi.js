import { httpRequest } from "../../../core/network/httpClient.js";
import { withNuvioUserAgentFallback } from "../../../core/network/nuvioClientHeaders.js";

// Android's HTTP client reconnects by itself when a connection drops. fetch does not: it
// rejects with a TypeError. On a Tizen 5.0 TV an immediate retry can fail as well, while
// one sent 1.5 s later goes through.
const CONNECTION_RETRY_DELAYS_MS = [0, 1500];
// A source that already took this long to fail is unreachable: do not wait for it again.
const CONNECTION_RETRY_WINDOW_MS = 10_000;

async function withConnectionRetry(request, signal) {
  const startedAt = Date.now();
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      const canRetry =
        error instanceof TypeError &&
        attempt < CONNECTION_RETRY_DELAYS_MS.length &&
        Date.now() - startedAt < CONNECTION_RETRY_WINDOW_MS;
      if (!canRetry) throw error;
      await new Promise((resolve) => setTimeout(resolve, CONNECTION_RETRY_DELAYS_MS[attempt]));
      if (signal?.aborted) throw error;
    }
  }
}

export const StreamApi = {
  async getStreams(url, options = {}) {
    return withConnectionRetry(
      () =>
        withNuvioUserAgentFallback(url, options.headers, (headers) =>
          httpRequest(url, {
            ...options,
            headers,
            includeSessionAuth: false
          })
        ),
      options.signal
    );
  }
};
