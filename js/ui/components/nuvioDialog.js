/**
 * NuvioDialog — reusable dialog component matching ATV NuvioDialog.kt
 *
 * ATV source: ui/components/NuvioDialog.kt
 *
 * Specs (all dp→vw at 320dpi, 1920px screen = 960dp wide):
 *   Default width:    520dp = 54.2vw  (520/960)
 *   Options width:    360dp = 37.5vw  (360/960)
 *   Delete width:     420dp = 43.75vw (420/960)
 *   Corner radius:    16dp  = 32px
 *   Padding:          24dp  = 48px
 *   Border:           1dp   = 2px, color #333333
 *   Background:       #1A1A1A (BackgroundElevated)
 *   Scrim:            rgba(0,0,0,0.72)
 *   Column gap:       16dp  = 32px
 *   Title:            titleLarge → 20sp=40px, Medium(500), TextPrimary=#FFFFFF
 *   Subtitle:         bodyMedium → 14sp=28px, Normal(400), TextSecondary=#B3B3B3
 *
 * Enter: fadeIn(200ms) + scale(0.92→1.0, 280ms, FastOutSlowIn)
 * Exit:  fadeOut(150ms) + scale(1.0→0.94, 150ms, ease-in)
 *
 * Button specs (ATV TV Material3 Button defaults):
 *   Shape:              pill (border-radius: 999px)
 *   Padding:            16dp v, 20dp h = 32px / 40px
 *   Unfocused bg:       #242424 (BackgroundCard), text #FFFFFF
 *   Focused bg:         #F5F5F5 (Secondary), text #111111
 *   Danger unfocused:   #4A2323, text #FFFFFF
 *   Danger focused:     #FF5252, text #FFFFFF
 *   Transition:         200ms cubic-bezier(0.22,1,0.36,1)
 *
 * Usage:
 *   const dialog = new NuvioDialog({
 *     title: 'Profile Options',
 *     widthVw: 37.5,       // vw, optional (default 54.2vw = 520dp)
 *     usePlatformDefaultWidth: true, // Android caps these at 878px (45.73vw) on 1080p
 *     subtitle: '...',     // optional
 *     onDismiss: () => {}, // called on backdrop click or Escape
 *     buttons: [
 *       { label: 'Edit',    key: 'edit',   onAction: () => {} },
 *       { label: 'Delete',  key: 'delete', danger: true, onAction: () => {} },
 *       { label: 'Playing', key: 'playing', disabled: true },
 *     ]
 *   });
 *   dialog.mount(document.body);   // appends backdrop+dialog to element
 *   dialog.destroy();              // animated exit then removes from DOM
 */

import { contentTextDirection } from "../../core/util/contentTextDirection.js";
import { focusWithoutScroll } from "../navigation/focusWithoutScroll.js";

function formatDialogMaxWidth(value) {
  const plane = globalThis.__NUVIO_WEBOS_UI_PLANE__;
  if (plane?.width > 0) {
    const px = (Number(value) / 100) * Number(plane.width);
    return `${Number(px.toFixed(4))}px`;
  }
  return `${value}vw`;
}

// Android TV's platform dialog width on a 1080p screen (measured on the emulator):
// 878px, which is 45.73vw of the 1920px design canvas. Dialogs Android opens with
// usePlatformDefaultWidth = false keep their nominal width.
const PLATFORM_DEFAULT_WIDTH_CAP_VW = 45.73;

// Android episodeOverlayTitleStyle / episodeOverlayDescriptionStyle: longer text, smaller style.
function overlaySizeClass(text, limits) {
  const step = limits.filter((limit) => text.length > limit).length;
  return step ? ` is-long-${step}` : "";
}

