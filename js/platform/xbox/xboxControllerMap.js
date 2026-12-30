import { getEditableTextTarget } from "../nativeTextInput.js";

const NAVIGATION_MAP = Object.freeze({
  up: Object.freeze({ key: "ArrowUp", code: "ArrowUp", keyCode: 38, keyName: "Up" }),
  down: Object.freeze({ key: "ArrowDown", code: "ArrowDown", keyCode: 40, keyName: "Down" }),
  left: Object.freeze({ key: "ArrowLeft", code: "ArrowLeft", keyCode: 37, keyName: "Left" }),
  right: Object.freeze({ key: "ArrowRight", code: "ArrowRight", keyCode: 39, keyName: "Right" }),
  select: Object.freeze({ key: "Enter", code: "Enter", keyCode: 13, keyName: "Enter" }),
  back: Object.freeze({
    key: "Escape",
    code: "BrowserBack",
    keyCode: 27,
    keyName: "Back",
    isBack: true
  })
});

const PLAYER_MAP = Object.freeze({
  // Bumpers: rewind / fast-forward seek
  lb: Object.freeze({
    key: "MediaRewind",
    code: "MediaRewind",
    keyCode: 412,
    keyName: "MediaRewind"
  }),
  rb: Object.freeze({
    key: "MediaFastForward",
    code: "MediaFastForward",
    keyCode: 417,
    keyName: "MediaFastForward"
  }),
  // Triggers: previous / next chapter (or +/-30s seek fallback when no chapters exist)
  lt: Object.freeze({
    key: "MediaTrackPrevious",
    code: "MediaTrackPrevious",
    keyCode: 177,
    keyName: "MediaTrackPrevious"
  }),
  rt: Object.freeze({
    key: "MediaTrackNext",
    code: "MediaTrackNext",
    keyCode: 176,
    keyName: "MediaTrackNext"
  }),
  // Face / system buttons in player
  x: Object.freeze({
    key: "MediaPlayPause",
    code: "MediaPlayPause",
    keyCode: 10252,
    keyName: "MediaPlayPause"
  }),
  menu: Object.freeze({
    key: "MediaPlayPause",
    code: "MediaPlayPause",
    keyCode: 10252,
    keyName: "MediaPlayPause"
  }),
  y: Object.freeze({ key: "s", code: "KeyS", keyCode: 83, keyName: "Subtitle" }),
  view: Object.freeze({ key: "t", code: "KeyT", keyCode: 84, keyName: "Audio" })
});

const ALLOWED_INPUT_KINDS = new Set(["text", "password", "email", "url", "search", "number"]);

export function mapXboxControllerAction(action, { inPlayer = false } = {}) {
  const normalized = String(action || "")
    .trim()
    .toLowerCase();
  if (!normalized) {
    return null;
  }
  if (NAVIGATION_MAP[normalized]) {
    return NAVIGATION_MAP[normalized];
  }
  if (inPlayer && PLAYER_MAP[normalized]) {
    return PLAYER_MAP[normalized];
  }
  return null;
}

export function isPlayerRouteActive(documentRef = globalThis.document) {
  if (!documentRef) {
    return false;
  }
  if (documentRef.documentElement?.classList?.contains?.("xbox-native-video")) {
    return true;
  }
  const playerEl = documentRef.getElementById?.("player");
  return Boolean(playerEl && playerEl.style?.display === "block");
}

export function findEditableFieldForXboxKeyboard(documentRef = globalThis.document) {
  if (!documentRef) {
    return null;
  }
  const active = getEditableTextTarget(documentRef.activeElement);
  if (active) {
    return active;
  }
  const focused = documentRef.querySelector?.(".focused");
  if (!focused) {
    return null;
  }
  const direct = getEditableTextTarget(focused);
  if (direct) {
    return direct;
  }
  const nested = focused.querySelector?.("input, textarea, [contenteditable='true']");
  return getEditableTextTarget(nested);
}

