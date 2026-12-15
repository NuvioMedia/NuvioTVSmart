import { Router } from "../../navigation/routerState.js";
import { ScreenUtils } from "../../navigation/screen.js";
import { RouteStateStore } from "../../navigation/routeStateStore.js";
import { Platform } from "../../../platform/index.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { CalendarRepository } from "../../../data/repository/calendarRepository.js";
import { I18n } from "../../../i18n/index.js";
import { focusWithoutScroll } from "../../navigation/focusWithoutScroll.js";
import { allowDpadRepeat, resetDpadRepeat } from "../../navigation/dpadRepeatThrottle.js";
import { scrollFocusedIntoContainer } from "../../navigation/scrollFocusedIntoContainer.js";
import {
  activateLegacySidebarAction,
  bindRootSidebarEvents,
  getRootSidebarNodes,
  getRootSidebarSelectedNode,
  getSidebarProfileState,
  isRootSidebarNode,
  isSelectedSidebarAction,
  renderRootSidebar,
  setLegacySidebarExpanded,
  setModernSidebarExpanded,
  setModernSidebarPillIconOnly
} from "../../components/sidebarNavigation.js";
import { renderLoadingIndicator } from "../../components/loadingIndicator.js";
import { escapeAttribute, escapeHtml } from "../home/homeUtils.js";
import { normalizeContinueWatchingItem } from "../home/homeScreenHelpers-09-normalize-continue-watching-item.js";
import { renderContinueWatchingCard } from "../home/homeScreenHelpers-12-build-hero-indicators.js";
import {
  CALENDAR_FUTURE_DAYS,
  CALENDAR_GRID_CELLS,
  CALENDAR_PAST_DAYS,
  addMonthsToMonthKey,
  buildCalendarDays,
  buildMonthGrid,
  calendarFocusDayIndex,
  calendarItemKey,
  calendarWatchedKeys,
  compareMonthKeys,
  firstDayOfWeekForLocale,
  monthStartDate
} from "../../../core/calendar/calendarDays.js";
import {
  addLocalDays,
  localDateFromKey,
  localDateKey
} from "../../../core/util/episodeReleaseDate.js";
import {
  calendarBadgeText,
  calendarChipText,
  calendarEpisodeLine,
  calendarPanelSubtitle,
  dateBadgeParts,
  formatAirDateLabel,
  formatMonthTitle,
  formatPanelDate,
  formatShortDate,
  formatWeekdayLabels
} from "./calendarPresentation.js";

import { createCalendarScreenMethods01 } from "./calendarScreenMethods-01-lifecycle.js";
import { createCalendarScreenMethods02 } from "./calendarScreenMethods-02-data.js";
import { createCalendarScreenMethods03 } from "./calendarScreenMethods-03-render.js";
import { createCalendarScreenMethods04 } from "./calendarScreenMethods-04-navigation.js";

function t(key, params = {}, fallback = key) {
  return I18n.t(key, params, { fallback });
}

function monthKeyOf(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export const CalendarScreen = {
  ...createCalendarScreenMethods01(),
  ...createCalendarScreenMethods02(),
  ...createCalendarScreenMethods03(),
  ...createCalendarScreenMethods04(),
  t,
  monthKeyOf
};

export {
  Router,
  ScreenUtils,
  RouteStateStore,
  Platform,
  LayoutPreferences,
  CalendarRepository,
  I18n,
  focusWithoutScroll,
  allowDpadRepeat,
  resetDpadRepeat,
  scrollFocusedIntoContainer,
  activateLegacySidebarAction,
  bindRootSidebarEvents,
  getRootSidebarNodes,
  getRootSidebarSelectedNode,
  getSidebarProfileState,
  isRootSidebarNode,
  isSelectedSidebarAction,
  renderRootSidebar,
  setLegacySidebarExpanded,
  setModernSidebarExpanded,
  setModernSidebarPillIconOnly,
  renderLoadingIndicator,
  escapeAttribute,
  escapeHtml,
  normalizeContinueWatchingItem,
  renderContinueWatchingCard,
  CALENDAR_FUTURE_DAYS,
  CALENDAR_GRID_CELLS,
  CALENDAR_PAST_DAYS,
  addMonthsToMonthKey,
  buildCalendarDays,
  buildMonthGrid,
  calendarFocusDayIndex,
  calendarItemKey,
  calendarWatchedKeys,
  compareMonthKeys,
  firstDayOfWeekForLocale,
  monthStartDate,
  addLocalDays,
  localDateFromKey,
  localDateKey,
  calendarBadgeText,
  calendarChipText,
  calendarEpisodeLine,
  calendarPanelSubtitle,
  dateBadgeParts,
  formatAirDateLabel,
  formatMonthTitle,
  formatPanelDate,
  formatShortDate,
  formatWeekdayLabels,
  t,
  monthKeyOf
};
