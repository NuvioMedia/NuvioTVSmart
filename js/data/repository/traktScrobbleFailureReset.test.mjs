import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const strip = (source) =>
  source
    .replace(/^import [\s\S]*?";$/gm, "")
    .replace(/^import [^;]+;$/gm, "")
    .replace(/^export /gm, "");

test("TraktScrobbleService.cancel() resets consecutiveFailures so a new playback session resumes scrobbling", async () => {
  const source = strip(
    await readFile(new URL("./traktScrobbleService.js", import.meta.url), "utf8")
  );
  const requests = [];
  let shouldFail = true;

  const context = vm.createContext({
    setTimeout,
    clearTimeout,
    Date,
    console: { warn: () => {} },
    TraktAuthService: {
      isAuthenticated: () => true,
      getValidAccessToken: async () => "token"
    },
    TraktEpisodeMappingService: {
      resolveAddonToTrakt: async () => null
    },
    requestJson: async (path, opts) => {
      requests.push({ path, body: opts.body });
      return { response: { ok: !shouldFail, status: shouldFail ? 500 : 200 } };
    }
  });
  context.globalThis = context;
  vm.runInContext(`${source}\nglobalThis.service = TraktScrobbleService;`, context);

  const movieCtx = {
    contentId: "tt28535715",
    contentType: "movie",
    imdbId: "tt28535715",
    title: "Sample Movie",
    progressPercent: 50
  };

  // Trigger 3 consecutive failures (hits MAX_CONSECUTIVE_FAILURES = 3).
  context.service.stop(movieCtx);
  context.service.stop(movieCtx);
  context.service.stop(movieCtx);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(requests.length, 3);

  // 4th attempt before cancel() is suppressed by the failure guard.
  context.service.stop(movieCtx);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(requests.length, 3);

  // cancel() (called on player cleanup) resets consecutiveFailures for the next session.
  shouldFail = false;
  context.service.cancel();
  context.service.stop(movieCtx);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(
    requests.length,
    4,
    "scrobble must resume after cancel() resets consecutiveFailures"
  );
});