export class NuvioDialog {
  constructor({
    title,
    subtitle = null,
    error = null,
    widthVw = 54.2,
    usePlatformDefaultWidth = true,
    buttons = [],
    onDismiss = null,
    panelClassName = "",
    actionsClassName = "",
    content = null,
    onVerticalNavigate = null,
    onKey = null,
    onKeyUp = null,
    initialFocusIndex = 0,
    suppressEnterUntilKeyUp = false,
    backdropImageUrl = "",
    backdropImageBlur = false,
    fullscreen = false,
    overlayLabel = "",
    overlayRating = "",
    overlayTitle = "",
    overlayDescription = "",
    overlayStyle = "ARTWORK",
    onOverlayHorizontal = null
  }) {
    // Full-screen artwork behind the panel (Android episode options overlay).
    this.backdropImageUrl = String(backdropImageUrl || "");
    this.backdropImageBlur = Boolean(backdropImageBlur);
    this.fullscreen = Boolean(fullscreen);
    this.overlayLabel = String(overlayLabel || "");
    this.overlayRating = String(overlayRating || "");
    this.overlayTitle = String(overlayTitle || "");
    this.overlayDescription = String(overlayDescription || "");
    this.overlayStyle = String(overlayStyle || "ARTWORK").toUpperCase();
    this.onOverlayHorizontal = onOverlayHorizontal;
    this.title = title;
    this.subtitle = subtitle;
    this.error = error;
    this.widthVw = widthVw;
    this.usePlatformDefaultWidth = Boolean(usePlatformDefaultWidth);
    this.buttons = buttons;
    this.onDismiss = onDismiss;
    this.panelClassName = panelClassName;
    this.actionsClassName = actionsClassName;
    this.content = content;
    this.onVerticalNavigate = onVerticalNavigate;
    this.onKey = onKey;
    this.onKeyUp = onKeyUp;
    this.initialFocusIndex = Math.max(0, Number(initialFocusIndex) || 0);
    this.suppressEnterUntilKeyUp = Boolean(suppressEnterUntilKeyUp);

    this._focusedIndex = this.initialFocusIndex;
    this._destroyed = false;
    this._backdrop = null;
    this._panel = null;
    this._buttonEls = [];
    this._enterSuppressed = this.suppressEnterUntilKeyUp;
    this._keyHandler = this._onKey.bind(this);
    this._keyUpHandler = this._onKeyUp.bind(this);
  }

