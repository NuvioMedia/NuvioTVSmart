import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function methods(file, name, internals) {
  const source = (await readFile(new URL(file, import.meta.url), "utf8"))
    .replace(/^import [\s\S]*?from\s+["'][^"']+["'];\r?\n/gm, "")
    .replace(/^export /gm, "");
  return new Function("internals", `${source}\nreturn ${name}();`)(internals);
}

test("a failed next page keeps the comments, and a new Right press asks for it again", async (t) => {
  t.mock.method(console, "warn", () => {});
  const internals = {
    TraktSettingsStore: { get: () => ({ showMetaComments: true }) },
    TraktAuthService: { isAuthenticated: () => true },
    t: (_key, _args, fallback) => fallback
  };
  const screen = {
    ...(await methods(
      "./metaDetailsScreenMethods-04-fetch-more-like-this.js",
      "createMetaDetailsScreenMethods04",
      internals
    )),
    ...(await methods(
      "./metaDetailsScreenMethods-16-render-comments-section.js",
      "createMetaDetailsScreenMethods16",
      internals
    )),
    meta: { id: "tt1" },
    supportsTraktComments: () => true,
    resolveTraktCommentsTarget: () => ({ path: "/movies/tt1/comments/likes" }),
    updateRenderedDetailSections() {},
    renderCommentOverlayContent() {},
    commentsItems: [{ id: 1 }, { id: 2 }],
    commentsPage: 1,
    commentsPageCount: 3,
    commentOverlay: { index: 1 }
  };
  const pages = [];
  let fail = true;
  screen.fetchTraktCommentsPage = async (page) => {
    pages.push(page);
    if (fail) throw new Error("offline");
    return { items: [{ id: 3 }], page, pageCount: 3 };
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  screen.handleCommentOverlayKey({ isRight: true });
  await settle();
  assert.equal(screen.commentsError, "");
  assert.equal(screen.commentsItems.length, 2);
  assert.equal(screen.commentOverlay.index, 1);
  screen.handleCommentOverlayKey({ isRight: true }, true);
  await settle();
  assert.deepEqual(pages, [2], "a held key does not repeat the request");
  fail = false;
  screen.handleCommentOverlayKey({ isRight: true });
  await settle();
  assert.deepEqual(pages, [2, 2]);
  assert.equal(screen.commentOverlay.index, 2);

  fail = true;
  await screen.loadTraktComments();
  assert.equal(
    screen.commentsError,
    "Could not load Trakt comments.",
    "a first page still says it"
  );
});
