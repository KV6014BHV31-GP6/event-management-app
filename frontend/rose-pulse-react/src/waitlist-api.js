import {demoTransport} from "./demo-transport.js";

export function waitlistRequest(runtime, user, path, data, method = data ? "PUT" : "GET") {
  if (!/^\/(events|registrations|offers)\/[A-Za-z0-9_-]+(\/(accept|decline))?$/.test(path))
    return Promise.reject(new Error("Invalid booking reference."));
  return runtime.withVerifiedAccount(async (token, actor) => {
    if (!user?.id || actor?.id !== user.id) throw new Error("The selected account changed.");
    const response = await demoTransport.fetch("/api/v2/waitlist" + path, {
      method, headers: {Authorization: "Bearer " + token, ...(data ? {"Content-Type": "application/json"} : {})},
      ...(data ? {body: JSON.stringify(data)} : {}),
      signal: AbortSignal.timeout(15000), cache: "no-store", credentials: "omit", redirect: "error",
    });
    if (!response.ok) {
      const error = new Error("Refresh the booking to verify its latest status.");
      error.status = response.status;
      throw error;
    }
    return response.json();
  });
}
