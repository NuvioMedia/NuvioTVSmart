import { httpRequest } from "../../../core/network/httpClient.js";
import { withNuvioUserAgentFallback } from "../../../core/network/nuvioClientHeaders.js";

export const StreamApi = {
  async getStreams(url, options = {}) {
    return withNuvioUserAgentFallback(
      url,
      options.headers,
      (headers) => httpRequest(url, {
        ...options,
        headers,
        includeSessionAuth: false
      })
    );
  }
};