export function getXboxTextInputDescriptor(field, documentRef = globalThis.document) {
  const rawType = String(field?.type || "").toLowerCase();
  const inputMode = String(field?.inputMode || "").toLowerCase();
  let kind = "text";
  if (ALLOWED_INPUT_KINDS.has(rawType)) {
    kind = rawType;
  } else if (inputMode === "numeric" || inputMode === "decimal") {
    kind = "number";
  }

  let label =
    String(field?.getAttribute?.("aria-label") || "").trim() ||
    String(field?.placeholder || "").trim();
  if (!label && field?.id && documentRef?.querySelector) {
    const labelEl = documentRef.querySelector(`label[for="${field.id}"]`);
    label = String(labelEl?.textContent || "").trim();
  }

  const value =
    field?.value !== undefined ? String(field.value ?? "") : String(field?.textContent ?? "");

  return {
    label: label || "Enter text",
    kind,
    value
  };
}

function createSyntheticKeyEvent(type, mapped, { repeat = false, scope = globalThis } = {}) {
  const KeyboardEventCtor = scope.KeyboardEvent || globalThis.KeyboardEvent;
  const isRepeat = Boolean(repeat && type === "keydown");
  const event =
    typeof KeyboardEventCtor === "function"
      ? new KeyboardEventCtor(type, {
          key: mapped.key,
          code: mapped.code,
          repeat: isRepeat,
          bubbles: true,
          cancelable: true
        })
      : new (scope.Event || globalThis.Event)(type, { bubbles: true, cancelable: true });
  if (typeof KeyboardEventCtor !== "function") {
    Object.defineProperty(event, "key", { configurable: true, value: mapped.key });
    Object.defineProperty(event, "code", { configurable: true, value: mapped.code });
    Object.defineProperty(event, "repeat", { configurable: true, value: isRepeat });
  }
  Object.defineProperty(event, "keyCode", { configurable: true, value: mapped.keyCode });
  Object.defineProperty(event, "which", { configurable: true, value: mapped.keyCode });
  Object.defineProperty(event, "keyName", { configurable: true, value: mapped.keyName });
  return event;
}

export function applyXboxTextEntryResult(field, result, { scope = globalThis } = {}) {
  if (!field || field.isConnected === false || !result) {
    return false;
  }
  const text = String(result.text ?? "");
  const isFormField = field.value !== undefined;
  if (isFormField) {
    if (field.value !== text) {
      field.value = text;
    }
  } else if (field.textContent !== text) {
    field.textContent = text;
  }
  const EventCtor = scope.Event || globalThis.Event;
  field.dispatchEvent(new EventCtor("input", { bubbles: true }));
  field.dispatchEvent(new EventCtor("change", { bubbles: true }));
  if (result.submitted) {
    const enterMapped = NAVIGATION_MAP.select;
    field.dispatchEvent(createSyntheticKeyEvent("keydown", enterMapped, { scope }));
    field.dispatchEvent(createSyntheticKeyEvent("keyup", enterMapped, { scope }));
  }
  return true;
}

export async function dispatchXboxControllerInput(
  action,
  {
    repeat = false,
    documentRef = globalThis.document,
    scope = globalThis,
    inPlayer = isPlayerRouteActive(documentRef),
    requestTextInput = null
  } = {}
) {
  const normalized = String(action || "")
    .trim()
    .toLowerCase();
  if (!normalized) {
    return { handled: false, mapped: null };
  }

  if (normalized === "select" && !repeat && typeof requestTextInput === "function") {
    const field = findEditableFieldForXboxKeyboard(documentRef);
    if (field) {
      const descriptor = getXboxTextInputDescriptor(field, documentRef);
      const result = await requestTextInput(descriptor);
      if (result) {
        applyXboxTextEntryResult(field, result, { scope });
      }
      return { handled: true, openedKeyboard: true, mapped: NAVIGATION_MAP.select };
    }
  }

  const mapped = mapXboxControllerAction(normalized, { inPlayer });
  if (!mapped) {
    return { handled: false, mapped: null };
  }

  const target = documentRef?.activeElement || documentRef?.body || documentRef;
  if (target && typeof target.dispatchEvent === "function") {
    target.dispatchEvent(createSyntheticKeyEvent("keydown", mapped, { repeat, scope }));
    // Always release the key cycle so FocusEngine's back/key-cycle latch never stays stuck.
    target.dispatchEvent(createSyntheticKeyEvent("keyup", mapped, { repeat: false, scope }));
  }
  return { handled: true, mapped };
}
