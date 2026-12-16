import { createAccountClient, validateNewPassword } from "./account-api.js";
import { changeLanguage, savedLanguage } from "./i18n/index.js";
import { DEMO_PROFILE } from "./demo-transport.js";
import { ApiError, createApi } from "../../live/api.mjs";
import { browserSessionStorage, createSession } from "../../live/session.mjs";
import { createOfflineStore } from "./offline/queue.js";
import { createManualSync } from "./offline/sync.js";
import { createPhase2Api, validateFileReference } from "./phase2-api.js";
import { createMinimumRegistrationController } from "./minimum-registration.js";
import { createSyntheticAccess } from "./offline/access.js";
import {
  createGalleryEventController,
  createGalleryEditController,
} from "./gallery-controller.js";

import {
  createEventController,
  createEventImageController,
} from "../../live/create-event.mjs";
import { createEditEventController } from "../../live/edit-event.mjs";
import {
  createRegistrationController,
  createGuestRegistrationController,
} from "../../live/registration.mjs";
import { createRegistrationsController } from "../../live/registrations-page.mjs";

export { ApiError };
export { eventFormValues } from "../../live/edit-event.mjs";
export { safeImagePath } from "../../live/image-path.mjs";

// The original signup module mounts DOM unconditionally. Keep its reviewed payload
// validation here without importing that side effect into React.
export function signupPayload({ username, password } = {}) {
  if (
    typeof username !== "string" ||
    !username.trim() ||
    [...username].length < 3 ||
    [...username].length > 20
  )
    throw new ApiError("validation", "Enter a username with 3–20 characters.");
  try { validateNewPassword(password); }
  catch { throw new ApiError("validation", "Use a password of 12–72 UTF-8 bytes."); }
  return { username, password };
}

