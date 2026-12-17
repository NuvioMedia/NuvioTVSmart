import { localRuntimeBaseUrl } from "./usenetResolver.js";

const TEST_TIMEOUT_MS = 14000;
const RESULTS = new Set(["success", "unreachable", "tls", "auth", "refused", "private"]);

export const USENET_PROVIDER_TEST_MESSAGE_KEYS = Object.freeze({
  success: "usenet_provider_test_success",
  successAnonymous: "usenet_provider_test_connected",
  unreachable: "usenet_provider_test_unreachable",
  tls: "usenet_provider_test_tls",
  auth: "usenet_provider_test_auth",
  refused: "usenet_provider_test_refused",
  private: "usenet_provider_test_private"
});

export function usenetProviderTestMessageKey(result, anonymous = false) {
  if (result === "success") {
    return anonymous ? "usenet_provider_test_connected" : "usenet_provider_test_success";
  }
  return USENET_PROVIDER_TEST_MESSAGE_KEYS[result] || USENET_PROVIDER_TEST_MESSAGE_KEYS.unreachable;
}

export function normalizeUsenetProviderTestResult(value) {
  const result = String(value || "").toLowerCase();
  return RESULTS.has(result) ? result : "unreachable";
}

/** Android NntpProviderTester.test, through the TV's local EngineFS runtime. */
export const UsenetProviderTester = {
  async test(provider = {}, { allowPrivateNetwork = false } = {}) {
    const anonymous = !provider.username && !provider.password;
    let result = "unreachable";
    let timer = null;
    try {
      const baseUrl = await localRuntimeBaseUrl();
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          try {
            controller?.abort();
          } catch (_) {}
          reject(new Error("Provider test timed out"));
        }, TEST_TIMEOUT_MS);
      });
      const response = await Promise.race([
        fetch(`${baseUrl}/nzb/provider-test`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            host: String(provider.host || "").trim(),
            port: Number(provider.port) || 0,
            tls: provider.tls !== false,
            username: String(provider.username || ""),
            password: String(provider.password || ""),
            allowPrivateNetwork: Boolean(allowPrivateNetwork)
          }),
          cache: "no-store",
          signal: controller?.signal
        }),
        timeout
      ]);
      const data = response.ok ? await response.json().catch(() => ({})) : {};
      result = normalizeUsenetProviderTestResult(data?.result);
    } catch (_) {
      result = "unreachable";
    } finally {
      if (timer) clearTimeout(timer);
    }
    return { ok: result === "success", result, anonymous };
  }
};
