import assert from "node:assert/strict";
import test from "node:test";
import { normalizeContributors } from "./supportersData.js";

test("nuvio.tv community contributors map to the same cards as unique-contributions", () => {
  const [first, second] = normalizeContributors([
    {
      login: "KhooLy",
      avatarUrl: "a.png",
      profileUrl: "https://github.com/KhooLy",
      contributions: 329,
      repoContributions: { mobile: 1, tv: 3, desktop: 325 }
    },
    {
      name: "tapframe",
      profile: "https://github.com/tapframe",
      avatar: "b.png",
      total: 7335,
      tv: 1838,
      mobile: 2562,
      web: 2
    }
  ]);
  assert.equal(first.name, "tapframe");
  assert.deepEqual(
    {
      name: second.name,
      login: second.githubLogin,
      avatar: second.avatarUrl,
      total: second.totalContributions,
      tv: second.tvContributions,
      web: second.webContributions
    },
    { name: "KhooLy", login: "KhooLy", avatar: "a.png", total: 329, tv: 3, web: 0 }
  );
});
