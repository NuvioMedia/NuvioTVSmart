import { createDebridIntegrationState } from "./settingsIntegrationDetailDebridState.js";
import { registerDebridIntegrationActions } from "./settingsIntegrationDetailDebridActions.js";
import { renderDebridIntegrationMarkup } from "./settingsIntegrationDetailDebridMarkup.js";

export function renderDebridIntegrationDetail(model) {
  const state = createDebridIntegrationState(model);
  registerDebridIntegrationActions.call(this, model, state);
  return renderDebridIntegrationMarkup.call(this, model, state);
}
