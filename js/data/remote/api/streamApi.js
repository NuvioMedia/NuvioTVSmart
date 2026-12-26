import { httpRequest } from "../../../core/network/httpClient.js";
import { logSources, shortError } from "../../../core/diagnostics/sourceSearchLog.js";
import { withNuvioUserAgentFallback } from "../../../core/network/nuvioClientHeaders.js";

export const StreamApi = {
  async getStreams(url, options = {}) {
    return withNuvioUserAgentFallback(url, options.headers, (headers) =>
      httpRequest(url, {
        ...options,
        headers,
        includeSessionAuth: false
      }).catch((error) => {
        logSources(
          `attempt header=${Boolean(headers["X-User-Agent"])} ${error?.name} status=${error?.status ?? "-"} ${shortError(error?.message)}`
        );
        throw error;
      })
    );
  }
};