export function observableController(factory, sync = () => {}) {
  const listeners = new Set();
  const controller = factory(() => {
    sync();
    for (const listener of listeners) listener();
  });
  return {
    controller,
    getSnapshot: () => controller.state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function createSignupController({ api, onChange = () => {} }) {
  let state = { status: "idle", message: "", user: null };
  const emit = (next) => {
    state = next;
    onChange();
  };
  return {
    get state() {
      return state;
    },
    async submit(values) {
      if (["submitting", "success", "uncertain"].includes(state.status)) return;
      let payload;
      try {
        payload = signupPayload(values);
      } catch (error) {
        emit({ status: "error", message: error.message, user: null });
        return;
      }
      emit({
        status: "submitting",
        message: "Creating your account…",
        user: null,
      });
      try {
        const user = await api.createUser(payload);
        emit({
          status: "success",
          message: "Account created. Log in to continue.",
          user,
        });
      } catch (error) {
        const rejected =
          (error.kind === "duplicate" && error.status === 400) ||
          (error.kind === "validation" && error.status === 422);
        emit({
          status: rejected ? "error" : "uncertain",
          user: null,
          message: rejected
            ? error.message
            : "We could not confirm whether your account was created. Do not submit again. Use Log in to check your account.",
        });
      } finally {
        payload.password = "";
      }
    },
  };
}

/** React owns presentation; reviewed API, Session and write controllers own contracts. */
export function createRuntime({
  api = createPhase2Api(),
  storage = browserSessionStorage(),
  offlineAccessStorage,
} = {}) {
  let bearer = null;
  let offlineActor = null;
  try {
    bearer = storage?.getItem("rose.live.access-token") || null;
  } catch {
    /* unavailable storage never unlocks another actor */
  }
  const readLocalAccess = () => createSyntheticAccess({ storage: offlineAccessStorage });
  const syntheticAccess = readLocalAccess();
  // localStorage is shared by accounts in other tabs. A warm reload also
  // needs the staff reference last verified in this token's own tab.
  const tabStaffKey = "rose.offline.synthetic-tab-staff.v1";
  const staffReference = (actor) => actor ? `${actor.role}:${actor.id}` : "locked";
  const bindTab = (actor, explicitLock = false) => {
    try {
      if (actor || explicitLock || storage?.getItem(tabStaffKey) || readLocalAccess().candidate)
        storage?.setItem(tabStaffKey, staffReference(actor));
    } catch { /* no persisted warm recovery */ }
  };
  const sameStaff = (left, right) => Boolean(left && right && left.id === right.id && left.role === right.role);
  let recoveryCandidate = null;
  const eligibleCandidate = (access) => {
    const candidate = access.candidate;
    if (!candidate) return null;
    try {
      const reference = storage?.getItem(tabStaffKey);
      if (session.hasToken) return reference === staffReference(candidate) ? candidate : null;
      return reference == null && (offlineActor || globalThis.navigator?.onLine === false) ? candidate : null;
    } catch { return null; }
  };
  const sessionApi = {
    ...api,
    async login(values) {
      const revision = session.revision;
      const token = await api.login(values);
      if (revision !== session.revision)
        throw new ApiError("aborted", "Login cancelled.");
      bearer = token;
      return token;
    },
  };
  const session = createSession({ api: sessionApi, storage });
  const identityContext = () => ({
    revision: session.revision,
    actorId: session.user?.id ?? null,
    token: bearer,
  });
  const isCurrentIdentity = (context) => Boolean(context &&
    context.revision === session.revision &&
    context.actorId === (session.user?.id ?? null) &&
    context.token === bearer && session.hasToken);
  const changedIdentity = () => new ApiError("aborted", "Your account changed. Verify your login again.");
  const offline = createOfflineStore(DEMO_PROFILE ? {name:"rose-demo-synthetic-offline-v1"} : {});
  const rememberActor = (profile) => {
    offlineActor = syntheticAccess.remember(profile);
    bindTab(offlineActor);
    if (recoveryCandidate) recoveryCandidate = offlineActor;
  };
  const lockOfflineActor = (explicitLock = session.hasToken) => {
    recoveryCandidate = null;
    bindTab(null, explicitLock);
    syntheticAccess.lock();
    offlineActor = null;
  };
  const listeners = new Set();
  const stores = new Map();
  let identityBlocked = false;
  let accountProfile = null;
  let manualLanguageRevision = null;
  let draftOwner = null;
  const drafts = new Map();
  const ownerKey = actor => actor && JSON.stringify([actor.id, actor.role]);
  const bindDraftOwner = actor => {
    const next = ownerKey(actor);
    if (next !== draftOwner) drafts.clear();
    draftOwner = next;
  };
  const mayUseDraft = revision => session.user && !identityBlocked && !snapshot.checking &&
    draftOwner === ownerKey(session.user) && revision === session.revision;
  let snapshot = {
    user: null,
    hasToken: session.hasToken,
    revision: session.revision,
    persistent: session.persistent,
    checking: true,
    profile: null,
    languageChoice: 0,
    retryRestore: false,
    identityBlocked,
    localDraftRecovery: null,
    offlineActor,
    offlineCandidate: syntheticAccess.candidate,
    message: "",
  };
  const publish = (patch) => {
    if (snapshot.user && (!session.user || snapshot.revision !== session.revision)) {
      accountProfile = null;
      void changeLanguage(savedLanguage(), null);
    }
    snapshot = {
      ...snapshot,
      profile: session.user && accountProfile?.revision === session.revision ? accountProfile.value : null,
      user: session.user,
      hasToken: session.hasToken,
      revision: session.revision,
      persistent: session.persistent,
      identityBlocked,
      localDraftRecovery: recoveryCandidate,
      offlineActor,
      offlineCandidate: syntheticAccess.candidate,
      ...patch,
    };
    for (const listener of listeners) listener();
  };
  const checkLocalRecovery = (access) => {
    if (!recoveryCandidate) return false;
    if (recoveryCandidate.expires_at > Date.now() && sameStaff(recoveryCandidate, eligibleCandidate(access))) return true;
    recoveryCandidate = null;
    offlineActor = null;
    publish({});
    return false;
  };
  const currentOfflineActor = (actor) => sameStaff(actor, offlineActor) &&
    (!recoveryCandidate || checkLocalRecovery(readLocalAccess()));
  const sync = () => {
    // Session intentionally clears rejected credentials on 401. Preserve the
    // failed-identity latch until an explicit local logout, so that clearing a
    // token cannot silently turn an authenticated operation into Guest mode.
    if (snapshot.hasToken && !session.hasToken) {
      identityBlocked = true;
      lockOfflineActor();
    }
    if (
      snapshot.user !== session.user ||
      snapshot.revision !== session.revision ||
      snapshot.hasToken !== session.hasToken
    )
      publish({});
  };
  let restorePromise;
  let restored = false;
  let signingIn = false;
  let runtime;
  // Bind the coordinator and its identity checks to exactly one local queue.
  const workspace = (store) => {
    let manualIdentity;
    const manualRequest = (method, args) => {
      if (!isCurrentIdentity(manualIdentity) || !currentOfflineActor(args[3]) || args[2] !== manualIdentity.token ||
        args[3]?.id !== manualIdentity.verifiedActorId) throw changedIdentity();
      return api[method](...args);
    };
    const manualSync = createManualSync({
      store,
      api: {
        submitOfflineBatch: (...args) => manualRequest("submitOfflineBatch", args),
        getOfflineBatch: (...args) => manualRequest("getOfflineBatch", args),
        offlineDocument: (...args) => manualRequest("offlineDocument", args),
      },
      verifyIdentity: async (actor) => {
        manualIdentity = null;
        const context = identityContext();
        const verified = await runtime.freshOfflineIdentity(actor);
        if (!isCurrentIdentity(context) || verified.token !== context.token || verified.actor.id !== actor.id)
          throw changedIdentity();
        manualIdentity = { ...context, verifiedActorId: verified.actor.id };
        return verified;
      },
      blockAuth: (status) => {
        if (isCurrentIdentity(manualIdentity)) runtime.blockOfflineAuth(status);
      },
    });
    return { offline: store, manualSync };
  };
  runtime = {
    api,
    session,
    ...workspace(offline),
    sampleWorkspace: DEMO_PROFILE
      ? workspace(createOfflineStore({ name: "rose-demo-sample-offline-v1" }))
      : null,
    sync,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => snapshot,
    restore({ force = false } = {}) {
      if (restorePromise) return restorePromise;
      if (signingIn) return Promise.resolve();
      if (restored && !force && !snapshot.retryRestore) return Promise.resolve();
      const hadIdentity = session.hasToken;
      const token = bearer;
      const expectedOwner = draftOwner || ownerKey(recoveryCandidate || eligibleCandidate(readLocalAccess()));
      const pending = session.restore({ matchesIdentity: profile => !expectedOwner || ownerKey(profile) === expectedOwner });
      const revision = session.revision;
      offlineActor = null;
      const attempt = pending
        .then(() => {
          if (revision !== session.revision || token !== bearer) return;
          if (session.user) {
            recoveryCandidate = null;
            rememberActor(session.user);
            bindDraftOwner(session.user);
            identityBlocked = false;
          } else if (!hadIdentity) recoveryCandidate = eligibleCandidate(readLocalAccess());
          publish({ checking: false, retryRestore: false, message: "" });
        })
        .catch((error) => {
          // Only this restore's own current401 clear may advance its epoch once.
          const ownedClear = error.status === 401 && session.revision === revision + 1 &&
            !session.hasToken && !session.user && token === bearer;
          if (!ownedClear && (revision !== session.revision || token !== bearer)) return;
          if (hadIdentity) identityBlocked = true;
          if (error.status === 401) bearer = null;
          if ([401, 403].includes(error.status)) lockOfflineActor();
          else if (hadIdentity && ((error.kind === "network" && error.status === 0) ||
            (globalThis.document?.documentElement.dataset.shellUnavailable === "true" &&
              [500, 502, 503, 504].includes(error.status))))
            recoveryCandidate = eligibleCandidate(readLocalAccess());
          publish({ checking: false, retryRestore: hadIdentity && (["network", "timeout"].includes(error.kind) || error.status >= 500), message: error.message });
        })
        .finally(() => { if (restorePromise === attempt) { restorePromise = null; restored = true; } });
      restorePromise = attempt;
      publish({ checking: true, retryRestore: false });
      return restorePromise;
    },
    async signIn(values) {
      signingIn = true;
      restorePromise = null;
      lockOfflineActor();
      bearer = null;
      const pending = session.signIn(values);
      const revision = session.revision;
      publish({ checking: true, retryRestore: false });
      try {
        const result = await pending;
        if (revision !== session.revision) throw changedIdentity();
        rememberActor(result.user);
        bindDraftOwner(result.user);
        restored = true;
        identityBlocked = false;
        publish({
          checking: false,
          message: result.persistent
            ? ""
            : "Session storage is unavailable. Your login lasts only while this page stays open.",
        });
        return result;
      } catch (error) {
        if (revision === session.revision) {
          bearer = null;
          identityBlocked = true;
          publish({ checking: false });
        }
        throw error;
      } finally {
        if (revision === session.revision) { signingIn = false; sync(); }
      }
    },
    saveFormDraft(key, values, revision = snapshot.revision) {
      if (!mayUseDraft(revision) || !/^(legacy|journey):[^:]+$/.test(key)) return;
      const fields = {};
      for (const name of ["first_name", "last_name", "gender", "phone", "national_id", "age_group_code", "income_band_code", "marriage_status", "source_kind"]) {
        if (typeof values?.fields?.[name] === "string") fields[name] = values.fields[name];
      }
      const files = [];
      let needsReselect = values?.needsReselect === true;
      for (const file of values?.files || []) {
        try { files.push(validateFileReference(file, "supporting_document")); }
        catch { needsReselect = true; }
      }
      drafts.set(key, { fields, files, needsReselect });
    },
    readFormDraft(key) {
      return mayUseDraft(snapshot.revision) && drafts.has(key) ? structuredClone(drafts.get(key)) : null;
    },
    clearFormDraft(key, revision = snapshot.revision) {
      if (mayUseDraft(revision)) drafts.delete(key);
    },
    chooseAccountLanguage(language) {
      if (!["en", "ms"].includes(language) || !session.user || identityBlocked || snapshot.checking) return;
      manualLanguageRevision = session.revision;
      publish({languageChoice: snapshot.languageChoice + 1});
      return changeLanguage(language, null);
    },
    async applyAccountProfile(value, revision, savedLanguageChoice) {
      if (revision !== session.revision || !session.user || snapshot.checking || identityBlocked) return;
      const current = accountProfile?.revision === revision ? accountProfile.value : null;
      if (current && current.version > value.version) return;
      const confirmedSave = savedLanguageChoice !== undefined && savedLanguageChoice === snapshot.languageChoice;
      if (confirmedSave) manualLanguageRevision = null;
      accountProfile = { value, revision };
      publish({});
      if (revision === session.revision && accountProfile?.value === value && manualLanguageRevision !== revision &&
          (confirmedSave || !current || current.preferred_language !== value.preferred_language)) {
        await changeLanguage(value.preferred_language, null);
      }
    },
    async loadAccountProfile() {
      const context = identityContext();
      if (!context.actorId || snapshot.checking || identityBlocked) return;
      const client = createAccountClient({ actorId: context.actorId, authorize: operation => runtime.withVerifiedAccount(operation) });
      try {
        const { profile } = await client.getProfile();
        if (isCurrentIdentity(context)) await runtime.applyAccountProfile(profile, context.revision);
      } finally { client.cancelRequests(); }
    },
    logout() {
      signingIn = false;
      restorePromise = null;
      bindDraftOwner(null);
      restored = true;
      const removed = session.logout();
      bearer = null;
      lockOfflineActor(true);
      identityBlocked = false;
      publish({
        checking: false,
        retryRestore: false,
        message: removed
          ? "You have logged out on this device. Offline synthetic drafts are retained but locked until the same account logs in."
          : "Logged out in memory. Close this tab to clear unavailable browser storage.",
      });
    },
    unlockSyntheticWorkspace(options) {
      const access = readLocalAccess();
      if (session.user || snapshot.checking || !checkLocalRecovery(access))
        throw new ApiError(
          "forbidden",
          "Log in online again to unlock this account.",
          403,
        );
      offlineActor = access.unlock(options);
      publish({});
      return offlineActor;
    },
    recheckLocalRecovery() { checkLocalRecovery(readLocalAccess()); },
    async freshOfflineIdentity(expectedActor) {
      if (!bearer || !session.hasToken || !currentOfflineActor(expectedActor))
        throw new ApiError(
          "unauthorized",
          "Log in online before syncing local drafts.",
          401,
        );
      const context = identityContext();
      try {
        const profile = await api.getMe(context.token);
        if (!isCurrentIdentity(context) || !currentOfflineActor(expectedActor)) throw changedIdentity();
        if (
          !sameStaff(profile, expectedActor) ||
          !["leader", "organizer"].includes(profile.role)
        )
          throw new ApiError(
            "forbidden",
            "The account or permissions changed. Local drafts are locked.",
            403,
          );
        rememberActor(profile);
        publish({});
        return { actor: { id: profile.id, role: profile.role }, token: context.token };
      } catch (error) {
        if (isCurrentIdentity(context) && [401, 403].includes(error.status)) {
          if (error.status === 401) { session.logout(); bearer = null; }
          identityBlocked = true;
          lockOfflineActor();
          publish({});
        }
        throw error;
      }
    },
    blockOfflineAuth(status) {
      if ([401, 403].includes(status)) {
        if (status === 401) { session.logout(); bearer = null; }
        identityBlocked = true;
        lockOfflineActor();
        publish({});
      }
    },
    async withVerifiedAccount(operation, { roles } = {}) {
      const expected = session.user;
      const context = identityContext();
      if (!expected || !bearer || !session.hasToken || snapshot.checking || identityBlocked)
        throw new ApiError(
          "unauthorized",
          "Please log in and verify your account first.",
          401,
        );
      let sent = false;
      let profile;
      try {
        profile = await api.getMe(context.token);
        if (!isCurrentIdentity(context)) throw changedIdentity();
        if (offlineActor && !sameStaff(profile, offlineActor)) {
          lockOfflineActor();
          publish({});
        }
        if (
          profile.id !== expected.id || profile.role !== expected.role ||
          (roles && !roles.includes(profile.role))
        )
          throw new ApiError(
            "forbidden",
            "Your account identity or permissions changed. Log in again.",
            403,
          );
        sent = true;
        const result = await operation(context.token, profile);
        if (!isCurrentIdentity(context))
          throw new ApiError(
            "uncertain",
            "Your session changed while submitting. Do not send this action again.",
          );
        return result;
      } catch (error) {
        if (!isCurrentIdentity(context)) {
          if (sent) throw new ApiError("uncertain", "Your session changed while submitting. Do not send this action again.");
          throw changedIdentity();
        }
        if (error.status === 401) {
          session.logout();
          bearer = null;
          identityBlocked = true;
          lockOfflineActor();
          publish({});
        } else if (!profile && error.status === 403) {
          lockOfflineActor();
          publish({});
        }
        throw error;
      }
    },
    beginAnotherEvent() {
      const prefix = `${session.revision}:${session.user?.id ?? "guest"}:`;
      const key = `${prefix}create:`;
      if (stores.get(key)?.controller.state.status !== "success") return false;
      stores.delete(key);
      stores.delete(`${prefix}image:create`);
      return true;
    },
    beginAnotherSignup() {
      if (stores.get("signup")?.controller.state.status !== "success")
        return false;
      stores.delete("signup");
      return true;
    },
    beginAnotherEdit(id) {
      const prefix = `${session.revision}:${session.user?.id ?? "guest"}:`;
      const key = `${prefix}edit:${id}`;
      if (stores.get(key)?.controller.state.status !== "success") return false;
      stores.delete(key);
      stores.delete(`${prefix}image:${id}`);
      return true;
    },
    store(kind, { event, mode } = {}) {
      const key =
        kind === "signup"
          ? kind
          : `${session.revision}:${session.user?.id ?? "guest"}:${kind}:${event?.public_id ?? mode ?? ""}`;
      if (!stores.has(key)) {
        const factory = (onChange) => {
          if (kind === "signup")
            return createSignupController({ api, onChange });
          if (kind === "create")
            return createGalleryEventController({ session, onChange });
          if (kind === "image")
            return createEventImageController({ session, onChange });
          if (kind === "edit")
            return createGalleryEditController({ api, session, onChange });
          if (kind === "registration")
            return createMinimumRegistrationController({
              session,
              event,
              onChange,
            });
          if (kind === "guest")
            return createMinimumRegistrationController({
              api,
              session,
              event,
              guest: true,
              canSubmit: () => !identityBlocked && !snapshot.checking,
              onChange,
            });
          if (kind === "records")
            return createRegistrationsController({ session, mode, onChange });
          throw new TypeError("Unknown controller");
        };
        stores.set(key, observableController(factory, sync));
      }
      return stores.get(key);
    },
  };
  return runtime;
}
