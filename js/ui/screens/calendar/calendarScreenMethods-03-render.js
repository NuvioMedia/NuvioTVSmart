import { contentTextDirection } from "../../../core/util/contentTextDirection.js";
import * as internals from "./calendarScreen.js";

export function createCalendarScreenMethods03() {
  const {
    ScreenUtils,
    I18n,
    bindRootSidebarEvents,
    renderRootSidebar,
    renderLoadingIndicator,
    escapeAttribute,
    escapeHtml,
    normalizeContinueWatchingItem,
    renderContinueWatchingCard,
    buildMonthGrid,
    calendarBadgeText,
    calendarChipText,
    calendarEpisodeLine,
    calendarItemKey,
    calendarPanelSubtitle,
    dateBadgeParts,
    formatMonthTitle,
    formatPanelDate,
    formatShortDate,
    formatWeekdayLabels,
    localDateKey,
    t
  } = internals;

  return {
    render() {
      if (!this.container || this.destroyed) {
        return;
      }
      if (this.viewMode === "agenda") {
        this.monthSlide = "";
      }
      this.container.innerHTML = `
        <div class="home-shell home-screen-shell calendar-shell${I18n.isRtl() ? " calendar-rtl" : ""}">
          ${this.renderSidebar()}
          <main class="home-main calendar-main">
            ${this.renderCalendarHeader()}
            <div class="calendar-content">
              ${this.viewMode === "agenda" ? this.renderAgendaView() : this.renderMonthView()}
            </div>
          </main>
        </div>
      `;
      ScreenUtils.indexFocusables(this.container);
      bindRootSidebarEvents(this.container, {
        currentRoute: "calendar",
        onSelectedAction: () => this.focusMainNode(),
        onExpandSidebar: () => this.focusSidebarNode()
      });
      this.updateCalendarUpdatingLabel();
      this.applyCalendarFocus();
    },

    renderSidebar() {
      return renderRootSidebar({
        selectedRoute: "calendar",
        profile: this.sidebarProfile,
        layout: this.layoutPrefs,
        expanded: Boolean(this.sidebarExpanded),
        pillIconOnly: Boolean(this.pillIconOnly)
      });
    },

    renderCalendarHeader() {
      const updating = Boolean(this.isRefreshing && (this.allDays || []).length);
      return `
        <header class="calendar-header">
          <h1 class="calendar-title${this.layoutPrefs?.modernSidebar && !this.layoutPrefs?.collapseSidebar ? " is-covered-by-pill" : ""}">${escapeHtml(t("calendar_title", {}, "Calendar"))}</h1>
          <span class="calendar-updating${updating ? " is-visible" : ""}" aria-hidden="${updating ? "false" : "true"}">${escapeHtml(t("calendar_updating", {}, "Updating…"))}</span>
          <div class="calendar-view-switcher" role="tablist">
            ${this.renderViewModeButton("month", "calendar_view_month", "Month")}
            ${this.renderViewModeButton("agenda", "calendar_view_agenda", "Agenda")}
          </div>
        </header>
      `;
    },

    renderViewModeButton(mode, labelKey, fallback) {
      const selected = this.viewMode === mode;
      return `
        <button type="button"
                class="calendar-view-mode focusable${selected ? " is-selected" : ""}"
                role="tab"
                aria-selected="${selected ? "true" : "false"}"
                data-action="setCalendarView"
                data-view-mode="${mode}">
          ${mode === "month" ? this.monthIconSvg() : this.agendaIconSvg()}
          <span>${escapeHtml(t(labelKey, {}, fallback))}</span>
        </button>
      `;
    },

    monthIconSvg() {
      return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zM8 11H4V6h4v5zm6 0h-4V6h4v5zm6 0h-4V6h4v5zM8 18H4v-5h4v5zm6 0h-4v-5h4v5zm6 0h-4v-5h4v5z"/></svg>`;
    },

    agendaIconSvg() {
      return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M20 13H3c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h17c.55 0 1-.45 1-1v-6c0-.55-.45-1-1-1zm0-10H3c-.55 0-1 .45-1 1v6c0 .55.45 1 1 1h17c.55 0 1-.45 1-1V4c0-.55-.45-1-1-1z"/></svg>`;
    },

    renderAgendaView() {
      const days = this.agendaDays || [];
      if (!days.length) {
        if (!this.hasRefreshed && this.isRefreshing) {
          return `<section class="calendar-loading">${renderLoadingIndicator({ className: "calendar-loading-spinner" })}</section>`;
        }
        return this.renderCalendarEmptyState();
      }
      const start = Math.max(0, Number(this.agendaStart) || 0);
      const rendered = days.slice(start, start + Math.max(0, Number(this.agendaWindowSize) || 0));
      return `
        <section class="calendar-agenda" aria-label="${escapeAttribute(t("calendar_view_agenda", {}, "Agenda"))}">
          ${rendered.map((day, index) => this.renderAgendaDay(day, start + index)).join("")}
        </section>
      `;
    },

    renderAgendaDay(day, index) {
      const parts = dateBadgeParts(day.date, this.today, this.locale());
      const key = localDateKey(day.date);
      return `
        <div class="calendar-agenda-day" data-agenda-index="${index}" data-calendar-date="${key}">
          <div class="calendar-date-badge${parts.isToday ? " is-today" : ""}${localDateKey(day.date) < localDateKey(this.today) ? " is-past" : ""}">
            <span class="calendar-date-weekday">${escapeHtml(parts.weekday)}</span>
            <span class="calendar-date-day">${escapeHtml(parts.day)}</span>
            <span class="calendar-date-month">${escapeHtml(parts.month)}</span>
          </div>
          <div class="calendar-agenda-row">
            ${(day.items || []).map((item, itemIndex) => this.renderCalendarCard(item, itemIndex, key)).join("")}
          </div>
        </div>
      `;
    },

    renderCalendarCard(item, index, dateKey) {
      const key = calendarItemKey(item);
      const normalized = normalizeContinueWatchingItem(item);
      if (!normalized) {
        return "";
      }
      normalized.isPremiere = Boolean(item.isPremiere);
      normalized.isNewSeasonRelease = Boolean(item.isNewSeasonRelease);
      normalized.isReleaseAlert = Boolean(item.isReleaseAlert);
      normalized.hasAired = item.hasAired !== false;
      normalized.releaseDate = item.date || item.releaseDate;
      normalized.progressStatus = calendarBadgeText(item, this.today);
      return renderContinueWatchingCard(normalized, index, {
        cardStyle: "card",
        useEpisodeThumbnails: this.layoutPrefs?.useEpisodeThumbnailsInCw !== false,
        blurNextUp: Boolean(this.layoutPrefs?.blurContinueWatchingNextUp) && !this.watchedKeys.has(key),
        posterSettings: this.layoutPrefs,
        rowKey: `calendar:${dateKey}`,
        navIndex: index,
        showAiredBadge: false,
        // Calendar renders outside Home's lazy index, so the card must own its src.
        deferImages: false,
        actionName: "openCalendarEpisode",
        calendarKey: key
      });
    },

    renderMonthView() {
      const monthSlide = this.monthSlide;
      this.monthSlide = "";
      const cells = buildMonthGrid({
        monthKey: this.selectedMonth,
        firstDayOfWeek: this.firstDayOfWeek,
        today: this.today,
        daysByDate: this.daysByDate
      });
      const canGoBack = this.selectedMonth > this.firstMonth;
      const canGoForward = this.selectedMonth < this.lastMonth;
      const weekdays = formatWeekdayLabels(this.firstDayOfWeek, this.locale());
      return `
        <section class="calendar-month-view">
          <div class="calendar-month-main">
            <div class="calendar-month-nav">
              <button type="button" class="calendar-month-arrow focusable${canGoBack ? "" : " is-disabled"}"
                      aria-label="${escapeAttribute(t("calendar_previous_month", {}, "Previous month"))}"
                      data-action="calendarPrevMonth" ${canGoBack ? "" : 'aria-disabled="true"'}>
                ${this.chevronSvg("left")}
              </button>
              <span class="calendar-month-title">${escapeHtml(formatMonthTitle(this.selectedMonth, this.locale()))}</span>
              <button type="button" class="calendar-month-arrow focusable${canGoForward ? "" : " is-disabled"}"
                      aria-label="${escapeAttribute(t("calendar_next_month", {}, "Next month"))}"
                      data-action="calendarNextMonth" ${canGoForward ? "" : 'aria-disabled="true"'}>
                ${this.chevronSvg("right")}
              </button>
              <span class="calendar-month-spacer"></span>
              <button type="button" class="calendar-today-button focusable" data-action="calendarToday">
                ${escapeHtml(t("calendar_today", {}, "Today"))}
              </button>
            </div>
            <div class="calendar-weekdays">
              ${weekdays.map((label) => `<span class="calendar-weekday">${escapeHtml(label)}</span>`).join("")}
            </div>
            <div class="calendar-grid${monthSlide ? ` calendar-grid-slide-${monthSlide}` : ""}">
              ${cells.map((cell) => this.renderMonthCell(cell)).join("")}
            </div>
          </div>
          <aside class="calendar-day-panel" id="calendarDayPanel">
            ${this.renderCalendarDayPanel()}
          </aside>
        </section>
      `;
    },

    chevronSvg(direction) {
      const path =
        direction === "left"
          ? '<path fill="currentColor" d="M15.41 16.59 10.83 12l4.58-4.59L14 6l-6 6 6 6 1.41-1.41z"/>'
          : '<path fill="currentColor" d="M8.59 16.59 13.17 12 8.59 7.41 10 6l6 6-6 6-1.41-1.41z"/>';
      return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${path}</svg>`;
    },

    renderMonthCell(cell) {
      const key = localDateKey(cell.date);
      const isSelected = key === localDateKey(this.selectedDate);
      const artwork = (cell.artwork || []).filter(Boolean);
      return `
        <button type="button"
                class="calendar-cell focusable${cell.inMonth ? "" : " is-outside"}${cell.day ? " has-items" : ""}${cell.isToday ? " is-today" : ""}${isSelected ? " is-selected" : ""}"
                data-action="selectCalendarDay"
                data-calendar-date="${key}"
                aria-label="${escapeAttribute(formatPanelDate(cell.date, this.locale(), this.today))}">
          <span class="calendar-cell-inner">
            <span class="calendar-cell-day">${escapeHtml(String(cell.date.getDate()))}</span>
            ${
              cell.artwork?.length || cell.overflow
                ? `
              <span class="calendar-cell-artwork">
                ${artwork
                  .map(
                    (url) =>
                      `<span class="calendar-artwork-tile"><img src="${escapeAttribute(url)}" alt="" loading="lazy" decoding="async" /></span>`
                  )
                  .join("")}
                ${cell.overflow ? `<span class="calendar-artwork-overflow">+${cell.overflow}</span>` : ""}
              </span>`
                : ""
            }
          </span>
        </button>
      `;
    },

    renderCalendarDayPanel() {
      const key = localDateKey(this.selectedDate);
      const day = this.daysByDate.get(key) || null;
      const items = day?.items || [];
      const loading = !this.hasRefreshed && !items.length && this.isRefreshing;
      const nextDate = this.nextAirDateAfter(this.selectedDate);
      return `
        <div class="calendar-day-panel-head">
          <div class="calendar-day-panel-title">${escapeHtml(formatPanelDate(this.selectedDate, this.locale(), this.today))}</div>
          <div class="calendar-day-panel-subtitle${localDateKey(this.selectedDate) === localDateKey(this.today) ? " is-today" : ""}">${escapeHtml(calendarPanelSubtitle(this.selectedDate, this.today, items.length, loading))}</div>
        </div>
        ${
          items.length
            ? `<div class="calendar-day-list">${items.map((item, index) => this.renderCalendarDayRow(item, index)).join("")}</div>`
            : loading
              ? `<div class="calendar-day-loading">${renderLoadingIndicator({ className: "calendar-loading-spinner" })}</div>`
              : `
            <div class="calendar-day-empty">
              ${this.dayEmptyIconSvg()}
              <div class="calendar-day-empty-text">${escapeHtml(t("calendar_day_empty", {}, "Nothing airing"))}</div>
              ${
                nextDate
                  ? `<button type="button" class="calendar-next-airing focusable" data-action="jumpToNextAiring" data-next-date="${localDateKey(nextDate)}">
                       ${escapeHtml(t("calendar_next_airing", [formatShortDate(nextDate, this.locale(), this.today)], "Next: %1$s"))}
                     </button>`
                  : ""
              }
            </div>`
        }
      `;
    },

    renderCalendarDayRow(item) {
      const key = calendarItemKey(item);
      const useThumbnails = this.layoutPrefs?.useEpisodeThumbnailsInCw !== false;
      const thumbnail = useThumbnails
        ? item.episodeThumbnail || item.thumbnail || item.backdrop || item.poster || ""
        : item.backdrop || item.poster || "";
      const blur = this.shouldBlurCalendarThumbnail(item, key);
      const chip = calendarChipText(item, this.today);
      return `
        <button type="button"
                class="calendar-episode-row focusable"
                data-action="openCalendarEpisode"
                data-calendar-key="${escapeAttribute(key)}">
          <span class="calendar-episode-thumb${blur ? " is-blurred" : ""}">
            ${thumbnail ? `<img src="${escapeAttribute(thumbnail)}" alt="" loading="lazy" decoding="async" />` : ""}
          </span>
          <span class="calendar-episode-copy">
            <span class="calendar-episode-name" dir="${contentTextDirection(item.name || item.contentId)}">${escapeHtml(item.name || item.contentId)}</span>
            <span class="calendar-episode-line" dir="${contentTextDirection(item.episodeTitle || item.name)}">${escapeHtml(calendarEpisodeLine(item))}</span>
            <span class="calendar-episode-chip${item.isPremiere ? " is-premiere" : item.isNewSeasonRelease ? " is-new-season" : !item.hasAired ? " is-upcoming" : ""}">${escapeHtml(chip)}</span>
          </span>
        </button>
      `;
    },

    shouldBlurCalendarThumbnail(item, key) {
      if (!this.layoutPrefs?.blurContinueWatchingNextUp || this.watchedKeys.has(key)) {
        return false;
      }
      if (this.layoutPrefs?.useEpisodeThumbnailsInCw === false) {
        return false;
      }
      const still = String(item.episodeThumbnail || "").trim();
      if (!still) {
        return false;
      }
      const seriesArtwork = [item.backdrop, item.background, item.poster].map((value) => String(value || "").trim()).filter(Boolean);
      return !seriesArtwork.includes(still);
    },

    nextAirDateAfter(date) {
      const key = localDateKey(date);
      for (const day of this.allDays || []) {
        if (localDateKey(day.date) > key) {
          return day.date;
        }
      }
      return null;
    },

    renderCalendarEmptyState() {
      return `
        <section class="calendar-empty-state">
          ${this.emptyCalendarIconSvg()}
          <h2>${escapeHtml(t("calendar_empty_title", {}, "No upcoming episodes"))}</h2>
          <p>${escapeHtml(
            t("calendar_empty_subtitle", {}, "New episodes of series in your library and the shows you are watching appear here")
          )}</p>
        </section>
      `;
    },

    dayEmptyIconSvg() {
      return `<svg class="calendar-empty-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M9.31 17l2.44-2.44L14.19 17l1.06-1.06-2.44-2.44 2.44-2.44L14.19 10l-2.44 2.44L9.31 10l-1.06 1.06 2.44 2.44-2.44 2.44L9.31 17zM19 3h-1V1h-2v2H8V1H6v2H5c-1.11 0-1.99.9-1.99 2L3 19c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 16H5V8h14v11z"/></svg>`;
    },

    emptyCalendarIconSvg() {
      return `<svg class="calendar-empty-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zM9 14H7v-2h2v2zm4 0h-2v-2h2v2zm4 0h-2v-2h2v2zm-8 4H7v-2h2v2zm4 0h-2v-2h2v2zm4 0h-2v-2h2v2z"/></svg>`;
    }
  };
}
