import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { createMetaDetailsScreenMethods17 } from "./metaDetailsScreenMethods-17-capture-detail-focus.js";
import { createMetaDetailsScreenMethods24 } from "./metaDetailsScreenMethods-24-handle-series-dpad.js";
import { createMetaDetailsScreenMethods25 } from "./metaDetailsScreenMethods-25-handle-movie-dpad.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../../..");

class FakeElement {
  constructor({ dataset = {}, classes = [] } = {}) {
    this.dataset = dataset;
    this._classSet = new Set(classes);
    this.classList = {
      contains: (c) => this._classSet.has(c)
    };
  }
  closest(sel) {
    return sel === ".series-detail-content" ? {} : null;
  }
  matches(selector) {
    return selector
      .split(",")
      .map((s) => s.trim())
      .some((part) => {
        if (part.includes(".series-detail-actions")) return false;
        if (part === ".series-detail-description.focusable") {
          return this._classSet.has("series-detail-description") && this._classSet.has("focusable");
        }
        return false;
      });
  }
}

function makeElement(opts = {}) {
  return new FakeElement(opts);
}

test("legacy-tizen CSS does not clip .series-detail-description or hide .detail-synopsis-more", () => {
  const css50 = fs.readFileSync(path.join(repoRoot, "css/components-50.css"), "utf8");
  assert.doesNotMatch(
    css50,
    /\.legacy-tizen\s+\.series-detail-description\b/,
    "stale .legacy-tizen .series-detail-description max-height/overflow clip rule must be removed"
  );

  const css42 = fs.readFileSync(path.join(repoRoot, "css/components-42.css"), "utf8");
  assert.match(css42, /\.detail-synopsis-preview\s*\{[^}]*-webkit-line-clamp:\s*8;/s);
  assert.match(css42, /\.detail-synopsis-more\s*\{/);
});

test("captureDetailFocus targets .series-detail-description for openSynopsis and suppresses trailer autoplay while synopsisDialog is open", () => {
  const methods17 = createMetaDetailsScreenMethods17();
  const synopsisNode = makeElement({
    dataset: { action: "openSynopsis" },
    classes: ["series-detail-description", "focusable", "focused"]
  });
  const playNode = {
    matches: (sel) => sel === '.series-detail-actions [data-action="playDefault"]'
  };

  const screen = {
    ...methods17,
    container: {
      querySelector(sel) {
        if (sel === ".focusable.focused") return this._focused;
        return null;
      },
      _focused: synopsisNode
    },
    getDetailContentScroller: () => ({ scrollTop: 0 }),
    trailerHasAutoplayed: false,
    synopsisDialog: null
  };

  const prevDocument = globalThis.document;
  const prevHtmlElement = globalThis.HTMLElement;
  globalThis.document = { activeElement: null };
  globalThis.HTMLElement = FakeElement;
  try {
    assert.deepEqual(screen.captureDetailFocus(), {
      selector: ".series-detail-description"
    });

    // Even if focus stays on playDefault, an active synopsisDialog suppresses trailer autoplay.
    screen.container._focused = playNode;
    assert.equal(screen.shouldSuppressTrailerAutoplay(), false);
    screen.synopsisDialog = { destroy() {} };
    assert.equal(screen.shouldSuppressTrailerAutoplay(), true);
  } finally {
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
    if (prevHtmlElement === undefined) {
      delete globalThis.HTMLElement;
    } else {
      globalThis.HTMLElement = prevHtmlElement;
    }
  }
});

test("handleMovieDpad traverses down into truncated synopsis and back up into synopsis when insight tabs are absent", () => {
  const methods25 = createMetaDetailsScreenMethods25();
  const playBtn = makeElement({ dataset: { action: "playDefault" }, classes: ["focusable"] });
  const synopsis = makeElement({
    dataset: { action: "openSynopsis" },
    classes: ["series-detail-description", "focusable"]
  });
  const castCard = makeElement({ dataset: { action: "openCastDetail" }, classes: ["focusable"] });
  const companyCard = makeElement({ classes: ["detail-company-card", "focusable"] });

  const focusedTargets = [];
  const screen = {
    ...methods25,
    meta: { id: "tt1", type: "movie" },
    episodes: [],
    container: {
      _current: playBtn,
      querySelector(sel) {
        if (sel === ".focusable.focused") return this._current;
        if (sel === ".series-detail-description.focusable") return synopsis;
        return null;
      }
    },
    getDetailFocusLists: () => ({
      actions: [playBtn],
      insightTabs: [],
      castCards: [castCard],
      moreLikeCards: [],
      commentModes: [],
      commentCards: [],
      companyTracks: [[companyCard]],
      companyCards: [[companyCard]]
    }),
    getActivePreviewRailKey: () => "morelike",
    getRememberedRailIndex: () => 0,
    getRememberedCompanyIndex: () => 0,
    getActiveInsightTabIndex: () => 0,
    focusInList(list, index) {
      const target = list[index];
      if (!target) return false;
      focusedTargets.push(target);
      this.container._current = target;
      return true;
    }
  };

  // Down from play button enters truncated synopsis.
  assert.equal(screen.handleMovieDpad({ keyCode: 40, preventDefault() {} }), true);
  assert.equal(focusedTargets.at(-1), synopsis);

  // Up from cast card (when no insight tabs exist) returns to truncated synopsis.
  screen.container._current = castCard;
  assert.equal(screen.handleMovieDpad({ keyCode: 38, preventDefault() {} }), true);
  assert.equal(focusedTargets.at(-1), synopsis);

  // Up from company card (when no sections above) also returns to truncated synopsis.
  screen.getDetailFocusLists = () => ({
    actions: [playBtn],
    insightTabs: [],
    castCards: [],
    moreLikeCards: [],
    commentModes: [],
    commentCards: [],
    companyTracks: [[companyCard]],
    companyCards: [[companyCard]]
  });
  screen.container._current = companyCard;
  assert.equal(screen.handleMovieDpad({ keyCode: 38, preventDefault() {} }), true);
  assert.equal(focusedTargets.at(-1), synopsis);
});

test("handleSeriesDpad traverses up into truncated synopsis from episodes or insights when season tabs are absent", () => {
  const methods24 = createMetaDetailsScreenMethods24();
  const playBtn = makeElement({ dataset: { action: "playDefault" }, classes: ["focusable"] });
  const synopsis = makeElement({
    dataset: { action: "openSynopsis" },
    classes: ["series-detail-description", "focusable"]
  });
  const episodeCard = makeElement({
    dataset: { action: "openEpisodeStreams", episodeIndex: "0" },
    classes: ["series-episode-card", "focusable"]
  });
  const insightTab = makeElement({ classes: ["series-insight-tab", "focusable"] });

  const focusedTargets = [];
  const screen = {
    ...methods24,
    meta: { id: "tt33043892", type: "series" },
    episodes: [{ id: "ep1", season: 1, episode: 1 }],
    container: {
      _current: episodeCard,
      querySelector(sel) {
        if (sel === ".focusable.focused") return this._current;
        if (sel === ".series-detail-description.focusable") return synopsis;
        return null;
      }
    },
    getDetailFocusLists: () => ({
      actions: [playBtn],
      seasons: [],
      episodes: [episodeCard],
      insightTabs: [insightTab],
      ratingSeasons: [],
      ratingChips: [],
      castCards: [],
      moreLikeCards: [],
      commentModes: [],
      commentCards: [],
      companyTracks: [],
      companyCards: []
    }),
    getActivePreviewRailKey: () => "morelike",
    getRememberedRailIndex: () => 0,
    getRememberedCompanyIndex: () => 0,
    getRememberedEpisodeIndex: () => 0,
    getSelectedSeasonIndex: () => 0,
    getActiveInsightTabIndex: () => 0,
    focusInList(list, index) {
      const target = list[index];
      if (!target) return false;
      focusedTargets.push(target);
      this.container._current = target;
      return true;
    }
  };

  // Up from episode card when season tabs are absent lands on truncated synopsis.
  assert.equal(screen.handleSeriesDpad({ keyCode: 38, preventDefault() {} }), true);
  assert.equal(focusedTargets.at(-1), synopsis);

  // Up from insight tab when neither seasons nor episodes are present lands on truncated synopsis.
  screen.getDetailFocusLists = () => ({
    actions: [playBtn],
    seasons: [],
    episodes: [],
    insightTabs: [insightTab],
    ratingSeasons: [],
    ratingChips: [],
    castCards: [],
    moreLikeCards: [],
    commentModes: [],
    commentCards: [],
    companyTracks: [],
    companyCards: []
  });
  screen.container._current = insightTab;
  assert.equal(screen.handleSeriesDpad({ keyCode: 38, preventDefault() {} }), true);
  assert.equal(focusedTargets.at(-1), synopsis);

  // Up from any other section below the hero lands on truncated synopsis when no tabs/episodes are above it.
  const belowCards = {
    cast: makeElement({ classes: ["series-cast-card", "focusable"] }),
    ratingSeason: makeElement({ classes: ["series-rating-season", "focusable"] }),
    ratingChip: makeElement({ classes: ["series-episode-rating-chip", "focusable"] }),
    moreLike: makeElement({ classes: ["detail-morelike-card", "focusable"] }),
    company: makeElement({ classes: ["detail-company-card", "focusable"] }),
    commentMode: makeElement({ classes: ["detail-comments-mode", "focusable"] }),
    commentCard: makeElement({ classes: ["detail-comment-card", "focusable"] })
  };
  const belowCases = [
    ["cast", belowCards.cast, { castCards: [belowCards.cast] }],
    ["rating season", belowCards.ratingSeason, { ratingSeasons: [belowCards.ratingSeason] }],
    ["rating chip", belowCards.ratingChip, { ratingChips: [belowCards.ratingChip] }],
    ["more like", belowCards.moreLike, { moreLikeCards: [belowCards.moreLike] }],
    [
      "company",
      belowCards.company,
      { companyTracks: [[belowCards.company]], companyCards: [[belowCards.company]] }
    ],
    ["comment mode", belowCards.commentMode, { commentModes: [belowCards.commentMode] }],
    ["comment card", belowCards.commentCard, { commentCards: [belowCards.commentCard] }]
  ];
  for (const [label, node, lists] of belowCases) {
    screen.seriesInsightTab = "cast";
    screen.getDetailFocusLists = () => ({
      actions: [playBtn],
      seasons: [],
      episodes: [],
      insightTabs: [],
      ratingSeasons: [],
      ratingChips: [],
      castCards: [],
      moreLikeCards: [],
      commentModes: [],
      commentCards: [],
      companyTracks: [],
      companyCards: [],
      ...lists
    });
    screen.container._current = node;
    assert.equal(
      screen.handleSeriesDpad({ keyCode: 38, preventDefault() {} }),
      true,
      `series ${label} up handled`
    );
    assert.equal(focusedTargets.at(-1), synopsis, `series ${label} up lands on synopsis`);
  }
});
