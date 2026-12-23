import { SUPPORT_URL, SUPPORTERS_API_BASE_URL } from "../../config.js";
import { AuthManager } from "../../core/auth/authManager.js";
import { AuthState } from "../../core/auth/authState.js";
import { withRequestTimeout } from "../../core/network/requestTimeout.js";
import { SessionStore } from "../../core/storage/sessionStore.js";
import { ServerConfigurationStore } from "../local/serverConfigurationStore.js";

const CHECKOUT_REQUEST_TIMEOUT_MS = 6000;

const supportUrl = SUPPORT_URL.replace(/\/+$/, "");
const apiBaseUrl = SUPPORTERS_API_BASE_URL.replace(/\/+$/, "");
const isHosted = supportUrl === "https://nuvio.tv/support" && apiBaseUrl === "https://nuvio.tv";

/** The access token, only for an account on the official server. */
async function hostedAccessToken() {
  if (ServerConfigurationStore.getActive().isCustom || SessionStore.isAnonymousSession) return null;
  return (await AuthManager.refreshSessionIfNeeded()) ? SessionStore.accessToken || null : null;
}

async function createCheckout(token) {
  return withRequestTimeout(async (signal) => {
    const response = await fetch(`${apiBaseUrl}/api/supporter/tv-checkout`, {
      method: "POST",
      headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
      ...(signal ? { signal } : {})
    });
    const checkout = response.ok ? await response.json() : null;
    const valid =
      /^[A-Za-z0-9_-]{43}$/.test(checkout?.code) &&
      /^[0-9]{4}$/.test(checkout?.reference) &&
      Number.isInteger(checkout?.expiresIn) &&
      checkout.expiresIn >= 30 &&
      checkout.expiresIn <= 120;
    return valid ? checkout : null;
  }, CHECKOUT_REQUEST_TIMEOUT_MS);
}

export const MembershipCheckoutRepository = {
  /**
   * Android MembershipCheckoutRepository.links: a link tied to the account, renewed before it
   * expires, or the plain support page when there is none. The listener gets
   * `{ url, reference }`, or null while a link is being created. Returns the stop function.
   */
  watchLinks(listener) {
    let run = 0;
    let timer = null;

    const createLink = async (current) => {
      let checkout = null;
      try {
        const token = isHosted && AuthManager.isAuthenticated ? await hostedAccessToken() : null;
        if (current !== run) return;
        checkout = token ? await createCheckout(token) : null;
      } catch (error) {
        console.warn("Membership checkout link unavailable", error?.name || "Error");
      }
      if (current !== run) return;
      if (!checkout) {
        listener({ url: supportUrl, reference: null });
        return;
      }
      listener({ url: `${supportUrl}/tv#${checkout.code}`, reference: checkout.reference });
      timer = setTimeout(
        () => {
          listener(null);
          void createLink(current);
        },
        checkout.expiresIn * 1000 - CHECKOUT_REQUEST_TIMEOUT_MS
      );
    };

    const unsubscribe = AuthManager.subscribe((authState) => {
      run += 1;
      clearTimeout(timer);
      listener(null);
      if (authState !== AuthState.LOADING) void createLink(run);
    });

    return () => {
      run += 1;
      clearTimeout(timer);
      unsubscribe();
    };
  }
};
