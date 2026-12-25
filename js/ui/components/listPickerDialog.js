import { isLayoutMirrored } from "../../i18n/layoutDirection.js";
import { I18n } from "../../i18n/index.js";
import { NuvioDialog } from "./nuvioDialog.js";

const SOURCE_TITLES = {
  trakt: ["trakt_name", "Trakt"],
  simkl: ["simkl_name", "Simkl"],
  mdblist: ["mdblist_name", "MDBList"],
  local: ["library_title", "Library"]
};

function t(key, fallback) {
  return I18n.t(key, {}, { fallback });
}

/**
 * Android PosterListPickerDialog. `options` are the entries of getPosterListPickerOptions: the
 * lists, each with its `source`, then Save. Lists of more than one source are split in two
 * columns, the sources and the lists of the highlighted one.
 */
export class ListPickerDialog extends NuvioDialog {
  constructor({ title, error, options, onAction, onDismiss, suppressEnterUntilKeyUp = false }) {
    const lists = options.slice(0, -1);
    const sources = [...new Set(lists.map((option) => option.source))];
    const isSplit = sources.length > 1;
    const sourceButtons = isSplit
      ? sources.map((source) => {
          const [key, fallback] = SOURCE_TITLES[source] || SOURCE_TITLES.local;
          return {
            label: t(key, fallback),
            key: `source:${source}`,
            className: "poster-list-picker-source-button",
            onAction: () => this._focusLists()
          };
        })
      : [];
    // The connected service is highlighted first, the Nuvio library otherwise.
    const initialSource = Math.max(
      0,
      sources.findIndex((source) => source !== "local")
    );
    super({
      title,
      subtitle: t("detail_lists_subtitle", "Choose which lists should include this title"),
      error,
      widthVw: isSplit ? 85.4 : 52,
      usePlatformDefaultWidth: !isSplit,
      suppressEnterUntilKeyUp,
      buttons: [
        ...sourceButtons,
        ...options.map((option) => ({
          label: option.label,
          key: option.action,
          selected: option.selected,
          className: option.className,
          checkPlacement: option.checkPlacement,
          onAction: () => onAction(option.action)
        }))
      ],
      initialFocusIndex: isSplit ? initialSource : 0,
      panelClassName: `poster-list-picker-dialog-panel${isSplit ? " is-split" : ""}`,
      actionsClassName: "poster-list-picker-actions",
      onKey: (key) => this._navigate(key),
      onDismiss
    });
    this._sources = isSplit ? sources : [];
    this._listSources = lists.map((option) => option.source);
    this._activeSource = isSplit ? initialSource : -1;
    this._lastList = -1;
    this._returnToLists = false;
  }

  _renderButtons() {
    super._renderButtons();
    const count = this._sources.length;
    const save = this._buttonEls.length - 1;
    const body = document.createElement("div");
    body.className = "poster-list-picker-body";
    if (count) {
      const column = document.createElement("div");
      column.className = "poster-list-picker-sources";
      this._summaryEls = this._buttonEls.slice(0, count).map((el) => {
        const summary = document.createElement("span");
        summary.className = "poster-list-picker-source-summary";
        el.appendChild(summary);
        el.setAttribute("role", "tab");
        column.appendChild(el);
        return summary;
      });
      body.appendChild(column);
    }
    this._listsEl = document.createElement("div");
    this._listsEl.className = "poster-list-picker-lists";
    body.appendChild(this._listsEl);
    const divider = document.createElement("div");
    divider.className = "poster-list-picker-divider";
    this._buttonEls.slice(count, save).forEach((el) => this._actionsEl.removeChild(el));
    this._actionsEl.insertBefore(divider, this._buttonEls[save]);
    this._actionsEl.insertBefore(body, divider);
    this._buttonEls.slice(count, save).forEach((el) => el.setAttribute("role", "checkbox"));
    this._showLists();
    this._updateSummaries();
  }

  // The whole dialog is mirrored, so the end key moves to the lists on that side.
  mount(container) {
    super.mount(container);
    if (I18n.isRtl()) this._panel.dir = "rtl";
    return this;
  }

  /** The button indexes of the lists on screen. */
  _visibleLists() {
    const count = this._sources.length;
    return this._listSources
      .map((source, index) =>
        count && source !== this._sources[this._activeSource] ? -1 : count + index
      )
      .filter((index) => index >= 0);
  }

  _showLists() {
    const visible = this._visibleLists();
    this._buttonEls.slice(this._sources.length, -1).forEach((el, index) => {
      if (visible.includes(this._sources.length + index)) this._listsEl.appendChild(el);
      else if (el.parentNode) el.parentNode.removeChild(el);
    });
    this._listsEl.scrollTop = 0;
    this._buttonEls.slice(0, this._sources.length).forEach((el, index) => {
      el.classList.toggle("is-active", index === this._activeSource);
      el.setAttribute("aria-selected", String(index === this._activeSource));
    });
  }

  /** The chosen lists of each source, below its name. */
  _updateSummaries() {
    const count = this._sources.length;
    this._sources.forEach((source, index) => {
      this._summaryEls[index].textContent = this._listSources
        .map((entry, list) => (entry === source ? count + list : -1))
        .filter((list) => list >= 0 && this._buttonEls[list].classList.contains("selected"))
        .map((list) => this.buttons[list].label)
        .join(", ");
    });
  }

  setButtonSelected(key, selected) {
    const changed = super.setButtonSelected(key, selected);
    if (changed) this._updateSummaries();
    return changed;
  }

  _setButtonSelected(el, selected) {
    super._setButtonSelected(el, selected);
    el.setAttribute("aria-checked", String(selected));
  }

  _focusLists() {
    const visible = this._visibleLists();
    this._focusIndex(visible.includes(this._lastList) ? this._lastList : visible[0]);
  }

  _focusIndex(index) {
    const count = this._sources.length;
    if (index < count) {
      this._returnToLists = false;
      if (index !== this._activeSource) {
        this._activeSource = index;
        this._lastList = -1;
        this._showLists();
      }
    } else if (index < this._buttonEls.length - 1) {
      this._lastList = index;
      this._returnToLists = true;
    }
    super._focusIndex(index);
    this._revealList(this._buttonEls[index]);
  }

  _revealList(el) {
    const list = this._listsEl;
    if (!el || el.parentNode !== list) return;
    const margin = 8;
    const top = el.offsetTop - margin;
    const bottom = el.offsetTop + el.offsetHeight + margin;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight)
      list.scrollTop = bottom - list.clientHeight;
  }

  _navigate(key) {
    if (!key.isUp && !key.isDown && !key.isLeft && !key.isRight) return false;
    const toEnd = I18n.isRtl() && !isLayoutMirrored() ? key.isLeft : key.isRight;
    const count = this._sources.length;
    const save = this._buttonEls.length - 1;
    const index = this._focusedIndex;
    const visible = this._visibleLists();
    const move = (target) => {
      if (target !== undefined) this._focusIndex(target);
    };
    if (index < count) {
      if (key.isDown) move(index + 1 < count ? index + 1 : save);
      else if (key.isUp) move(index > 0 ? index - 1 : undefined);
      else if (toEnd) this._focusLists();
    } else if (index === save) {
      if (!key.isUp) return true;
      if (!count) move(visible[visible.length - 1]);
      else if (this._returnToLists) this._focusLists();
      else move(this._activeSource);
    } else {
      const position = visible.indexOf(index);
      if (key.isDown) move(visible[position + 1] ?? save);
      else if (key.isUp) move(visible[position - 1]);
      else if (toEnd) move(save);
      else if (count) move(this._activeSource);
    }
    return true;
  }
}
