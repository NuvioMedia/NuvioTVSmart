import { AuthManager } from "../auth/authManager.js";
import { ProfileManager } from "../profile/profileManager.js";

function safeScopePart(value) {
  return String(value || "").replace(/[^A-Za-z0-9_-]/g, "_");
}

// Android CalendarStore: one snapshot file per auth user + profile, so a
// profile switch or a different account never reuses another calendar.
export function calendarScopeKey() {
  const profileId = safeScopePart(ProfileManager.getActiveProfileId() || "1");
  if (!AuthManager.isAuthenticated) {
    return `local_p${profileId}`;
  }
  return `${safeScopePart(AuthManager.getUserId() || "account")}_p${profileId}`;
}

export function calendarScopeProfileId(scope) {
  const match = String(scope || "").match(/_p(\d+)$/);
  return match ? match[1] : "";
}
