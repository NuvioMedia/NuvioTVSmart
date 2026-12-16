export const APP_ICON_SETTINGS_KEY = "appIconOption";

export const APP_ICON_OPTIONS = Object.freeze([
  {
    id: "original",
    labelKey: "appearance_app_icon_original",
    labelFallback: "Original",
    icon: "assets/brand/app_icon_original.png",
    banner: "assets/brand/app_banner_original.png",
    splashIcon: "assets/brand/ic_splash_logo.webp",
    splashAnimation: "assets/brand/splash.webp"
  },
  {
    id: "arctic_blue",
    labelKey: "appearance_app_icon_arctic_blue",
    labelFallback: "Arctic Blue",
    icon: "assets/brand/app_icon_arctic_blue.png",
    banner: "assets/brand/app_banner_arctic_blue.png",
    splashIcon: "assets/brand/ic_splash_logo_arctic_blue.webp",
    splashAnimation: "assets/brand/splash_arctic_blue.webp"
  },
  {
    id: "emerald",
    labelKey: "appearance_app_icon_emerald",
    labelFallback: "Emerald",
    icon: "assets/brand/app_icon_emerald.png",
    banner: "assets/brand/app_banner_emerald.png",
    splashIcon: "assets/brand/ic_splash_logo_emerald.webp",
    splashAnimation: "assets/brand/splash_emerald.webp"
  },
  {
    id: "rose_gold",
    labelKey: "appearance_app_icon_rose_gold",
    labelFallback: "Rose Gold",
    icon: "assets/brand/app_icon_rose_gold.png",
    banner: "assets/brand/app_banner_rose_gold.png",
    splashIcon: "assets/brand/ic_splash_logo_rose_gold.webp",
    splashAnimation: "assets/brand/splash_rose_gold.webp"
  },
  {
    id: "copper",
    labelKey: "appearance_app_icon_copper",
    labelFallback: "Copper",
    icon: "assets/brand/app_icon_copper.png",
    banner: "assets/brand/app_banner_copper.png",
    splashIcon: "assets/brand/ic_splash_logo_copper.webp",
    splashAnimation: "assets/brand/splash_copper.webp"
  },
  {
    id: "graphite",
    labelKey: "appearance_app_icon_graphite",
    labelFallback: "Graphite",
    icon: "assets/brand/app_icon_graphite.png",
    banner: "assets/brand/app_banner_graphite.png",
    splashIcon: "assets/brand/ic_splash_logo_graphite.webp",
    splashAnimation: "assets/brand/splash_graphite.webp"
  }
]);

export function normalizeAppIconOption(value) {
  const id = String(value || "")
    .trim()
    .toLowerCase();
  return APP_ICON_OPTIONS.some((option) => option.id === id) ? id : "original";
}

export function getAppIconOption() {
  try {
    return normalizeAppIconOption(globalThis.localStorage?.getItem(APP_ICON_SETTINGS_KEY));
  } catch (_) {
    return "original";
  }
}

export function setAppIconOption(value) {
  const id = normalizeAppIconOption(value);
  try {
    globalThis.localStorage?.setItem(APP_ICON_SETTINGS_KEY, id);
  } catch (_) {}
  return id;
}

export function getAppIconOptionById(value) {
  const id = normalizeAppIconOption(value);
  return APP_ICON_OPTIONS.find((option) => option.id === id) || APP_ICON_OPTIONS[0];
}