  _scheduleFrame(callback) {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(callback);
      return;
    }
    setTimeout(callback, 0);
  }

  _eventKey(e) {
    const key = String(e?.key || "");
    const keyName = String(e?.keyName || e?.detail?.keyName || "");
    const code = String(e?.code || "");
    const keyCode = Number(e?.keyCode || e?.which || 0);
    const normalized = (key || keyName || code).toLowerCase();
    return {
      isBack:
        keyCode === 8 ||
        keyCode === 27 ||
        keyCode === 461 ||
        keyCode === 10009 ||
        ["escape", "esc", "backspace", "goback", "back", "return"].includes(normalized),
      isDown: keyCode === 40 || normalized === "arrowdown" || normalized === "down",
      isRight: keyCode === 39 || normalized === "arrowright" || normalized === "right",
      isUp: keyCode === 38 || normalized === "arrowup" || normalized === "up",
      isLeft: keyCode === 37 || normalized === "arrowleft" || normalized === "left",
      isEnter: keyCode === 13 || normalized === "enter" || normalized === "ok",
      isSpace: keyCode === 32 || normalized === " "
    };
  }

  mount(container = document.body) {
    this._ambientHandler = () => this._dismiss("ambient");
    document.addEventListener("nuvio:ambient-shown", this._ambientHandler);
    // Backdrop
    const backdrop = document.createElement("div");
    backdrop.className = "nuvio-dialog-backdrop";
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("role", "dialog");
    if (this.backdropImageUrl && !this.fullscreen) {
      const art = document.createElement("img");
      art.className = `nuvio-dialog-backdrop-art${this.backdropImageBlur ? " is-blurred" : ""}`;
      art.src = this.backdropImageUrl;
      art.alt = "";
      art.setAttribute("aria-hidden", "true");
      backdrop.classList.add("has-art");
      backdrop.appendChild(art);
    }

    // Panel
    const panel = document.createElement("div");
    panel.className = `nuvio-dialog-panel${this.panelClassName ? ` ${this.panelClassName}` : ""}`;
    const maxWidthVw = this.usePlatformDefaultWidth
      ? Math.min(this.widthVw, PLATFORM_DEFAULT_WIDTH_CAP_VW)
      : this.widthVw;
    panel.style.maxWidth = formatDialogMaxWidth(maxWidthVw);

    if (this.fullscreen) {
      backdrop.classList.add("nuvio-episode-overlay");
      if (this.overlayStyle === "NONE") backdrop.classList.add("is-none");
      if (this.backdropImageUrl && this.overlayStyle !== "NONE") {
        const art = document.createElement("img");
        art.className = `nuvio-episode-overlay-art${this.backdropImageBlur || this.overlayStyle === "BLUR" ? " is-blurred" : ""}`;
        art.src = this.backdropImageUrl;
        art.alt = "";
        art.setAttribute("aria-hidden", "true");
        backdrop.appendChild(art);
        const gradient = document.createElement("div");
        gradient.className = "nuvio-episode-overlay-gradient";
        gradient.setAttribute("aria-hidden", "true");
        backdrop.appendChild(gradient);
      }
      panel.className = "nuvio-episode-overlay-content";
      panel.style.maxWidth = "";
      const details = document.createElement("div");
      details.className = "nuvio-episode-overlay-details";
      const meta = document.createElement("div");
      meta.className = "nuvio-episode-overlay-meta";
      if (this.overlayLabel) {
        const label = document.createElement("span");
        label.className = "nuvio-episode-overlay-label";
        label.textContent = this.overlayLabel;
        meta.appendChild(label);
      }
      if (this.overlayRating) {
        const rating = document.createElement("span");
        rating.className = "nuvio-episode-overlay-rating";
        rating.textContent = this.overlayRating;
        meta.appendChild(rating);
      }
      if (meta.childNodes.length) details.appendChild(meta);
      const heading = document.createElement("div");
      heading.className = `nuvio-episode-overlay-title${overlaySizeClass(this.overlayTitle, [40, 75, 120])}`;
      heading.textContent = this.overlayTitle;
      heading.dir = contentTextDirection(this.overlayTitle);
      details.appendChild(heading);
      if (this.overlayDescription) {
        const desc = document.createElement("div");
        desc.className = `nuvio-episode-overlay-description${overlaySizeClass(this.overlayDescription, [240, 420, 700])}`;
        desc.textContent = this.overlayDescription;
        desc.dir = contentTextDirection(this.overlayDescription);
        details.appendChild(desc);
      }
      panel.appendChild(details);
      this.actionsClassName = "nuvio-episode-overlay-actions";
      const actions = document.createElement("div");
      panel.appendChild(actions);
      this._actionsEl = actions;
      backdrop.appendChild(panel);
      container.appendChild(backdrop);
      document.body?.classList?.add("nuvio-modal-open");
      this._backdrop = backdrop;
      this._panel = panel;
      if (this.buttons.length > 0) this._renderButtons();
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) this._dismiss();
      });
      window.addEventListener("keydown", this._keyHandler, { capture: true });
      window.addEventListener("keyup", this._keyUpHandler, { capture: true });
      this._scheduleFrame(() =>
        this._scheduleFrame(() => {
          if (this._destroyed) return;
          this._focusIndex(this.initialFocusIndex);
        })
      );
      this._scheduleFrame(() => {
        backdrop.classList.add("nuvio-dialog-backdrop-enter");
      });
      return this;
    }

    // Title
    const titleEl = document.createElement("div");
    titleEl.className = "nuvio-dialog-title";
    titleEl.textContent = this.title;
    panel.appendChild(titleEl);
    this._titleEl = titleEl;

    // Optional subtitle
    if (this.subtitle) {
      const subtitleEl = document.createElement("div");
      subtitleEl.className = "nuvio-dialog-subtitle";
      subtitleEl.textContent = this.subtitle;
      panel.appendChild(subtitleEl);
      this._subtitleEl = subtitleEl;
    }

    if (this.error) {
      const errorEl = document.createElement("div");
      errorEl.className = "nuvio-dialog-error";
      errorEl.textContent = this.error;
      panel.appendChild(errorEl);
    }

    if (this.content) {
      const content = typeof this.content === "function" ? this.content(panel) : this.content;
      if (content) {
        panel.appendChild(content);
      }
    }

    // Buttons
    if (this.buttons.length > 0) {
      const actions = document.createElement("div");
      this._actionsEl = actions;
      panel.appendChild(actions);
      this._renderButtons();
    }

    backdrop.appendChild(panel);
    container.appendChild(backdrop);
    document.body?.classList?.add("nuvio-modal-open");

    this._backdrop = backdrop;
    this._panel = panel;

    // Dismiss on backdrop click (outside panel)
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) this._dismiss();
    });

    // Keyboard navigation
    window.addEventListener("keydown", this._keyHandler, { capture: true });
    window.addEventListener("keyup", this._keyUpHandler, { capture: true });

    // Focus first button after 2 frames (matches ATV LaunchedEffect repeat(2) { withFrameNanos })
    this._scheduleFrame(() =>
      this._scheduleFrame(() => {
        if (this._destroyed) return;
        this._focusIndex(this.initialFocusIndex);
      })
    );

    // Trigger enter animation
    this._scheduleFrame(() => {
      backdrop.classList.add("nuvio-dialog-backdrop-enter");
      panel.classList.add("nuvio-dialog-panel-enter");
    });

    return this;
  }

  _renderButtons() {
    if (!this._actionsEl) return;
    this._actionsEl.className = `nuvio-dialog-actions${this.actionsClassName ? ` ${this.actionsClassName}` : ""}`;
    this._actionsEl.textContent = "";
    this._buttonEls = [];

    this.buttons.forEach((btn, i) => {
      const el = document.createElement("button");
      el.className =
        "nuvio-dialog-button" +
        (btn.danger ? " nuvio-dialog-button-danger" : "") +
        (btn.selected ? " selected" : "") +
        (btn.className ? ` ${btn.className}` : "");
      if (btn.checkPlacement === "end") {
        el.dataset.checkPlacement = "end";
      }
      const label = document.createElement("span");
      label.className = "nuvio-dialog-button-label";
      label.textContent = btn.label;
      el.appendChild(label);
      this._setButtonSelected(el, Boolean(btn.selected));
      el.dataset.key = btn.key || String(i);
      el.disabled = Boolean(btn.disabled);
      el.addEventListener("click", (event) => {
        // A key held since before the menu opened can make the TV browser fire keyboard clicks
        // (detail 0) on the focused button; they are not a choice (Android waits for a fresh press).
        if (this._enterSuppressed && event?.detail === 0) return;
        if (btn.onAction) btn.onAction();
      });
      // Magic Remote pointer: move the highlight with the cursor.
      el.addEventListener("mouseenter", () => this._focusIndex(i));
      this._actionsEl.appendChild(el);
      this._buttonEls.push(el);
    });
  }

  // Replace the actions after mount, e.g. once an optional action is known to be available.
  setButtons(buttons = [], { actionsClassName } = {}) {
    this.buttons = Array.isArray(buttons) ? buttons : [];
    if (actionsClassName !== undefined) {
      this.actionsClassName = actionsClassName;
    }
    if (this._panel && !this._actionsEl) {
      const actions = document.createElement("div");
      this._actionsEl = actions;
      this._panel.appendChild(actions);
    }
    this._renderButtons();
    if (this._buttonEls.length > 0) {
      this._focusIndex(0);
    }
    return this;
  }

  setSubtitle(text) {
    this.subtitle = text;
    if (!this._panel) return this;
    if (this._subtitleEl) {
      this._subtitleEl.textContent = text;
      return this;
    }
    if (!text) return this;
    const subtitle = document.createElement("div");
    subtitle.className = "nuvio-dialog-subtitle";
    subtitle.textContent = text;
    this._subtitleEl = subtitle;
    this._panel.insertBefore(subtitle, this._titleEl?.nextSibling || null);
    return this;
  }

  setButtonSelected(key, selected) {
    const normalizedKey = String(key || "");
    const el = this._buttonEls.find((button) => button.dataset.key === normalizedKey);
    if (!el) return false;
    this._setButtonSelected(el, Boolean(selected));
    return true;
  }

  setButtonLabel(key, text) {
    const normalizedKey = String(key || "");
    const el = this._buttonEls.find((button) => button.dataset.key === normalizedKey);
    const label = el?.querySelector(".nuvio-dialog-button-label");
    if (!label) return false;
    label.textContent = text;
    return true;
  }

  _createCheckElement() {
    const check = document.createElement("span");
    check.className = "nuvio-dialog-button-check";
    check.setAttribute("aria-hidden", "true");
    check.innerHTML =
      '<svg viewBox="0 0 24 24" focusable="false"><path d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41L9 16.17Z" fill="currentColor"></path></svg>';
    return check;
  }

  _setButtonSelected(el, selected) {
    el.classList.toggle("selected", selected);
    let existing = null;
    for (let index = 0; index < el.children.length; index += 1) {
      const child = el.children[index];
      if (child && child.classList && child.classList.contains("nuvio-dialog-button-check")) {
        existing = child;
        break;
      }
    }
    if (selected && !existing) {
      const check = this._createCheckElement();
      if (el.dataset.checkPlacement === "end") {
        el.appendChild(check);
      } else if (el.firstChild) {
        el.insertBefore(check, el.firstChild);
      } else {
        el.appendChild(check);
      }
    } else if (!selected && existing) {
      if (existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }
    }
  }

  _focusIndex(i) {
    if (this._buttonEls.length === 0) return;
    const clamped = Math.max(0, Math.min(i, this._buttonEls.length - 1));
    if (this._buttonEls[clamped].disabled) return;
    this._focusedIndex = clamped;
    this._buttonEls.forEach((el, idx) => {
      el.classList.toggle("focused", idx === clamped);
    });
    focusWithoutScroll(this._buttonEls[clamped]);
  }

  _onKey(e) {
    if (this._destroyed) return;
    const key = this._eventKey(e);

    if (key.isBack) {
      e.preventDefault();
      e.stopPropagation();
      this._dismiss();
      return;
    }

    if (typeof this.onKey === "function" && this.onKey(key, e) === true) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    if (
      this.fullscreen &&
      typeof this.onOverlayHorizontal === "function" &&
      (key.isLeft || key.isRight)
    ) {
      e.preventDefault();
      e.stopPropagation();
      this.onOverlayHorizontal(key.isRight ? 1 : -1);
      return;
    }

    if (this.fullscreen && (key.isDown || key.isUp)) {
      e.preventDefault();
      e.stopPropagation();
      this._focusIndex(this._focusedIndex + (key.isDown ? 1 : -1));
      return;
    }

    if (key.isDown || key.isRight) {
      if (
        key.isDown &&
        typeof this.onVerticalNavigate === "function" &&
        this.onVerticalNavigate(1) === true
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this._focusIndex(this._focusedIndex + 1);
      return;
    }

    if (this.fullscreen) return;

    if (key.isUp || key.isLeft) {
      if (
        key.isUp &&
        typeof this.onVerticalNavigate === "function" &&
        this.onVerticalNavigate(-1) === true
      ) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this._focusIndex(this._focusedIndex - 1);
      return;
    }

    if (key.isEnter || key.isSpace) {
      e.preventDefault();
      e.stopPropagation();
      if (this._enterSuppressed) {
        return;
      }
      const btn = this.buttons[this._focusedIndex];
      if (btn?.onAction && !btn.disabled) btn.onAction();
      return;
    }
  }

  _onKeyUp(e) {
    if (this._destroyed) return;
    const key = this._eventKey(e);
    if (typeof this.onKeyUp === "function" && this.onKeyUp(key, e) === true) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (key.isEnter || key.isSpace) {
      this._enterSuppressed = false;
      if (this.suppressEnterUntilKeyUp) {
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }

  _dismiss(reason = "dismiss") {
    if (this._destroyed) return;
    if (this.onDismiss) this.onDismiss(reason);
    this.destroy();
  }

  destroy({ afterExit = null } = {}) {
    if (this._destroyed) return;
    this._destroyed = true;
    document.removeEventListener("nuvio:ambient-shown", this._ambientHandler);
    window.removeEventListener("keydown", this._keyHandler, { capture: true });
    window.removeEventListener("keyup", this._keyUpHandler, { capture: true });

    const backdrop = this._backdrop;
    const panel = this._panel;
    if (!backdrop) {
      if (typeof afterExit === "function") afterExit();
      return;
    }

    // Exit animation
    backdrop.classList.remove("nuvio-dialog-backdrop-enter");
    panel.classList.remove("nuvio-dialog-panel-enter");
    backdrop.classList.add("nuvio-dialog-backdrop-exit");
    panel.classList.add("nuvio-dialog-panel-exit");

    // Remove after animation completes (150ms exit)
    if (this.fullscreen) {
      backdrop.classList.remove("nuvio-dialog-backdrop-enter");
    }
    setTimeout(() => backdrop.remove(), 200);
    setTimeout(() => {
      if (!document.querySelector(".nuvio-dialog-backdrop")) {
        document.body?.classList?.remove("nuvio-modal-open");
      }
      if (typeof afterExit === "function") afterExit();
    }, 220);
  }
}
