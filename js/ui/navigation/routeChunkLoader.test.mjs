import assert from "node:assert/strict";
import test from "node:test";
import {
  createChunkedRoute,
  ensureRouteChunkRegistry,
  resetRouteChunkLoaderForTests
} from "./routeChunkLoader.js";

function createFakeDocument() {
  const head = {
    children: [],
    appendChild(child) {
      child.parentNode = head;
      head.children.push(child);
      return child;
    },
    removeChild(child) {
      const index = head.children.indexOf(child);
      if (index !== -1) {
        head.children.splice(index, 1);
      }
      child.parentNode = null;
      return child;
    }
  };
  const document = {
    head,
    body: null,
    documentElement: null,
    createElement(tagName) {
      return {
        tagName: String(tagName).toUpperCase(),
        attributes: {},
        parentNode: null,
        setAttribute(name, value) {
          this.attributes[name] = String(value);
        }
      };
    }
  };
  return { document, head };
}

test("importing the loader installs the global registry used by classic chunk scripts", () => {
  assert.equal(typeof globalThis.NuvioRouteChunks?.register, "function");
});

test("route chunk loader injects a classic script and resolves the registered screen", async () => {
  const { document, head } = createFakeDocument();
  globalThis.document = document;
  resetRouteChunkLoaderForTests();
  try {
    ensureRouteChunkRegistry();
    const screen = { mount: async () => {} };
    const route = createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
    const loading = route.load();

    assert.equal(head.children.length, 1);
    const script = head.children[0];
    assert.equal(script.src, "chunks/player.js");
    assert.equal(script.async, true);
    assert.equal(script.defer, false);
    assert.equal(script.type, undefined, "route chunks must stay classic scripts");
    assert.equal(script.attributes["data-nuvio-route-chunk"], "player");

    globalThis.NuvioRouteChunks.register("player", { PlayerScreen: screen });
    script.onload();
    assert.equal(await loading, screen);
    assert.equal(await route.load(), screen, "a loaded route chunk stays cached");
    assert.equal(head.children.length, 1);
  } finally {
    resetRouteChunkLoaderForTests();
    delete globalThis.document;
  }
});

test("route chunk load failures reject and can be retried with a fresh classic script", async () => {
  const { document, head } = createFakeDocument();
  globalThis.document = document;
  resetRouteChunkLoaderForTests();
  try {
    ensureRouteChunkRegistry();
    const screen = { mount: async () => {} };
    const route = createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
    const firstAttempt = route.load();
    const firstScript = head.children[0];
    firstScript.onerror();
    await assert.rejects(firstAttempt, /Failed to load route chunk "player"/);
    assert.equal(head.children.length, 0, "the failed script tag is removed before retry");

    const secondAttempt = route.load();
    const secondScript = head.children[0];
    assert.notEqual(secondScript, firstScript);
    globalThis.NuvioRouteChunks.register("player", { PlayerScreen: screen });
    secondScript.onload();
    assert.equal(await secondAttempt, screen);
  } finally {
    resetRouteChunkLoaderForTests();
    delete globalThis.document;
  }
});

test("a route chunk that does not register the expected screen is rejected", async () => {
  const { document, head } = createFakeDocument();
  globalThis.document = document;
  resetRouteChunkLoaderForTests();
  try {
    ensureRouteChunkRegistry();
    const route = createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
    const loading = route.load();
    head.children[0].onload();
    await assert.rejects(loading, /without registering "PlayerScreen"/);
    assert.equal(head.children.length, 0);
  } finally {
    resetRouteChunkLoaderForTests();
    delete globalThis.document;
  }
});

test("a synchronous script injection failure is not cached and can be retried", async () => {
  const { document, head } = createFakeDocument();
  const appendChild = head.appendChild;
  let failOnce = true;
  head.appendChild = function (child) {
    if (failOnce) {
      failOnce = false;
      throw new Error("blocked");
    }
    return appendChild.call(this, child);
  };
  globalThis.document = document;
  resetRouteChunkLoaderForTests();
  try {
    ensureRouteChunkRegistry();
    const route = createChunkedRoute("player", "chunks/player.js", "PlayerScreen");
    await assert.rejects(route.load(), /Failed to start route chunk "player"/);
    assert.equal(head.children.length, 0);

    const screen = { mount: async () => {} };
    const loading = route.load();
    assert.equal(head.children.length, 1, "retry must inject a fresh classic script");
    globalThis.NuvioRouteChunks.register("player", { PlayerScreen: screen });
    head.children[0].onload();
    assert.equal(await loading, screen);
  } finally {
    resetRouteChunkLoaderForTests();
    delete globalThis.document;
  }
});
