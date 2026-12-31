import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

const settingsDir = new URL("../js/ui/screens/settings/", import.meta.url);

test("focused dialog choices keep their size, as Android focusedScale = 1f", async () => {
  const css = await readFile(new URL("../css/components-24.css", import.meta.url), "utf8");
  const base = css.match(/^\.settings-dialog-option\.focused \{([^}]*)\}/m)?.[1];
  assert.ok(base, "the shared focus rule must exist");
  assert.doesNotMatch(base, /transform/);
  assert.match(
    css,
    /\.settings-action-dialog \.settings-dialog-option\.focused[^{}]*\{\s*transform: scale\(1\.1\)/
  );
});

test("confirmation dialogs are marked as buttons, which Android scales", async () => {
  let confirmations = 0;
  for (const file of await readdir(settingsDir)) {
    if (!file.endsWith(".js")) continue;
    const source = await readFile(new URL(file, settingsDir), "utf8");
    for (const match of source.matchAll(
      /selectedId: "(?:cancel|confirm|notNow)",([\s\S]*?)onSelect/g
    )) {
      confirmations += 1;
      assert.match(match[1], /dialogClassName: "settings-action-dialog"/, file);
    }
  }
  assert.ok(confirmations > 0);
});
