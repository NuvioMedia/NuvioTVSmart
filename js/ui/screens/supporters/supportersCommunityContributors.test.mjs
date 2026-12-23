import assert from "node:assert/strict";
import test from "node:test";
import { normalizeContributors } from "./supportersData.js";

test("contributors keep the server's order, once per account", () => {
  const entry = (id, login, contributions = 5) => ({
    id,
    login,
    avatarUrl: `${login}.png`,
    profileUrl: `https://github.com/${login}`,
    contributions
  });
  assert.deepEqual(
    normalizeContributors([
      entry("2", "KhooLy", 3),
      entry("1", "tapframe", 7335),
      entry("2", "KhooLy-renamed"),
      entry("3", "nothing", 0),
      entry("4", " "),
      { login: "noid", contributions: 1 }
    ]).map((contributor) => contributor.id),
    ["2", "1", "noid"]
  );
  assert.deepEqual(normalizeContributors([entry("2", "KhooLy")])[0], {
    id: "2",
    name: "KhooLy",
    githubLogin: "KhooLy",
    avatarUrl: "KhooLy.png",
    profileUrl: "https://github.com/KhooLy"
  });
});
