import { ExperienceModeStore } from "../../../data/local/experienceModeStore.js";
import { LayoutPreferences } from "../../../data/local/layoutPreferences.js";
import { ProfileManager } from "../../../core/profile/profileManager.js";
import { ProfileSettingsSyncService } from "../../../core/profile/profileSettingsSyncService.js";
import { addonRepository } from "../../../data/repository/addonRepository.js";
import { I18n } from "../../../i18n/index.js";
import { Router } from "../../navigation/routerState.js";
import { ScreenUtils } from "../../navigation/screen.js";
import {
  renderLayoutPreviewMarkup,
  syncLayoutPreviewMetrics
} from "../../components/layoutPreview.js";
import { renderBrandWordmarkImage } from "../../components/brandWordmark.js";

function t(key, fallback) {
  return I18n.t(key, {}, { fallback });
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const LAYOUTS = [
  {
    id: "modern",
    title: "Modern",
    description: "Fixed hero with a single active row for faster browsing"
  },
  {
    id: "grid",
    title: "Grid",
    description: "Browse everything in a vertical grid with a hero section"
  },
  { id: "classic", title: "Classic", description: "Scroll through categories horizontally" }
];

export const ExperienceModeSelectionScreen = {
  step: "mode",

  async mount() {
    this.container = document.getElementById("experienceModeSelection");
    this.step = "mode";
    ScreenUtils.show(this.container);
    this.render();
    this.onClickBound = this.onClick.bind(this);
    this.container.addEventListener("click", this.onClickBound);
    ScreenUtils.setInitialFocus(this.container);
  },

  render() {
    if (this.step === "layout") {
      this.renderLayoutStep();
      return;
    }
    this.container.innerHTML = `
      <main class="experience-mode-screen">
        ${renderBrandWordmarkImage({ className: "experience-mode-logo" })}
        <h1>${escapeHtml(t("experience_mode_choose_title", "Choose your Nuvio experience"))}</h1>
        <p>${escapeHtml(t("experience_mode_choose_subtitle", "Start simple or unlock every customization. You can switch anytime."))}</p>
        <div class="experience-mode-options">
          <button class="experience-mode-card focusable" data-index="0" data-mode="ESSENTIAL"><span class="experience-mode-icon material-icons" aria-hidden="true">ondemand_video</span><strong>${escapeHtml(t("experience_mode_essential", "Essential"))}</strong><span>${escapeHtml(t("experience_mode_essential_card_subtitle", "Focused setup, add-ons, playback basics, Trakt, and account settings."))}</span></button>
          <button class="experience-mode-card focusable" data-index="1" data-mode="ADVANCED"><span class="experience-mode-icon material-icons" aria-hidden="true">tune</span><strong>${escapeHtml(t("experience_mode_advanced", "Advanced"))}</strong><span>${escapeHtml(t("experience_mode_advanced_card_subtitle", "Full settings, layout controls, catalog order, collections, plug-ins, and diagnostics."))}</span></button>
        </div>
      </main>`;
  },

  // Android LayoutSelectionScreen: a card only selects, Continue confirms.
  renderLayoutStep() {
    const selected = String(
      LayoutPreferences.getForProfile(ProfileManager.getActiveProfileId()).homeLayout || ""
    ).toLowerCase();
    this.selectedLayout = LAYOUTS.some(({ id }) => id === selected) ? selected : "modern";
    this.container.innerHTML = `
      <main class="experience-mode-screen is-layout">
        <h1>${escapeHtml(t("layout_selection_welcome", "Welcome to Nuvio"))}</h1>
        <p>${escapeHtml(t("layout_selection_subtitle", "Choose how Nuvio should look on your TV."))}</p>
        <div class="layout-choices" role="radiogroup">
          ${LAYOUTS.map(
            ({ id, title, description }, index) => `
            <button class="layout-choice-card focusable" role="radio" data-index="${index}" data-layout="${id}">
              <span class="settings-layout-preview settings-layout-preview-${id}" aria-hidden="true">${renderLayoutPreviewMarkup(id)}</span>
              <strong>${escapeHtml(t(`layout_${id}`, title))}</strong>
              <span class="layout-choice-description">${escapeHtml(t(`layout_${id}_desc`, description))}</span>
              <span class="layout-choice-check material-icons" aria-hidden="true">check</span>
            </button>`
          ).join("")}
        </div>
        <button class="layout-choice-continue focusable" data-index="${LAYOUTS.length}" data-continue="true">${escapeHtml(t("layout_selection_continue", "Continue"))}</button>
      </main>`;
    this.selectLayout(this.selectedLayout);
    // The titles stay aligned when one description takes more lines than the others.
    const descriptions = Array.from(
      this.container.querySelectorAll(".layout-choice-description") || []
    );
    const height = Math.max(0, ...descriptions.map((node) => Number(node.offsetHeight) || 0));
    descriptions.forEach((node) => {
      node.style.minHeight = `${height}px`;
    });
    syncLayoutPreviewMetrics(this.container);
  },

  selectLayout(layout) {
    this.selectedLayout = layout;
    this.container.querySelectorAll(".layout-choice-card").forEach((card) => {
      const isSelected = card.dataset.layout === layout;
      card.classList.toggle("is-selected", isSelected);
      card.setAttribute("aria-checked", String(isSelected));
    });
  },

  async chooseMode(mode) {
    const profileId = ProfileManager.getActiveProfileId();
    if (mode === "ADVANCED") {
      ExperienceModeStore.setForProfile(profileId, { mode: "ADVANCED" });
      this.step = "layout";
      this.render();
      ScreenUtils.setInitialFocus(this.container, ".layout-choice-continue");
      return;
    }
    LayoutPreferences.setForProfile(profileId, { homeLayout: "modern", hasChosenLayout: true });
    ExperienceModeStore.setForProfile(profileId, { mode: "ESSENTIAL" });
    await ProfileSettingsSyncService.push(profileId);
    const addons = await addonRepository.getInstalledAddons().catch(() => []);
    await Router.navigate(
      addons.length ? "home" : "essentialAddonSetup",
      {},
      {
        replaceHistory: true,
        skipStackPush: true
      }
    );
  },

  async chooseLayout(layout) {
    const profileId = ProfileManager.getActiveProfileId();
    LayoutPreferences.setForProfile(profileId, { homeLayout: layout, hasChosenLayout: true });
    ExperienceModeStore.setForProfile(profileId, { mode: "ADVANCED" });
    await ProfileSettingsSyncService.push(profileId);
    await Router.navigate(
      "home",
      { forceReload: true },
      { replaceHistory: true, skipStackPush: true }
    );
  },

  async onClick(event) {
    const node = event.target.closest("[data-mode], [data-layout], [data-continue]");
    if (!node) return;
    if (node.dataset.mode) await this.chooseMode(node.dataset.mode);
    if (node.dataset.layout) this.selectLayout(node.dataset.layout);
    if (node.dataset.continue) await this.chooseLayout(this.selectedLayout);
  },

  // FocusEngine owns Back: as on Android TV, the layout step leaves onboarding like the mode step.
  async onKeyDown(event) {
    const code = Number(event?.keyCode || 0);
    if (code === 37 || code === 39) {
      event.preventDefault();
      ScreenUtils.moveFocus(
        this.container,
        code === 37 ? -1 : 1,
        this.step === "layout" ? ".layout-choice-card" : ".focusable"
      );
    } else if ((code === 38 || code === 40) && this.step === "layout") {
      event.preventDefault();
      // The button is below the middle card, so that is where Up goes, as on Android.
      const onContinue = Boolean(this.container.querySelector(".layout-choice-continue.focused"));
      const target = onContinue
        ? this.container.querySelectorAll(".layout-choice-card")[1]
        : this.container.querySelector(".layout-choice-continue");
      if (target && onContinue === (code === 38)) {
        this.container.querySelector(".focusable.focused")?.classList.remove("focused");
        target.classList.add("focused");
        target.focus();
      }
    } else if (code === 13) {
      event.preventDefault();
      // OK still held from the previous step must not confirm this one.
      if (event.repeat) return;
      this.container.querySelector(".focusable.focused")?.click();
    }
  },

  cleanup() {
    this.container?.removeEventListener("click", this.onClickBound);
    ScreenUtils.hide(this.container);
  }
};
