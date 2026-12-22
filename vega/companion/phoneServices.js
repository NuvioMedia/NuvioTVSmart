// The phone routes of the other TVs' local service (services/plugin-http.cjs).
import * as fontUpload from "../../services/subtitle-font-upload.cjs";
import * as phoneConfig from "../../services/phone-config.cjs";
import * as posterConfig from "../../services/custom-poster-config.cjs";

const SERVICES = {
  "/font-upload": fontUpload,
  "/phone-config": phoneConfig,
  "/poster-config": posterConfig
};
const failure = (status) => ({ status, json: { returnValue: false } });

export async function handlePhoneService({ route, payload }) {
  const service = Object.hasOwn(SERVICES, route) ? SERVICES[route] : null;
  if (!service) return failure(404);
  const { action, token } = payload;
  if (action === "start") {
    try {
      return { status: 200, json: { returnValue: true, ...(await service.start(payload)) } };
    } catch {
      return failure(503);
    }
  }
  if (action === "read") {
    const state = service.read(token, payload.revision);
    return state ? { status: 200, json: state } : failure(410);
  }
  if (action === "respond" && service.respond) {
    const { id, status, body, contentType } = payload;
    return {
      status: 200,
      json: { returnValue: service.respond(token, id, status, body, contentType) }
    };
  }
  if (action === "stop") return { status: 200, json: { returnValue: service.stop(token) } };
  return failure(400);
}
