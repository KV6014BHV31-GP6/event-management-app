import { legacyEventFormValues, legacyEventControllerValues } from "./legacy-event-time.js";
import "./guest.css";
import { eventTimeZone, formatEventSchedule, formatEventTime } from "./shell-event-time.js";
import { ShellRegistrationList } from "./ShellRegistrationList.jsx";
import ShellUpdate from "./pwa/ShellUpdate.jsx";
import JourneyWorkspace from "./JourneyWorkspace.jsx";
import { eventGroup, discoveryView, eventPresentation, publicDiscovery, readDiscovery, matchesDiscovery } from "./event-discovery.js";
import { AccountProfile, RecoveryWorkspace } from "./AccountWorkspace.jsx";
import { DemoImage, DemoControls, DemoToolsProvider } from "./DemoControls.jsx";
import { tr } from "./i18n/index.js";
import { PRESENTER_TOOLS } from "./demo-transport.js";
import {
  i18n,
  locale,
  changeLanguage,
  localizeInvalid,
  clearInvalid,
} from "./i18n/index.js";
import { useTranslation } from "react-i18next";
import React, {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { safeImagePath } from "./service.js";
import { validatedQuota } from "../../live/api.mjs";
import OfflineWorkspace from "./offline/OfflineWorkspace.jsx";
import { FilePicker, PrivateDocuments } from "./FilePicker.jsx";
import { validateFileReference } from "./phase2-api.js";
const WhatsAppConversation = React.lazy(() => import("./WhatsAppConversation.jsx"));
const OrganizerEvents = React.lazy(() =>
  import("./OrganizerWorkspace.jsx").then((module) => ({
    default: module.OrganizerEvents,
  })),
);
const OrganizerAnalytics = React.lazy(() =>
  import("./OrganizerWorkspace.jsx").then((module) => ({
    default: module.OrganizerAnalytics,
  })),
);
import EventShare from "./EventShare.jsx";
import ApplicationSuccess from "./ApplicationSuccess.jsx";
import { minimumRegistrationPayload } from "./minimum-registration.js";
import { ApplicationSummary, ParticipantFields } from "./ApplicationFields.jsx";
const Context = createContext(null);
const useApp = () => useContext(Context);
export const hrefFor = (view = "home", params = {}) =>
  `?${new URLSearchParams({
    view,
    ...Object.fromEntries(
      Object.entries(params).filter(
        ([, value]) => value !== "" && value != null,
      ),
    ),
  })}`;
const validRegistrationId = (value) => /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/.test(value);
const readLocation = () => {
  const params = new URLSearchParams(window.location.search);
  const registration = params.get("registration") || "";
  const page = Number(params.get("page"));
  return {
    view: params.get("view") || "home",
    returnView: ["whatsapp", "operations", "registrations"].includes(params.get("returnView")) ? params.get("returnView") : "",
    event: params.get("event") || "",
    ref: params.get("ref") || "",
    guestLookup: params.get("booking") === "1",
    registration: validRegistrationId(registration) ? registration : "",
    keyword: params.get("keyword") || "",
    group: ["community", "demo", "past"].includes(params.get("group")) ? params.get("group") : "all",
    page: Number.isSafeInteger(page) && page > 0 ? page : 1,
    pageSize: [3, 6, 12, 24].includes(Number(params.get("pageSize")))
      ? Number(params.get("pageSize"))
      : 6,
  };
};
const locked = (state) =>
  ["submitting", "success", "uncertain"].includes(state.status);
const titleCase = (value) =>
  typeof value === "string"
    ? tr(value.charAt(0).toUpperCase() + value.slice(1))
    : "Unknown";
export function Icon({ name, size = 20, ...rest }) {
  const paths = {
    home: "m3 10 9-7 9 7v10H3Zm6 10v-7h6v7",
    calendar: "M5 5h14v16H5ZM8 2v6m8-6v6M5 10h14m-10 4h1m4 0h1m-6 3h1",
    ticket: "M4 4h16v6a2 2 0 0 0 0 4v6H4v-6a2 2 0 0 0 0-4Zm8 0v3m0 3v3m0 3v4",
    plus: "M12 4v16M4 12h16",
    users:
      "M16 21v-3a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v3m18 0v-3a4 4 0 0 0-3-4M10 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm6 0a4 4 0 0 1 0 8",
    search: "M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm6 14 5 5",
    location:
      "M12 22s8-7 8-13A8 8 0 0 0 4 9c0 6 8 13 8 13Zm0-16a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
    arrow: "M4 12h16m-6-6 6 6-6 6",
    back: "M20 12H4m6-6-6 6 6 6",
    globe:
      "M3 12h18M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 0c5 5 5 15 0 20-5-5-5-15 0-20",
    user: "M20 21v-2a7 7 0 0 0-14 0v2M13 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
    logout: "M9 4H4v16h5m6-12 5 4-5 4m-7-4h12",
    menu: "M4 6h16M4 12h16M4 18h16",
    help: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-3 6a3 3 0 1 1 4 3c-1 0-1 1-1 2m0 3h.01",
    clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 3v6l4 2",
    check: "m5 12 4 4L19 6",
    close: "m6 6 12 12M6 18 18 6",
    upload: "M12 16V3m-5 5 5-5 5 5M4 15v6h16v-6",
    edit: "m15 4 5 5M4 20l4-1L21 6l-4-4L4 15Z",
    leaf: "M4 20C2 7 7 2 21 3c0 13-6 19-17 17Zm0 0L17 7",
    heart: "M12 21 3 12C-3 3 8-1 12 6c4-7 15-3 9 6Z",
    mail: "M3 5h18v14H3Zm0 0 9 8 9-8",
    chevron: "m9 5 7 7-7 7",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...rest}
    >
      <path d={paths[name] || paths.calendar} />
    </svg>
  );
}
export function Brand({ compact = false }) {
  return (
    <span className={`brand ${compact ? "brand-compact" : ""}`}>
      <img className="brand-leaf" src="/images/r4/rose-mark.svg" width="41.8" height="41.8" alt="" />
      <span>
        <strong>ROSE<span className="brand-dot">·</span>PULSE</strong>
        {!compact && <small>{tr("Community Health \xB7 People \xB7 Opportunity")}</small>}
      </span>
    </span>
  );
}
function Link({ view, params, children, className = "", onClick, ...rest }) {
  const { navigate, route } = useApp();
  const linkedParams = route.ref && params?.event===route.event ? {...params,ref:route.ref} : params;
  return (
    <a
      href={hrefFor(view, linkedParams)}
      className={className}
      onClick={(event) => {
        onClick?.(event);
        if (
          !event.defaultPrevented &&
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          event.preventDefault();
          navigate(view, linkedParams);
        }
      }}
      {...rest}
    >
      {children}
    </a>
  );
}
export function Notice({ children, error = false, ...rest }) {
  return children ? (
    <div
      className={`notice ${error ? "notice-error" : ""}`}
      role={error ? "alert" : "status"}
      {...rest}
    >
      {React.Children.map(children, (child) =>
        typeof child === "string" && child.length > 12 ? tr(child) : child,
      )}
    </div>
  ) : null;
}
function Heading({ eyebrow, title, children, actions }) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {children && <p className="muted">{children}</p>}
      </div>
      {actions}
    </div>
  );
}
function Back({ event }) {
  const { navigate } = useApp();
  const previous = window.history.state?.catalogue;
  return <Link view={event ? "event" : "events"}
    params={event ? {event} : previous?.params}
    className="back-link" onClick={e => {
      if (!event && previous && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && e.button === 0) {
        e.preventDefault();
        navigate("events", previous.params, {restoreCatalogue: previous});
      }
    }}>
    <Icon name="back" size={17} />{event ? tr("Event details") : tr("All events")}
  </Link>;
}
function Status({ value }) {
  const normalized = [
    "pending",
    "approved",
    "waiting",
    "cancelled",
    "rejected",
    "active",
    "completed",
    "published",
    "postponed",
    "draft",
  ].includes(value?.toLowerCase())
    ? value.toLowerCase()
    : "unknown";
  return (
    <span className={`status status-${normalized}`}>
      {normalized === "unknown" ? tr("Unknown") : titleCase(value)}
    </span>
  );
}
function useController(store) {
  return [
    useSyncExternalStore(store.subscribe, store.getSnapshot),
    store.controller,
  ];
}
function canOpenDrafts(auth) {
  if (auth.checking) return false;
  if (auth.user) return !auth.identityBlocked && auth.offlineActor?.id === auth.user.id &&
    ["leader", "organizer"].includes(auth.user.role);
  return Boolean(auth.localDraftRecovery);
}

function Shell({ children }) {
  const { auth, route, runtime, navigate } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef(null);
  const menuPanel = useRef(null);
  const closeNavigation = () => {
    setMenuOpen(false);
    menuTrigger.current?.focus();
  };
  useEffect(() => {
    if (!menuOpen) return;
    const panel = menuPanel.current;
    const focusable = () => Array.from(panel?.querySelectorAll('a[href], button:not([disabled])') || []);
    focusable()[0]?.focus();
    const close = e => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeNavigation();
      } else if (e.key === "Tab") {
        const controls = focusable();
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [menuOpen]);
  const [mobile, setMobile] = useState(
    () => window.matchMedia?.("(max-width: 700px)").matches ?? false,
  );
  const [languageOpen, setLanguageOpen] = useState(false);
  const languageTrigger = useRef(null);
  const languageMenu = useRef(null);
  const closeLanguage = () => {
    setLanguageOpen(false);
    languageTrigger.current?.focus();
  };
  useEffect(() => {
    if (!languageOpen) return;
    const outside = event => {
      if (!languageMenu.current?.contains(event.target)) setLanguageOpen(false);
    };
    const escape = event => { if (event.key === "Escape") closeLanguage(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [languageOpen]);
  const role = auth.user?.role;
  const taskView = ["apply", "manage", "registrations", "operations", "create", "edit", "leader", "offline", "login", "signup", "recovery"].includes(route.view);
  const [search, setSearch] = useState(route.keyword);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 700px)");
    if (!media) return;
    const changed = () => {
      setMobile(media.matches);
      if (!media.matches) setMenuOpen(false);
    };
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  useEffect(() => {
    setSearch(route.keyword);
    if (menuOpen) document.getElementById("main")?.focus();
    setMenuOpen(false);
  }, [route.view, route.keyword]);
  const nav = [
    {
      view: "home",
      icon: "home",
      label: "Home",
    },
    {
      view: "events",
      icon: "calendar",
      label: "Events",
    },
    {
      view: "registrations",
      icon: "ticket",
      label: "My registrations",
      role: "user",
    },
    {view: "operations", icon: "users", label: "Event operations", role: "organizer"},
    {view: "whatsapp", icon: "ticket", label: "WhatsApp", role: "user"},
    {
      view: "create",
      icon: "plus",
      label: "Create event",
      role: "organizer",
    },
    {
      view: "manage",
      icon: "users",
      label: "Manage registrations",
      role: "organizer",
    },
    {
      view: "organizer-events",
      icon: "calendar",
      label: "Your events",
      role: "organizer",
    },
    {
      view: "analytics",
      icon: "users",
      label: "Registration overview",
      role: "organizer",
    },
    {
      view: "leader",
      icon: "users",
      label: "Leader workspace",
      role: "leader",
    },
    {
      view: "offline",
      icon: "ticket",
      label: "Offline drafts",
    },
    {
      view: "profile",
      icon: "user",
      label: "Profile",
    },
  ];
  const items = nav.filter(
    (item) => item.view === "offline" ? canOpenDrafts(auth) :
      !item.role ||
      item.role === auth.user?.role ||
      (item.view === "registrations" && !auth.user),
  ).map(item => item.view === "registrations" && !auth.user
    ? {...item, view: "operations", params: {booking: "1"}}
    : item);
  const parentView = ["apply", "event"].includes(route.view) ? "events"
    : route.view === "edit" ? "organizer-events"
    : route.view === "operations" && role === "leader" ? "leader"
    : route.view === "operations" && role === "organizer" && route.registration ? "manage"
    : route.view;
  const mobileWorkspaceActive = ["manage", "registrations", "leader", "operations", "edit", "organizer-events", "analytics", "offline", "create"].includes(route.view);
  const currentItem = item => parentView === item.view &&
    (item.view !== "operations" || route.guestLookup === Boolean(item.params?.booking));
  const submitSearch = (event) => {
    event.preventDefault();
    navigate("events", {
      keyword: search,
      group: route.view === "events" ? route.group : "all",
      page: 1,
      pageSize: route.pageSize,
    });
  };
  return (
    <div className={`app-shell route-${route.view}`}>
      <a href="#main" className="skip-link">
        {tr("Skip to main content")}
      </a>
      <aside
        className={`sidebar ${menuOpen ? "is-open" : ""}`}
        ref={menuPanel}
        id="main-navigation-panel"
        role={mobile && menuOpen ? "dialog" : undefined}
        aria-modal={mobile && menuOpen ? true : undefined}
        aria-label={mobile && menuOpen ? tr("Main navigation") : undefined}
        inert={mobile && !menuOpen}
        aria-hidden={mobile && !menuOpen ? true : undefined}
      >
        <Link
          view="home"
          className="sidebar-mark"
          aria-label={tr("ROSE PULSE home")}
          onClick={() => { if (mobile) { setMenuOpen(false); document.getElementById("main")?.focus(); } }}
        >
          <Brand compact />
        </Link>
        <button className="sidebar-close icon-button" type="button"
          aria-label={tr("Close navigation")} onClick={closeNavigation}>
          <Icon name="close" />
        </button>
        <nav aria-label={tr("Main navigation")}>
          {items.map((item) => (
            <Link
              key={item.label}
              view={item.view}
              params={item.params}
              className={`nav-item ${currentItem(item) ? "is-active" : ""}`}
              aria-label={tr(item.label)}
              aria-current={currentItem(item) ? "page" : undefined}
              onClick={() => { if (mobile) { setMenuOpen(false); document.getElementById("main")?.focus(); } }}
            >
              <Icon name={item.icon} />
              <span>{tr(item.label)}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <p className="sidebar-note">
            {tr("A place for everyone.")}
            <br />
            {tr("A community for you.")}
          </p>
          <Link
            view="help"
            className="nav-item"
            aria-label={tr("Help & information")}
            onClick={() => { if (mobile) { setMenuOpen(false); document.getElementById("main")?.focus(); } }}
          >
            <Icon name="help" />
            {tr("Help & information")}
          </Link>
          {auth.user || auth.hasToken ? (
            <button
              className="nav-item"
              aria-label={tr("Log out")}
              onClick={() => {
                runtime.logout();
                navigate("login", /^[a-zA-Z0-9_-]{21}$/.test(route.event) ? {event: route.event} : {});
              }}
            >
              <Icon name="logout" />
              {tr("Log out")}
            </button>
          ) : (
            <Link view="login" className="nav-item" aria-label={tr("Log in")}>
              <Icon name="logout" />
              {tr("Log in")}
            </Link>
          )}
        </div>
      </aside>
      {menuOpen && (
        <button
          className="menu-shade"
          aria-hidden="true"
          tabIndex={-1}
          onClick={closeNavigation}
        />
      )}
      <div className="workspace">
        <ShellUpdate />
        <header className="masthead">
          <button
            className="icon-button mobile-menu" ref={menuTrigger}
            aria-label={tr("Open navigation")}
            aria-expanded={menuOpen}
            aria-controls="main-navigation-panel"
            onClick={() => setMenuOpen(!menuOpen)}
          >
            <Icon name="menu" />
          </button>
          <Link view="home" aria-label={tr("ROSE PULSE home")}>
            <Brand />
          </Link>
          <p className="masthead-title">{route.view === "home" && role === "organizer" ? tr("Organizer workspace")
            : route.view === "home" && role === "leader" ? tr("Leader workspace")
            : route.view === "home" || route.view === "events" ? tr("Explore community events")
            : tr(items.find(item => item.view === route.view)?.label || "ROSE · PULSE")}</p>
        </header>
        <div className="toolbar">
          {!taskView && route.view !== "home" && <form className="search" role="search" onSubmit={submitSearch}>
            <Icon name="search" size={18} />
            <label className="sr-only" htmlFor="global-search">
              {tr("Search events")}
            </label>
            <input
              id="global-search"
              type="search"
              placeholder={tr("Search events, keywords\u2026")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <button type="submit" aria-label={tr("Search events")}>
              <Icon name="arrow" size={17} />
            </button>
          </form>}
          <div className="toolbar-account">
            <div className="language-control" ref={languageMenu}>
              <button
                className="language-button" ref={languageTrigger}
                aria-expanded={languageOpen}
                onClick={() => setLanguageOpen(!languageOpen)}
              >
                <Icon name="globe" size={18} />
                {i18n.resolvedLanguage === "ms" ? tr("MS") : "EN"}
              </button>
              {languageOpen && (
                <div className="language-popover" role="status">
                  <strong>{tr("Choose language")}</strong>
                  <div className="language-options">
                    <button
                      className="text-button"
                      lang="en"
                      aria-pressed={i18n.resolvedLanguage === "en"}
                      onClick={() => {
                        if (auth.user) runtime.chooseAccountLanguage("en"); else changeLanguage("en");
                        closeLanguage();
                      }}
                    >
                      {tr("English")}
                    </button>
                    <button
                      className="text-button"
                      lang="ms"
                      aria-pressed={i18n.resolvedLanguage === "ms"}
                      onClick={() => {
                        if (auth.user) runtime.chooseAccountLanguage("ms"); else changeLanguage("ms");
                        closeLanguage();
                      }}
                    >
                      {tr("Bahasa Melayu")}
                    </button>
                  </div>
                  <p>
                    {tr(
                      "Malay wording is an engineering draft. NGO language and sensitive-consent review are pending.",
                    )}
                  </p>
                  <button
                    className="text-button"
                    onClick={closeLanguage}
                  >
                    {tr("Close")}
                  </button>
                </div>
              )}
            </div>
            <span className="toolbar-divider" />
            {auth.user ? (
              <Link view="profile" params={route.event ? {event:route.event} : undefined} className="profile-link">
                <span className="avatar">
                  {auth.user.username.slice(0, 1).toUpperCase()}
                </span>
                <span>
                  {auth.profile?.display_name || auth.user.username}
                  <strong>
                    {titleCase(
                      auth.user.role === "user"
                        ? "participant"
                        : auth.user.role,
                    )}
                  </strong>
                </span>
              </Link>
            ) : (
              <>
                <Link view="login" params={route.event ? {event:route.event} : undefined} className="button button-small">{tr("Log in")}</Link>
                <Link view="signup" params={route.event ? {event:route.event} : undefined} className="button button-small">{tr("Sign up")}</Link>
              </>
            )}
          </div>
        </div>
        <main
          id="main"
          tabIndex={-1}
          onInvalidCapture={localizeInvalid}
          onInputCapture={clearInvalid}
          onChangeCapture={clearInvalid}
        >
          {auth.checking && route.view !== "login" && (
            <Notice>{tr("Verifying your saved login\u2026")}</Notice>
          )}
          {!auth.checking && auth.message && <Notice>{auth.message}
            {auth.retryRestore && <button className="text-button" onClick={() => runtime.restore()}>{tr("Retry login verification")}</button>}
          </Notice>}
          {(!auth.checking || ["login", "recovery"].includes(route.view)) && children}
        </main>
        <footer className="footer">
          <span>ROSE · PULSE</span>
          <span>{tr("Independent educational project. All activities are fictional. No medical appointments are booked.")}</span>
          <Link view="help">
            {tr("Help & information")}
            <Icon name="arrow" size={14} />
          </Link>
        </footer>
      </div>
      <nav className="mobile-nav" aria-label={tr("Mobile navigation")}>
        <Link view="home" aria-current={parentView === "home" ? "page" : undefined} className={parentView === "home" ? "is-active" : ""}>
          <Icon name="home" />
          <span>{tr("Home")}</span>
        </Link>
        <Link
          view="events"
          aria-current={parentView === "events" ? "page" : undefined} className={parentView === "events" ? "is-active" : ""}
        >
          <Icon name="calendar" />
          <span>{tr("Events")}</span>
        </Link>
        <Link
          view={auth.user?.role === "organizer" ? "manage" : auth.user?.role === "leader" ? "leader" : auth.user ? "registrations" : "operations"}
          params={auth.user ? undefined : {booking: "1"}}
          aria-current={mobileWorkspaceActive ? "page" : undefined} className={mobileWorkspaceActive ? "is-active" : ""}
        >
          <Icon name={auth.user?.role === "organizer" ? "users" : "ticket"} />
          <span>
            {auth.user?.role === "organizer" ? tr("Manage") : auth.user?.role === "leader" ? tr("Leader workspace") : tr("My bookings")}
          </span>
        </Link>
        <Link
          view="profile"
          aria-current={route.view === "profile" ? "page" : undefined} className={route.view === "profile" ? "is-active" : ""}
        >
          <Icon name="user" />
          <span>{tr("Profile")}</span>
        </Link>
      </nav>
    </div>
  );
}
export const eventDisplayState = event => event.workflow?.state || event.status;
function applicationAvailability(event, now) {
  if (event.status?.toLowerCase() === "completed" || Date.parse(event.end_time) <= now) return "Event ended";
  if (event.status?.toLowerCase() !== "active" || (event.workflow && event.workflow.state !== "published")) return "Applications closed";
  if (Date.parse(event.workflow?.registration_opens_at) > now) return "Registration has not opened";
  if (Date.parse(event.workflow?.registration_closes_at) < now) return "Applications closed";
  return "Applications open";
}
function useAvailability(event) {
  const [now, setNow] = useState(Date.now);
  const opens = event?.workflow?.registration_opens_at, closes = event?.workflow?.registration_closes_at, end = event?.end_time;
  useEffect(() => {
    const update = () => setNow(Date.now());
    const next = [Date.parse(opens), Date.parse(closes) + 1, Date.parse(end)].filter(t => t > now);
    const timer = next.length ? window.setTimeout(update, Math.min(2147483647, Math.max(1, Math.min(...next) - Date.now()))) : null;
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [opens, closes, end, now]);
  return event && applicationAvailability(event, now);
}
function RegistrationWindow({event}) {
  const workflow = event.workflow;
  if (!workflow) return null;
  return <div className="registration-window small muted">
    {workflow.registration_opens_at && <p>{tr("Registration opens")} · {formatEventTime(event, workflow.registration_opens_at)}</p>}
    {workflow.registration_closes_at && <p>{tr("Registration closes")} · {formatEventTime(event, workflow.registration_closes_at)}</p>}
    {workflow.change_notice && <p>{workflow.change_notice}</p>}
  </div>;
}
function EventImage({ event, className = "", detail = false, index = 0 }) {
  let gallery = [];
  try {
    gallery = (event.image_files || []).map((file) =>
      validateFileReference(file, "event_image"),
    );
  } catch {
    gallery = [];
  }
  const source = gallery.length
    ? gallery[Math.min(index, gallery.length - 1)].url
    : safeImagePath(event.image_path);
  const fallback = <div className={["event-placeholder", className].join(" ")}>
    <Icon name="leaf" size={detail ? 70 : 45} />
    <small>{tr(eventGroup(event) === "demo" ? "Practice activities" : "Community events")}</small>
  </div>;
  if (!source || eventGroup(event) === "demo") return fallback;
  return <DemoImage key={source} className={className} src={source} alt={event.title}
    announceLoading={detail} loading={detail ? "eager" : "lazy"} referrerPolicy="no-referrer" fallback={fallback} />;
}
function ReportedPlaces({event}) {
  const quota = validatedQuota(event.quota);
  if (!quota || quota.online.approved > quota.online.capacity || quota.offline.approved > quota.offline.capacity) return null;
  return <div className="small muted">
    {["online", "offline"].map(pool => {
      const {approved, capacity, allocatable} = quota[pool];
      const reliable = Number.isSafeInteger(allocatable) && allocatable >= 0 && allocatable <= capacity - approved;
      return <p key={pool}>
        {tr(pool === "online" ? "Online places" : "Offline places")} · {tr("Approved: {{approved}} of {{capacity}}", {approved,capacity})}
        {reliable && <> · {tr("Available to allocate: {{places}}", {places:allocatable})}</>}
      </p>;
    })}
  </div>;
}
export function EventCard({ event }) {
  const availability = useAvailability(event);
  const capacity = [event.online_quota, event.offline_quota].every(value => Number.isSafeInteger(value) && value >= 0)
    ? event.online_quota + event.offline_quota : null;
  return (
    <article className="event-card" data-event={event.public_id}>
      <div className="card-image-link">
        <EventImage event={event} className="card-image" />
        <Link view="event" params={{event:event.public_id}} className="card-image-target" aria-label={tr("View {{title}}", {title:event.title})}/>
        <span className="image-status"><span className="status">{tr(availability)}</span></span>
      </div>
      <div className="card-body">
        <h3 lang={event.contentLanguage}>
          <Link
            view="event"
            params={{
              event: event.public_id,
            }}
          >
            {event.title}
          </Link>
        </h3>
        <p className="event-meta">
          <Icon name="calendar" size={15} />
          <span>
            {formatEventSchedule(event)}
          </span>
        </p>
        <p className="event-meta">
          <Icon name="location" size={15} />
          <span>{event.location}</span>
        </p>
        <details className="card-registration-details"><summary>{tr("Registration details")}</summary>
          <p>{tr(Date.parse(event.end_time) <= Date.now() ? "Publication status" : "Event status")} · <Status value={eventDisplayState(event)} /></p>
          <RegistrationWindow event={event}/>
          <ReportedPlaces event={event}/>
        </details>
        {capacity !== null && <p className="card-capacity">{tr(capacity === 1 ? "{{count}} total place · Subject to approval" : "{{count}} total places · Subject to approval", { count: capacity })}</p>}
        <Link
          className="button card-button"
          view="event"
          params={{
            event: event.public_id,
          }}
        >
          {tr("View details")}
          <Icon name="arrow" size={16} />
        </Link>
      </div>
    </article>
  );
}
// Only public catalogue data is cached, scoped to its API and for a short interval.
const discoveryCache = new WeakMap();
const discoveryCacheLifetime = 30_000;
function Events({ home = false }) {
  const { runtime, route, navigate, auth } = useApp();
  const [state, setState] = useState({
    status: "loading",
    data: null,
    error: "",
  });
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const reread = () => { if (document.visibilityState === "visible") setReload(value => value + 1); };
    window.addEventListener("focus", reread);
    document.addEventListener("visibilitychange", reread);
    return () => {
      window.removeEventListener("focus", reread);
      document.removeEventListener("visibilitychange", reread);
    };
  }, []);
  const group = home || (!PRESENTER_TOOLS && route.group === "demo") ? "all" : route.group;
  const [jump, setJump] = useState(String(route.page));
  const restored = useRef(null);
  useEffect(() => {
    const location = window.history.state?.restoreCatalogue;
    if (state.status !== "ready" || !location || restored.current === location.event) return;
    const card = Array.from(document.querySelectorAll("article[data-event]")).find(el => el.dataset.event === location.event);
    if (card) {
      card.querySelector("h3 a")?.focus({preventScroll:true});
      window.scrollTo?.({top: location.y || 0, behavior:"instant"});
      restored.current = location.event;
    }
  }, [state.status, route]);
  const page = home ? 1 : route.page,
    pageSize = home ? 24 : route.pageSize,
    keyword = home ? "" : route.keyword;
  useEffect(() => {
    const cached = discoveryCache.get(runtime.api);
    if (reload === 0 && cached && Date.now() - cached.readAt.getTime() < discoveryCacheLifetime) {
      setState({status: "ready", ...cached, error: ""});
      return;
    }
    const request = new AbortController();
    setState({
      status: "loading",
      data: null,
      error: "",
    });
    readDiscovery(runtime.api, {
        page: 1,
        pageSize: 24,
        keyword: "",
        signal: request.signal,
      })
      .then((data) => {
        if (!request.signal.aborted) {
          const readAt = new Date();
          discoveryCache.set(runtime.api, {data, readAt});
          setState({
            status: "ready",
            data,
            readAt,
            error: "",
          });
        }
      })
      .catch((error) => {
        if (!request.signal.aborted && error.kind !== "aborted") {
          discoveryCache.delete(runtime.api);
          setState({
            status: "error",
            data: null,
            error: error.message,
          });
        }
      });
    return () => request.abort();
  }, [runtime, reload]);
  useEffect(() => {
    if (state.status === "ready" && Date.now() - state.readAt.getTime() >= discoveryCacheLifetime)
      setReload(value => value + 1);
  }, [page, pageSize, keyword, group]);
  useEffect(() => setJump(String(page)), [page]);
  const goPage = (next) =>
    navigate("events", {
      page: next,
      pageSize,
      keyword,
      group,
    });
  const catalogue = home || !PRESENTER_TOOLS
    ? publicDiscovery(state.data?.records || [])
    : state.data?.records || [];
  const matchingCatalogue = catalogue.filter(event => matchesDiscovery(event, keyword));
  const filteredEvents = discoveryView(matchingCatalogue, group);
  const totalPages = Math.ceil(filteredEvents.length / pageSize);
  const currentPage = Math.min(page, Math.max(1, totalPages));
  const displayedEvents = (home
    ? catalogue.filter(event =>
        ["active", "published"].includes(eventDisplayState(event).toLowerCase()) &&
        Date.parse(event.start_time) >= Date.now())
      .sort((a, b) => Date.parse(a.start_time) - Date.parse(b.start_time)).slice(0, 3)
    : filteredEvents.slice((currentPage - 1) * pageSize, currentPage * pageSize))
    .map(eventPresentation);
  return (
    <div className={`browse-page ${home ? "home-page" : ""}`}>
      {home && <section className="community-intro" aria-labelledby="intro-title">
        <div className="community-intro-copy">
          <p className="eyebrow">{tr("WOMEN’S HEALTH · ROSE PULSE")}</p>
          <h1 id="intro-title">{tr("Cervical screening, closer to home.")}</h1>
          <p>{tr("Free screening for women in B40 communities. Apply online or get help from a community leader.")}</p>
        </div>
        <div className="home-actions">
          <form role="search" onSubmit={event => {
            event.preventDefault();
            navigate("events", {keyword: event.currentTarget.elements.term.value.trim(), group:"all", page:1, pageSize:6});
          }}>
            <label htmlFor="home-search">{tr("Search events")}</label>
            <div className="home-search-row">
              <input id="home-search" name="term" type="search" maxLength={120}
                placeholder={tr("Topic, venue")} />
              <button type="submit" className="button">{tr("Find events")}</button>
            </div>
          </form>
          <div className="home-next">
              <Link view={auth.user ? "registrations" : "operations"} params={auth.user ? undefined : {booking:"1"}}>{tr("Check my application")}</Link>
              {auth.user?.role === "user" && <Link view="whatsapp">{tr("Booking updates")} · WhatsApp</Link>}

          </div>
        </div>
      </section>}
      {!home && (
        <Heading
          eyebrow={tr("FIND YOUR COMMUNITY")}
          title={tr("Explore events")}
        >
          {tr("Find activities, meet people and make time for your wellbeing.")}
        </Heading>
      )}
      <p className="synthetic-disclosure">{tr("Event imagery is AI-generated.")}</p>
      <section className="events-section" aria-labelledby="events-title">
        <div className="section-heading">
          <div>
            {!home && <p className="eyebrow">{tr("WHAT\u2019S ON")}</p>}
            <h2 id="events-title">
              {home
                ? tr("Upcoming community events")
                : keyword
                  ? tr("Results for {{keyword}}", {keyword})
                  : tr(group === "past" ? "Past events" : group === "community" ? "Community events" : group === "demo" ? "Practice activities" : "All events")}
            </h2>
          </div>
          {home ? (
            <Link view="events" className="text-link">
              {tr("View all events")}
              <Icon name="arrow" size={17} />
            </Link>
          ) : (
            <button
              className="button button-quiet button-small"
              onClick={() => setReload(reload + 1)}
            >
              <Icon name="calendar" size={16} />
              {tr("Refresh")}
            </button>
          )}
        </div>
        {!home && <nav className="discovery-tabs" aria-label={tr("Event collections")}>
          {[["all", "All events"], ["community", "Community events"], ["past", "Past events"], ...(PRESENTER_TOOLS ? [["demo", "Practice activities"]] : [])].map(([value, label]) => <Link key={value} view="events" params={{group: value, keyword, page: 1, pageSize}} aria-current={group === value ? "page" : undefined}>{tr(label)}{state.data && <span>{discoveryView(matchingCatalogue, value).length}</span>}</Link>)}
        </nav>}
        {!home && (
          <div className="browse-controls">
            <p className="muted">
              <span role="status" aria-live="polite">{state.data
                ? tr(filteredEvents.length === 1 ? "{{count}} event" : "{{count}} events", { count: filteredEvents.length })
                : tr("Events from the community")}</span>
              {state.readAt && <> · {tr("Last read")} <time dateTime={state.readAt.toISOString()}>{state.readAt.toLocaleTimeString(locale())}</time></>}
              {keyword && (
                <>
                  {" "}
                  · <Link view="events" params={{group, page: 1, pageSize}}>{tr("Clear search")}</Link>
                </>
              )}
            </p>
            <label>
              {tr("Events per page")}{" "}
              <select
                value={pageSize}
                onChange={(event) =>
                  navigate("events", {
                    page: 1,
                    pageSize: event.target.value,
                    keyword,
                    group,
                  })
                }
              >
                {[3, 6, 12, 24].map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {state.status === "loading" && (
          <div className="loading-state" role="status">
            <span className="spinner" />
            {tr("Finding community events\u2026")}
          </div>
        )}
        {state.status === "error" && (
          <Notice error>
            {state.error}
            <button
              className="text-button"
              onClick={() => setReload(reload + 1)}
            >
              {tr("Try reading again")}
            </button>
          </Notice>
        )}
        {state.status === "ready" &&
          (displayedEvents.length ? (
            <div className="event-grid">
              {displayedEvents.map((event) => (
                <EventCard event={event} key={event.public_id} />
              ))}
            </div>
          ) : (
            <div className="empty-state">
              <Icon name="calendar" size={38} />
              <h3>
                {keyword
                  ? tr("No events found")
                  : tr("More moments are on their way")}
              </h3>
              <p>
                {keyword
                  ? tr("Try another word in the event title, overview or location.")
                  : tr("There are no events on this page. Check back soon.")}
              </p>
              {keyword && <Link className="button button-quiet" view="events" params={{group, page: 1, pageSize}}>{tr("Clear search")}</Link>}
              {group !== "all" && <Link className="text-link" view="events" params={{page: 1, pageSize}}>{tr("View all events")}</Link>}
              {page > 1 && (
                <button className="button" onClick={() => goPage(1)}>
                  {tr("Back to first page")}
                </button>
              )}
            </div>
          ))}
        {!home && state.data && totalPages > 0 && (
          <div className="pagination" aria-label={tr("Event pages")}>
            <span>
              {tr("Page")}{" "}
              {currentPage} {tr("of")} {totalPages}
            </span>
            <div>
              <button
                className="icon-button"
                aria-label={tr("First page")}
                disabled={currentPage === 1}
                onClick={() => goPage(1)}
              >
                «
              </button>
              <button
                className="icon-button"
                aria-label={tr("Previous page")}
                disabled={currentPage === 1}
                onClick={() => goPage(currentPage - 1)}
              >
                ‹
              </button>
              <button
                className="icon-button"
                aria-label={tr("Next page")}
                disabled={currentPage >= totalPages}
                onClick={() => goPage(currentPage + 1)}
              >
                ›
              </button>
              <button
                className="icon-button"
                aria-label={tr("Last page")}
                disabled={currentPage >= totalPages}
                onClick={() => goPage(totalPages)}
              >
                »
              </button>
            </div>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const next = Number(jump);
                if (
                  Number.isSafeInteger(next) &&
                  next > 0 &&
                  next <= totalPages
                )
                  goPage(next);
              }}
            >
              <label htmlFor="page-jump">{tr("Go to page")}</label>
              <input
                id="page-jump"
                type="number"
                min="1"
                max={totalPages}
                required
                value={jump}
                onChange={(event) => setJump(event.target.value)}
              />
              <button className="text-button">{tr("Go")}</button>
            </form>
          </div>
        )}
        {home && <p className="application-confirmation-note">{tr("A place is confirmed once your application is approved.")}</p>}
      </section>
    </div>
  );
}
function useEvent(id) {
  const { runtime, route } = useApp();
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({
    status: "loading",
    event: null,
    error: "",
  });
  useEffect(() => {
    const request = new AbortController();
    setState(previous => previous.event?.public_id === id
      ? {...previous, error:""} : {status:"loading",event:null,error:""});
    runtime.api
      .getEvent(id, {
        signal: request.signal,
      })
      .then((event) => {
        if (!request.signal.aborted)
          setState({
            status: "ready",
            event,
            readAt: new Date(),
            error: "",
          });
      })
      .catch((error) => {
        if (!request.signal.aborted)
          setState(previous => ({...previous, status:"error", error:error.message}));
      });
    return () => request.abort();
  }, [runtime, id, reload]);
  useEffect(() => {
    if (route.view !== "event") return;
    const reread = () => { if (!document.hidden) setReload(value => value + 1); };
    window.addEventListener("focus", reread);
    document.addEventListener("visibilitychange", reread);
    return () => {
      window.removeEventListener("focus", reread);
      document.removeEventListener("visibilitychange", reread);
    };
  }, [route.view]);
  useEffect(() => {
    if (state.event) document.title = [eventPresentation(state.event).title, tr(({apply:"Join an event",operations:"Event operations",edit:"Edit event"})[route.view] || "Event details"), "ROSE · PULSE"].join(" | ");
  }, [route.view, state.event, i18n.resolvedLanguage]);
  return [state, () => setReload(value => value + 1)];
}
function Quota({ event }) {
  const quota = validatedQuota(event.quota);
  return (
    <div className="quota-summary">
      <h3>{tr("Registration availability")}</h3>
      {quota ? (
        <>
          <div>
            <span>{tr("Online places")}</span>
            <strong>
              {quota.online.approved} {tr("approved /")} {quota.online.capacity}{" "}
              {tr("capacity")}
            </strong>
          </div>
          <div>
            <span>{tr("Offline places")}</span>
            <strong>
              {quota.offline.approved} {tr("approved /")}{" "}
              {quota.offline.capacity} {tr("capacity")}
            </strong>
          </div>
          <div>
            <span>{tr("Waiting")}</span>
            <strong>{quota.waitingCount}</strong>
          </div>
        </>
      ) : (
        <p className="muted">{tr("Current availability is unavailable.")}</p>
      )}
      <small>{tr("The server decides each application\u2019s status.")}</small>
    </div>
  );
}
function EventDetail() {
  const { route, auth } = useApp();
  const [imageIndex, setImageIndex] = useState(0);
  const [state, reload] = useEvent(route.event);
  const event = state.event && eventPresentation(state.event);
  const availability = useAvailability(event);
  const organizer = auth.user?.role === "organizer", leader = auth.user?.role === "leader";
  return (
    <>
      <Back />
      {state.status === "loading" && (
        <div className="loading-state" role="status">
          <span className="spinner" />
          {tr("Loading event details\u2026")}
        </div>
      )}
      {state.error && (
        <Notice error>
          {state.error}
          <button className="text-button" onClick={reload}>
            {tr("Try reading again")}
          </button>
        </Notice>
      )}
      {event && (
        <article className="event-detail">
          <div className="detail-photo">
            <EventImage event={event} detail index={imageIndex} />
            <span className="status">{tr(availability)}</span>
          </div>
          {event.image_files?.length > 1 && (
            <div
              className="gallery-thumbnails"
              aria-label={tr("Event image gallery")}
            >
              {event.image_files.map((file, index) => (
                <button
                  key={file.id}
                  className={index === imageIndex ? "is-active" : ""}
                  aria-label={tr("Show event image {{number}}", {
                    number: index + 1,
                  })}
                  aria-pressed={index === imageIndex}
                  onClick={() => setImageIndex(index)}
                >
                  <DemoImage
                    src={file.url}
                    alt={tr("Event image {{number}}", {
                      number: index + 1,
                    })}
                  />
                </button>
              ))}
            </div>
          )}
          <div className="detail-layout">
            <div>
              <p className="eyebrow">{tr(event.workflow ? "Community events" : "Legacy event")}</p>
              <h1 lang={event.contentLanguage}>{event.title}</h1>
              {event.originalContent && <small>{tr("Original event content")}</small>}
              <p className="detail-overview" lang={event.contentLanguage}>
                {event.overview ||
                  tr("The organiser has not added an overview yet.")}
              </p>
              <dl className="event-facts">
                <div>
                  <dt>
                    <Icon name="calendar" />
                    {tr("Date & time")}
                  </dt>
                  <dd>
                    {formatEventTime(event, event.start_time, {includeZone:false})}
                    <br />
                    <span className="muted">
                      {tr("Ends")} {formatEventTime(event, event.end_time)}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>
                    <Icon name="location" />
                    {tr("Location")}
                  </dt>
                  <dd>{event.location}</dd>
                </div>
              </dl>
              <p className="timezone-note">
                {tr(Date.parse(event.end_time) <= Date.now() ? "Publication status" : "Event status")} · <Status value={eventDisplayState(event)} />
              </p>
              <RegistrationWindow event={event} />
            </div>
            <aside className="detail-action">
              {organizer || leader ? (
                organizer && event.organizer_id !== auth.user.id
                  ? <Link view="organizer-events" className="button">{tr("Your events")}</Link>
                  : (event.workflow || organizer) && <Link view={event.workflow ? "operations" : "manage"} params={{event:event.public_id}} className="button">
                  {tr(organizer ? "Review applications" : "Leader workspace")}
                </Link>
              ) : availability === "Applications open" && !state.error ? (
                <Link view="apply" params={{event:event.public_id}} className="button">{tr("Apply for this event")}<Icon name="arrow" size={17} /></Link>
              ) : <Notice>{state.error ? tr("Refresh to check registration availability.") : tr(availability)}</Notice>}
              <Quota event={event} />
              {!auth.user && !auth.hasToken && !auth.identityBlocked && availability === "Applications open" &&
                <Link view="login" params={{event:event.public_id}} className="text-link">{tr("Log in as a participant")}</Link>}
              {!organizer && !leader && <p className="muted small">{tr("An application does not confirm a place.")}</p>}
              {!event.workflow && <p className="muted small">{tr("Legacy registration. Keep the reference and contact the organizer to check an uncertain submission.")}</p>}
              {!auth.user && event.workflow && <Link view="operations" params={{booking:"1",event:event.public_id}} className="text-link">{tr("Check my application")}</Link>}
              {auth.user?.role === "organizer" &&
                auth.user.id === event.organizer_id && (
                  <Link
                    view="edit"
                    params={{
                      event: event.public_id,
                    }}
                    className="button button-quiet"
                  >
                    <Icon name="edit" size={17} />
                    {tr("Edit event")}
                  </Link>
                )}
            </aside>
          </div>
          <p className="readback-time">{tr("Last read")} <time dateTime={state.readAt.toISOString()}>{state.readAt.toLocaleTimeString(locale())}</time> · <button className="text-button" onClick={reload}>{tr("Refresh")}</button></p>
          <EventShare event={event} referralCode={route.ref} />
        </article>
      )}
    </>
  );
}
function AuthForm({ signup = false }) {
  const { runtime, route, navigate, auth, loginFeedback, loginUsername, beginLogin, isCurrentLogin, reportLoginFailure } = useApp();
  const [show, setShow] = useState(false);
  const [, setSignupGeneration] = useState(0);
  const busyRef = useRef(false);
  const [signupState, signupController] = useController(
    runtime.store("signup"),
  );
  const state = signup ? signupState : loginFeedback;
  const errorNotice = useRef(null);
  useEffect(() => {
    if (state.status === "error") errorNotice.current?.focus();
  }, [state.status]);
  const submit = async (event) => {
    event.preventDefault();
    if (busyRef.current || locked(state)) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    const submittedPassword = event.currentTarget.elements.namedItem("password");
    busyRef.current = true;
    let attempt;
    try {
      if (signup) await signupController.submit(values);
      else {
        loginUsername.current = values.username;
        attempt = beginLogin();
        const signingIn = runtime.signIn(values);
        attempt.revision = runtime.session.revision;
        const {user} = await signingIn;
        if (!isCurrentLogin(attempt)) return;
        if (route.returnView && (user.role === "user" || (user.role === "organizer" && route.returnView === "operations"))) {
          navigate(route.returnView, {event: route.event, registration: route.registration}, {signedInAs: true});
          return;
        }
        navigate(route.event ? (user.role === "user" ? "apply" : "event") : "home",
          route.event ? {event: route.event, ref: route.ref} : {}, {signedInAs: true});
      }
    } catch (error) {
      if (!signup) reportLoginFailure(attempt, error);
    } finally {
      values.password = "";
      if (submittedPassword) submittedPassword.value = "";
      setShow(false);
      busyRef.current = false;
    }
  };
  return (
    <div className="auth-layout">
      <div className="auth-story">
        <Icon name="leaf" size={46} />
        <p className="eyebrow">{tr("WELCOME TO YOUR COMMUNITY")}</p>
        <h1>
          {tr("A little connection.")}
          <br />
          {tr("A brighter day.")}
        </h1>
        <p>{tr("Come as you are. Find something that brings you together.")}</p>
        <DemoImage
          src="/images/community-lake.jpg"
          alt={tr("Peaceful lake and forest")}
        />
      </div>
      <section className="auth-panel">
        <p className="eyebrow">ROSE · PULSE</p>
        <h2>{signup ? tr("Create your account") : tr("Welcome back")}</h2>
        <p className="muted">
          {signup
            ? tr("One account for your community events.")
            : tr("Log in to see your registrations and get involved.")}
        </p>
        {route.event && (
          <Notice>{tr("Your selected event will be kept.")}</Notice>
        )}
        {auth.user && (
          <Notice>
            {tr("You are logged in as")}
            {auth.user.username}.{" "}
            <button className="text-button" onClick={() => runtime.logout()}>
              {tr("Log out locally")}
            </button>
          </Notice>
        )}
        {state.message && <div ref={errorNotice} tabIndex={-1}><Notice error={["error", "uncertain"].includes(state.status)}>
          {state.message}
          {!signup && state.status === "error" && <span> {tr("Re-enter your password to try again.")}</span>}
        </Notice></div>}
        {state.status === "success" && signup ? (
          <div className="success-panel">
            <span className="success-check">
              <Icon name="check" size={25} />
            </span>
            <h3>{tr("You\u2019re ready to connect.")}</h3>
            <p>
              {tr("Account {{username}} was created. Log in to continue.", {
                username: state.user.username,
              })}
            </p>
            <Link
              view="login"
              onClick={() => { loginUsername.current = state.user.username; }}
              params={{
                event: route.event,
              }}
              className="button"
            >
              {tr("Log in")}
              <Icon name="arrow" size={17} />
            </Link>
            <button
              className="text-button"
              onClick={() => {
                if (runtime.beginAnotherSignup())
                  setSignupGeneration((value) => value + 1);
              }}
            >
              {tr("Create another account")}
            </button>
          </div>
        ) : (
          <form method="dialog" onSubmit={submit}>
            <fieldset disabled={locked(state)}>
              <legend className="sr-only">
                {signup ? tr("Create account") : tr("Login")}
                {tr("details")}
              </legend>
              <Field
                label={tr("Username")}
                name="username"
                required
                autoComplete="username"
                defaultValue={signup ? "" : loginUsername.current}
                help={
                  signup
                    ? tr(
                        "3\u201320 characters. Keep your chosen spelling and spacing.",
                      )
                    : undefined
                }
              />
              <div className="field">
                <label htmlFor="password">{tr("Password")}</label>
                <div className="password-input">
                  <input
                    id="password"
                    name="password"
                    type={show ? "text" : "password"}
                    autoComplete={signup ? "new-password" : "current-password"}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShow(!show)}
                    aria-pressed={show}
                  >
                    {show ? tr("Hide") : tr("Show")}
                  </button>
                </div>
                {signup && (
                  <small>
                    {tr("Use 12–72 UTF-8 bytes. Some characters use more than one byte.")}
                  </small>
                )}
              </div>
              <button className="button full-width" type="submit">
                {state.status === "submitting"
                  ? tr("Please wait\u2026")
                  : signup
                    ? tr("Create account")
                    : tr("Log in")}
                <Icon name="arrow" size={17} />
              </button>
            </fieldset>
          </form>
        )}
        {!signup && <p className="auth-switch"><Link view="recovery" params={{ event: route.event }}>{tr("Recover account access")}</Link></p>}
        <p className="auth-switch">
          {signup
            ? tr("Already part of the community?")
            : tr("New to ROSE \xB7 PULSE?")}{" "}
          <Link
            view={signup ? "login" : "signup"}
            params={{
              event: route.event,
            }}
          >
            {signup ? tr("Log in") : tr("Create an account")}
          </Link>
        </p>
        <p className="small muted">
          {tr("You can also browse events and apply as a guest.")}
        </p>
        {!auth.user && !auth.hasToken && !auth.identityBlocked && <Link className="auth-guest-link text-link" view={route.event ? "apply" : "events"} params={route.event ? {event: route.event} : undefined}>
          {tr(route.event ? "Continue as guest" : "Browse events")}
        </Link>}
      </section>
    </div>
  );
}
export function Field({
  label,
  name,
  help,
  type = "text",
  children,
  wide = false,
  ...rest
}) {
  return (
    <div className={`field ${wide ? "field-wide" : ""}`}>
      <label htmlFor={name}>{label}</label>
      {children ? (
        <select id={name} name={name} {...rest}>
          {children}
        </select>
      ) : type === "textarea" ? (
        <textarea id={name} name={name} rows={3} {...rest} />
      ) : (
        <input id={name} name={name} type={type} {...rest} />
      )}{" "}
      {help && <small>{help}</small>}
    </div>
  );
}
function RoleGate({ role, children }) {
  const { auth, route } = useApp();
  if (auth.checking) return null;
  if (auth.user?.role === role) return children;
  return (
    <div className="empty-state">
      <Icon name="user" size={40} />
      <h2>
        {auth.user
          ? tr(
              role === "user" ? "Participant account required" : role === "leader" ? "Leader account required" : "Organizer account required",
            )
          : tr("Log in to continue")}
      </h2>
      <p>
        {auth.user
          ? tr("This action is unavailable for your account role.")
          : tr("Verify your account to access this page.")}
      </p>
      {!auth.user && (
        <Link view="login" params={route.registration || route.view === "whatsapp"
          ? {event: route.event, registration: route.registration, returnView: route.view}
          : route.event ? {event:route.event} : undefined} className="button">
          {tr("Log in")}
          <Icon name="arrow" size={17} />
        </Link>
      )}
    </div>
  );
}
function ImageUpload({ store, disabled, onUploaded, onSelected }) {
  const [state, controller] = useController(store);
  const [file, setFile] = useState(null);
  const input = useRef(null);
  useEffect(() => {
    if (state.status === "success") onUploaded(state.url);
  }, [state.status, state.url, onUploaded]);
  return (
    <div className="image-upload">
      <label htmlFor="event-image-file">
        {tr("Event image")}
        <span className="muted">{tr("(optional)")}</span>
      </label>
      <div className="upload-box">
        <Icon name="upload" size={25} />
        <div>
          <strong>{file?.name || "Add a little colour to your event"}</strong>
          <small>{tr("PNG, JPEG, WebP or GIF \xB7 up to 900 KiB")}</small>
        </div>
      </div>
      <input
        ref={input}
        id="event-image-file"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        disabled={disabled || locked(state)}
        onChange={(event) => {
          const selected = event.target.files?.[0] || null;
          setFile(selected);
          onSelected(Boolean(selected));
        }}
      />
      <div className="form-inline-actions">
        <button
          type="button"
          className="button button-quiet button-small"
          disabled={!file || disabled || locked(state)}
          onClick={() => controller.upload(file)}
        >
          {tr("Upload selected image")}
        </button>
        <button
          type="button"
          className="text-button"
          disabled={!file || disabled || locked(state)}
          onClick={() => {
            if (controller.clearSelection()) {
              setFile(null);
              onSelected(false);
              input.current.value = "";
            }
          }}
        >
          {tr("Clear selection")}
        </button>
      </div>
      <Notice error={["error", "uncertain"].includes(state.status)}>
        {state.message}
      </Notice>
      {state.status === "success" && (
        <DemoImage
          className="upload-preview"
          src={state.url}
          alt={tr("Uploaded event preview")}
        />
      )}
      <small className="muted">
        {tr(
          "Upload is a separate action. The uploaded image stays available if saving the event fails.",
        )}
      </small>
    </div>
  );
}
function EventEditor({ edit = false }) {
  const [generation, setGeneration] = useState(0);
  return (
    <>
      <Back />
      <Heading
        eyebrow={tr("BRING PEOPLE TOGETHER")}
        title={edit ? tr("Edit event") : tr("Create event")}
      >
        {tr("A welcoming space starts with the details.")}
      </Heading>
      <RoleGate role="organizer">
        <EventEditorForm
          key={`${edit ? "edit" : "create"}:${generation}`}
          edit={edit}
          onAnother={() => setGeneration((value) => value + 1)}
        />
      </RoleGate>
    </>
  );
}
function EventEditorForm({ edit, onAnother }) {
  const { runtime, route, auth, navigate } = useApp();
  const store = runtime.store(edit ? "edit" : "create", {
    event: {
      public_id: edit ? route.event : "",
    },
  });
  const [state, controller] = useController(store);
  const [galleryFiles, setGalleryFiles] = useState(null);
  const [mediaBlocked, setMediaBlocked] = useState(false);
  const [removeImage, setRemoveImage] = useState(false);
  const [editError, setEditError] = useState("");
  const form = useRef(null);
  useEffect(() => {
    if (
      edit &&
      ["idle", "error"].includes(controller.state.status) &&
      !controller.state.event
    )
      controller.load(route.event);
  }, [controller, edit, route.event]);
  const original = edit ? state.event : null;
  if (edit && original?.workflow) {
    return <JourneyWorkspace runtime={runtime} auth={auth} initialEvent={route.event}
      initialPublicEvent={original} initialMode="edit" openEventWorkspace navigate={navigate} />;
  }
  let values;
  try {
    values = original ? legacyEventFormValues(original) : {
      title: "", overview: "", location: "", online_quota: "0", offline_quota: "0", start_time: "", end_time: "",
    };
  } catch (error) {
    return <Notice error>{tr(error.message)}</Notice>;
  }
  const disabled =
    locked(state) || (edit && !original) || auth.user?.role !== "organizer";
  const submit = (event) => {
    event.preventDefault();
    if (disabled || mediaBlocked) return;
    const next = Object.fromEntries(new FormData(event.currentTarget));
    next.image_file_ids = (galleryFiles || original?.image_files || []).map(
      (file) => file.id,
    );
    if (edit && removeImage) next.image_path = null;
    try {
      const payload = original ? legacyEventControllerValues(next, original) : next;
      setEditError("");
      controller.submit(payload);
    } catch (error) { setEditError(error.message); }
  };
  return (
    <div className="editor-layout">
      <section className="form-surface">
        {editError && <Notice error>{tr(editError)}</Notice>}
        <Notice error={["error", "uncertain"].includes(state.status)}>
          {state.message}
        </Notice>
        {state.status === "loading" && (
          <div className="loading-state">
            <span className="spinner" />
            {tr("Loading current event\u2026")}
          </div>
        )}
        {state.status === "success" ? (
          <div className="success-panel">
            <span className="success-check">
              <Icon name="check" size={25} />
            </span>
            <h2>
              {edit
                ? tr("Your event is updated.")
                : tr("Your event is ready to bring people together.")}
            </h2>
            <p>{state.event.title}</p>
            <p className="small muted">
              {tr("Event reference:")}
              {state.event.public_id}
            </p>
            <Link
              view="event"
              params={{
                event: state.event.public_id,
              }}
              className="button"
            >
              {tr("View event")}
              <Icon name="arrow" size={17} />
            </Link>
            <button
              className="button button-quiet"
              style={{
                marginLeft: 12,
              }}
              onClick={() => {
                if (
                  edit
                    ? runtime.beginAnotherEdit(route.event)
                    : runtime.beginAnotherEvent()
                )
                  onAnother();
              }}
            >
              {edit ? tr("Make another edit") : tr("Create another event")}
            </button>
          </div>
        ) : (
          <form
            ref={form}
            method="dialog"
            onSubmit={submit}
            key={original?.public_id || "new"}
          >
            <fieldset disabled={disabled}>
              <legend className="form-section-title">
                {tr("Event details")}
              </legend>
              <div className="form-grid">
                <Field
                  name="title"
                  label={tr("Event title")}
                  required
                  maxLength={255}
                  defaultValue={values.title}
                  wide
                />
                <Field
                  name="overview"
                  label={tr("Overview (optional)")}
                  type="textarea"
                  defaultValue={values.overview}
                  wide
                />
                <Field
                  name="location"
                  label={tr("Location")}
                  required
                  maxLength={255}
                  defaultValue={values.location}
                  wide
                />
                <Field
                  name="start_time"
                  label={tr("Start date and time")}
                  type="datetime-local"
                  required
                  defaultValue={values.start_time}
                />
                <Field
                  name="end_time"
                  label={tr("End date and time")}
                  type="datetime-local"
                  required
                  defaultValue={values.end_time}
                />
                <Field
                  name="online_quota"
                  label={tr("Online quota")}
                  type="number"
                  required
                  min="0"
                  max="2147483647"
                  step="1"
                  defaultValue={values.online_quota}
                />
                <Field
                  name="offline_quota"
                  label={tr("Offline quota")}
                  type="number"
                  required
                  min="0"
                  max="2147483647"
                  step="1"
                  defaultValue={values.offline_quota}
                />
                {edit && (
                  <Field
                    name="status"
                    label={tr("Event status")}
                    defaultValue={values.status}
                    required
                  >
                    <option value="active">{tr("Active")}</option>
                    <option value="cancelled">{tr("Cancelled")}</option>
                    <option value="completed">{tr("Completed")}</option>
                  </Field>
                )}
              </div>
              <p className="timezone-note">
                <Icon name="clock" size={14} />
                {tr("Dates use")}
                {original ? eventTimeZone(original) : Intl.DateTimeFormat().resolvedOptions().timeZone}
                {tr(". Quotas are capacities, not remaining places.")}
              </p>
              <FilePicker
                runtime={runtime}
                purpose="event_image"
                operationScope={"legacy-event:" + (original?.public_id || "new")}
                initialFiles={original?.image_files || []}
                onChange={setGalleryFiles}
                onBlocked={setMediaBlocked}
                disabled={disabled}
              />
              {edit && original?.image_path && (
                <label className="checkbox-label">
                  <input
                    type="checkbox"
                    checked={removeImage}
                    onChange={(event) => setRemoveImage(event.target.checked)}
                  />
                  {tr("Remove the current event image")}
                </label>
              )}
              <div className="form-actions">
                <button
                  className="button"
                  type="submit"
                  disabled={disabled || mediaBlocked}
                >
                  {edit ? tr("Save changes") : tr("Create event")}
                  <Icon name="arrow" size={17} />
                </button>
                <Link
                  view={edit ? "event" : "events"}
                  params={
                    edit
                      ? {
                          event: route.event,
                        }
                      : {}
                  }
                  className="text-link"
                >
                  {tr("Cancel")}
                </Link>
              </div>
            </fieldset>
          </form>
        )}
      </section>
      <aside className="form-context">
        <Icon name="leaf" size={34} />
        <h3>{tr("Make everyone feel welcome.")}</h3>
        <p>
          {tr(
            "A clear title, a helpful overview and a place to meet make it easier to join.",
          )}
        </p>
        <div className="context-divider" />
        <h4>{tr("Before you save")}</h4>
        <p>
          {tr(
            "Check the dates and capacities. Registration status and available places are decided by the server.",
          )}
        </p>
        <p className="small">
          {tr(
            "If a result cannot be confirmed, the form stays locked. Check the event before trying again.",
          )}
        </p>
      </aside>
    </div>
  );
}
function OperationsEntry({children}) {
  const {route, auth} = useApp();
  const [state, reload] = useEvent(route.event);
  if (state.status === "loading") return <Notice>{tr("Loading current event…")}</Notice>;
  if (!state.event) return <Notice error>{state.error}<button className="text-button" onClick={reload}>{tr("Try reading again")}</button></Notice>;
  if (state.event.workflow) return children;
  return <section>
    <Back event={route.event}/>
    <Heading title={state.event.title}>{tr("Legacy event")}</Heading>
    {auth.user?.role === "organizer" && auth.user.id === state.event.organizer_id
      ? <Link className="button" view="manage" params={{event:route.event}}>{tr("Review applications")}</Link>
      : <Link className="button" view="event" params={{event:route.event}}>{tr("View details")}</Link>}
  </section>;
}
function Apply() {
  const { route,runtime,auth,navigate } = useApp();
  const [state, reload] = useEvent(route.event);
  if(state.event?.workflow)return <JourneyWorkspace runtime={runtime} auth={auth} initialEvent={route.event} initialRef={route.ref} initialPublicEvent={eventPresentation(state.event)} navigate={navigate}/>;
  return (
    <>
      <Back event={route.event} />
      <Notice>{tr("Independent educational project. All activities are fictional. No medical appointments are booked.")}</Notice>
      <Heading
        eyebrow={tr("MAKE TIME FOR COMMUNITY")}
        title={tr("Join this event")}
      >
        {state.event
          ? state.event.title
          : tr("Loading your selected event\u2026")}
      </Heading>
      {state.error && (
        <Notice error>
          {state.error}
          <button className="text-button" onClick={reload}>
            {tr("Try reading again")}
          </button>
        </Notice>
      )}
      {state.event && <Application event={state.event} />}
    </>
  );
}
function Application({ event }) {
  const { auth, runtime, navigate } = useApp();
  const [guest, setGuest] = useState(false);
  const [applicationModal, setApplicationModal] = useState(false);
  const submittedName = useRef("");
  const receiptHeading = useRef(null);
  const dismissApplication = () => {
    setApplicationModal(false);
    receiptHeading.current?.focus();
  };
  const draftKey = "legacy:" + event.public_id;
  const [draft] = useState(() => runtime.readFormDraft?.(draftKey));
  const [supportingFiles, setSupportingFiles] = useState(draft?.files || []);
  const applicationForm = useRef(null);
  const stagedFields = useRef(draft?.fields || {});
  const saveDraft = (form, files = supportingFiles, needsReselect = documentsBlocked) => {
    if (!form || !auth.user || guest) return;
    const fields = {...stagedFields.current, ...Object.fromEntries(new FormData(form))};
    runtime.saveFormDraft?.(draftKey, {fields, files, needsReselect}, auth.revision);
  };
  const [documentsBlocked, setDocumentsBlocked] = useState(false);
  const [preparingDocuments, setPreparingDocuments] = useState(false);
  const documentPicker = useRef(null);
  const submission = useRef(false);
  const guestStore = runtime.store("guest", {
      event,
    }),
    userStore = runtime.store("registration", {
      event,
    });
  const [guestState, guestController] = useController(guestStore);
  const [userState, userController] = useController(userStore);
  const state = guest ? guestState : userState;
  const controller = guest ? guestController : userController;
  const anonymous =
    !auth.user && !auth.hasToken && !auth.checking && !auth.identityBlocked;
  const allowed = (guest && anonymous) || auth.user?.role === "user";
  const active = useAvailability(event) === "Applications open";
  useEffect(() => {
    const form = applicationForm.current;
    if (!form || !draft || !allowed || guest) return;
    const pending = {...draft.fields};
    const restoreFields = () => {
      for (const [name, value] of Object.entries(pending)) {
        const control = form.elements.namedItem(name);
        if (!control || (control.options && !Array.from(control.options).some(option => option.value === value))) continue;
        control.value = value;
        delete pending[name];
      }
    };
    restoreFields();
    const observer = new MutationObserver(restoreFields);
    // Registration groups can arrive after the form has mounted.
    if (Object.keys(pending).length) observer.observe(form,{childList:true,subtree:true});
    const edited = e => { delete pending[e.target.name]; };
    form.addEventListener("input", edited);
    return () => { observer.disconnect(); form.removeEventListener("input",edited); };
  }, [draft, allowed, guest]);
  useEffect(() => {
    if (applicationForm.current && (supportingFiles.length || draft || documentsBlocked))
      saveDraft(applicationForm.current, supportingFiles, documentsBlocked);
  }, [supportingFiles, documentsBlocked]);
  const submit = async (submitEvent) => {
    submitEvent.preventDefault();
    if (!allowed || applicationAvailability(event, Date.now()) !== "Applications open" || locked(state) || documentsBlocked || submission.current) return;
    const form = submitEvent.currentTarget;
    const picker = documentPicker.current;
    if (picker?.hasDemoUpload && !form.reportValidity()) return;
    const values = Object.fromEntries(new FormData(form));
    values.income_band_code ||= null;
    const identity = runtime.getSnapshot();
    submission.current = true;
    try {
      if (!guest && picker) {
        if (picker.hasDemoUpload) {
          try {
            minimumRegistrationPayload(values);
          } catch {
            await controller.submit(values);
            return;
          }
          setPreparingDocuments(true);
        }
        const refs = await picker.prepareSubmission();
        const current = runtime.getSnapshot();
        if (!refs || !form.isConnected || current.revision !== identity.revision ||
            current.user?.id !== identity.user?.id) return;
        if (refs.length) values.file_ids = refs.map((file) => file.id);
      }
      await controller.submit(values);
      if (["success", "uncertain"].includes(controller.state.status))
        runtime.clearFormDraft?.(draftKey, identity.revision);
      if (controller.state.status === "success" && controller.state.receipt?.status === "pending") {
        submittedName.current = [values.first_name, values.last_name].filter(Boolean).join(" ");
        setApplicationModal(true);
      }
    } finally {
      submission.current = false;
      setPreparingDocuments(false);
    }
  };
  return (
    <div className="editor-layout">
      <section className="form-surface">
        {!active && (
          <Notice>{tr("This event is not accepting applications.")}</Notice>
        )}
        {auth.checking ? (
          <Notice>
            {tr("Verifying your login before enabling the application\u2026")}
          </Notice>
        ) : anonymous && !guest ? (
          <div className="application-choice">
            <Icon name="users" size={36} />
            <h2>{tr("How would you like to join?")}</h2>
            <p>
              {tr(
                "Continue as a guest, or use your account to keep track of your registrations.",
              )}
            </p>
            <div className="form-actions">
              <Link
                view="login"
                params={{
                  event: event.public_id,
                }}
                className="button"
              >
                {tr("Log in")}
              </Link>
              <button className="button button-quiet" onClick={() => setGuest(true)} disabled={!active}>
                {tr("Continue as guest")}
              </button>
              <Link
                view="signup"
                params={{
                  event: event.public_id,
                }}
                className="text-link"
              >
                {tr("Create account")}
              </Link>
            </div>
          </div>
        ) : auth.identityBlocked || (auth.hasToken && !auth.user) ? (
          <Notice error>
            {tr(
              "Your saved login could not be verified. Log in again or explicitly log out before choosing Guest.",
            )}
            <div className="form-actions">
              <Link
                view="login"
                params={{
                  event: event.public_id,
                }}
                className="button"
              >
                {tr("Log in again")}
              </Link>
              <button
                className="button button-quiet"
                onClick={() => runtime.logout()}
              >
                {tr("Log out before choosing Guest")}
              </button>
            </div>
          </Notice>
        ) : auth.user && auth.user.role !== "user" ? (
          <Notice>
            {tr(
              "Use a participant account to apply. An organizer or leader account is not treated as Guest.",
            )}
            <button className="text-button" onClick={() => runtime.logout()}>
              {tr("Log out before choosing Guest")}
            </button>
          </Notice>
        ) : (
          <>
            <Notice>
              {guest
                ? tr("You are applying as a guest, without an account.")
                : tr(
                    "Applying with your verified participant account: {{username}}",
                    {
                      username: auth.user?.username,
                    },
                  )}
            </Notice>
            <Notice error={["error", "uncertain"].includes(state.status)}>
              {state.message}
            </Notice>
            {state.status === "success" ? (
              <div className="success-panel">
                <span className="success-check">
                  <Icon name="check" size={25} />
                </span>
                <p className="eyebrow">{tr("APPLICATION RECEIVED")}</p>
                <h2 tabIndex={-1} ref={receiptHeading}>{tr("Your application is pending.")}</h2>
                <p>
                  {tr(
                    "A place is not confirmed. Keep this reference and contact the organiser if you need help.",
                  )}
                </p>
                {applicationModal && (
                  <ApplicationSuccess
                    eventTitle={event.title}
                    reference={state.receipt.id}
                    status={state.receipt.status}
                    participantName={[state.receipt.first_name, state.receipt.last_name].filter(Boolean).join(" ") || undefined}
                    submittedName={submittedName.current}
                    canViewDocuments={!guest && Boolean(state.receipt.supporting_documents?.length)}
                    runtime={guest ? undefined : runtime}
                    files={guest ? [] : state.receipt.supporting_documents}
                    onDismiss={dismissApplication}
                    nextLabel={guest ? "Keep my reference" : "My registrations"}
                    onView={guest ? dismissApplication : () => {
                      setApplicationModal(false);
                      navigate("registrations", {event:event.public_id, registration:state.receipt.id});
                    }}
                    onDone={() => {
                      setApplicationModal(false);
                      navigate("event", { event: event.public_id });
                    }}
                  />
                )}
                <button type="button" className="text-button" onClick={() => setApplicationModal(true)}>{tr("View receipt")}</button>
                <dl className="receipt">
                  <dt>{tr("Event")}</dt>
                  <dd>{event.title}</dd>
                  <dt>{tr("Application reference")}</dt>
                  <dd>{state.receipt.id}</dd>
                  <dt>{tr("Status")}</dt>
                  <dd>
                    <Status value={state.receipt.status} />
                  </dd>
                </dl>
                {!guest && !applicationModal && (
                  <PrivateDocuments
                    runtime={runtime}
                    recordId={state.receipt.id}
                    contextLabel={event.title}
                    files={state.receipt.supporting_documents || []}
                  />
                )}
                {guest ? (
                  <Notice>
                    {tr(
                      "Guest applications cannot be retrieved here after you leave or reload. Keep your reference.",
                    )}
                  </Notice>
                ) : (
                  <Link view="registrations" params={{event:event.public_id, registration:state.receipt.id}} className="button">
                    {tr("My registrations")}
                    <Icon name="arrow" size={17} />
                  </Link>
                )}
              </div>
            ) : (
              <form method="dialog" autoComplete="off" ref={applicationForm} onSubmit={submit}
                onInput={e => saveDraft(e.currentTarget)} onChange={e => saveDraft(e.currentTarget)}>
                {draft && <Notice>{tr("Your unsent application was restored for this account. Check the details and reselect any files that were not uploaded.")}</Notice>}
                <fieldset disabled={!allowed || !active || locked(state) || preparingDocuments}>
                  <legend className="form-section-title">
                    {tr("Participant information")}
                  </legend>
                  <ParticipantFields preserveNationalId={!guest} account={auth.user} />
                  {!guest && (
                    <FilePicker
                      runtime={runtime}
                      purpose="supporting_document"
                      operationScope={draftKey}
                      initialFiles={draft?.files || []}
                      ref={documentPicker}
                      allowDemoSample
                      onChange={setSupportingFiles}
                      onBlocked={setDocumentsBlocked}
                      disabled={!allowed || !active || locked(state)}
                    />
                  )}
                  {guest && (
                    <p className="small muted">
                      {tr(
                        "Sign in before applying to attach optional documents, or continue as a guest without files.",
                      )}
                    </p>
                  )}
                  <ApplicationSummary runtime={guest ? undefined : runtime} files={supportingFiles} defaultOpen />
                  <p className="form-disclaimer">
                    {tr(
                      "Submitting sends an application. A place is not confirmed.",
                    )}
                  </p>
                  <button
                    className="button"
                    type="submit"
                    disabled={documentsBlocked}
                  >
                    {tr("Submit application")}
                    <Icon name="arrow" size={17} />
                  </button>
                </fieldset>
              </form>
            )}
          </>
        )}
      </section>
      <aside className="application-context">
        <EventImage event={event} />
        <div>
          <Status value={eventDisplayState(event)} />
          <h3>{event.title}</h3>
          <p className="event-meta">
            <Icon name="calendar" size={16} />
            {formatEventTime(event)}
          </p>
          <p className="event-meta">
            <Icon name="location" size={16} />
            {event.location}
          </p>
          <Quota event={event} />
          <p className="small muted">{tr("Legacy registration. Keep the reference and contact the organizer to check an uncertain submission.")}</p>
        </div>
      </aside>
    </div>
  );
}
function Registrations({ organizer = false }) {
  const { runtime, auth, route, navigate } = useApp();
  return (
    <>
      {(!route.registration) && <Heading
        eyebrow={
          organizer ? tr("ORGANIZER WORKSPACE") : tr("YOUR COMMUNITY CALENDAR")
        }
        title={organizer ? tr("Manage registrations") : tr("My registrations")}
      >
        {organizer
          ? tr(
              "Review applications for your events. The server decides approval or waiting status.",
            )
          : tr(
              "Your applications and their current status, read from the server.",
            )}
      </Heading>}
      <RoleGate role={organizer ? "organizer" : "user"}>
        <ShellRegistrationList {...{runtime, auth, route, navigate, useController, Notice, Status, Link, Icon, titleCase}} organizer={organizer} key={`${organizer}:${auth.user?.id}:${auth.revision}`} />
      </RoleGate>
    </>
  );
}
function Profile() {
  const { auth, runtime, navigate, route } = useApp();
  return (
    <>
      <Heading eyebrow={tr("YOUR ACCOUNT")} title={tr("Profile")}>
        {auth.user && tr("Your identity is verified with the server.")}
      </Heading>
      {auth.user ? (
        <section className="profile-panel">
          <span className="avatar avatar-large">
            {auth.user.username.slice(0, 1).toUpperCase()}
          </span>
          <h2>{auth.profile?.display_name || auth.user.username}</h2>
          {auth.profile?.display_name && <p>{auth.user.username}</p>}
          <p>
            {auth.user.role === "user"
              ? tr("Participant")
              : titleCase(auth.user.role)}
          </p>
          <p className="muted">
            {auth.persistent
              ? tr(
                  "Your login is kept in this browser tab\u2019s session storage.",
                )
              : tr("Your login is kept only in memory for this page.")}
          </p>
          <button
            className="button button-quiet"
            onClick={() => {
              runtime.logout();
              navigate("login", /^[A-Za-z0-9_-]{21}$/.test(route.event) ? {event:route.event} : {});
            }}
          >
            <Icon name="logout" size={18} />
            {tr("Log out locally")}
          </button>
          <p className="small muted">
            {tr(
              "Local logout removes this tab\u2019s saved token. It does not revoke issued tokens on the server.",
            )}
          </p>
        </section>
      ) : (
        <div className="empty-state">
          <Icon name="user" size={38} />
          <h2>{tr("Your community starts here")}</h2>
          <p>{tr("Log in to see your account and registrations.")}</p>
          <div className="form-actions">
            <Link view="login" className="button">
              {tr("Log in")}
            </Link>
            <Link view="signup" className="button button-quiet">
              {tr("Create account")}
            </Link>
          </div>
        </div>
      )}
      <AccountProfile runtime={runtime} auth={auth} />
    </>
  );
}
function Help({ leader = false }) {
  return (
    <>
      <Heading
        eyebrow="ROSE · PULSE"
        title={leader ? tr("Leader workspace") : tr("Help & information")}
      >
        {leader
          ? tr("Your account is recognised as a community leader.")
          : tr("A little help for your next community moment.")}
      </Heading>
      <div className="help-content">
        {leader ? (
          <>
            <h2>{tr("Leader tools are not available yet.")}</h2>
            <p>
              {tr(
                "Offline registration, referral links, messages and analytics are not connected in this version. Browse public events, or use a participant account to apply.",
              )}
            </p>
            <Link view="events" className="button">
              {tr("Browse events")}
              <Icon name="arrow" size={17} />
            </Link>
          </>
        ) : (
          <>
            <h2>{tr("Joining an event")}</h2>
            <p>
              {tr(
                "Find an event and choose Apply. You can log in with a participant account or explicitly continue as a guest. A pending application does not confirm a place.",
              )}
            </p>
            <h2>{tr("Checking an application")}</h2>
            <p>
              {tr(
                "Signed-in participants can read and cancel eligible applications in My registrations. For managed events, use Check my application with the reference and phone number you used. For older events, keep the reference and contact the organiser.",
              )}
            </p>
            <Link view="operations" params={{booking: "1"}} className="text-link">{tr("Check my application")}</Link>
            <h2>{tr("If a result is unknown")}</h2>
            <p>
              {tr(
                "Do not submit the same action again. Read the event or registration records and ask the organiser to reconcile the result.",
              )}
            </p>
            <h2>{tr("Available in this version")}</h2>
            <p>
              {tr(
                "Public browsing, account access and online writes require a connection. Synthetic local capture is available only in Offline drafts. WhatsApp shows saved notifications in preview. No messages are sent.",
              )}
            </p>
          </>
        )}
      </div>
    </>
  );
}
export default function App({ runtime }) {
  useTranslation(undefined, {
    i18n,
  });
  const [route, setRoute] = useState(readLocation);
  const loginUsername = useRef("");
  const [signedInAs, setSignedInAs] = useState("");
  const draftAuth = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  // Only the local drafts component may use an explicitly unlocked cached actor.
  const auth = draftAuth.checking ? {...draftAuth, user:null, profile:null, offlineActor:null} : !draftAuth.user && draftAuth.offlineActor ? { ...draftAuth, offlineActor: null } : draftAuth;
  useEffect(() => {
    const candidate = draftAuth.localDraftRecovery;
    if (!candidate) return;
    const recheck = () => runtime.recheckLocalRecovery();
    const expiry = window.setTimeout(recheck, Math.max(0, candidate.expires_at - Date.now()));
    window.addEventListener("storage", recheck);
    window.addEventListener("online", recheck);
    return () => {
      window.clearTimeout(expiry);
      window.removeEventListener("storage", recheck);
      window.removeEventListener("online", recheck);
    };
  }, [runtime, draftAuth.localDraftRecovery]);
  // Feedback survives the security-keyed form remount; credentials remain in the form.
  const [loginFeedback, setLoginFeedback] = useState({ status: "idle", message: "" });
  const loginAttempt = useRef(null);
  const currentRuntime = useRef(runtime);
  currentRuntime.current = runtime;
  const loginScope = () => {
    const location = readLocation();
    return JSON.stringify([location.view, location.event, location.ref]);
  };
  const clearLoginFeedback = () => {
    loginAttempt.current = null;
    setLoginFeedback({ status: "idle", message: "" });
  };
  const beginLogin = () => {
    const attempt = { runtime, scope: loginScope(), revision: null };
    loginAttempt.current = attempt;
    setLoginFeedback({ status: "submitting", message: "Verifying your account…" });
    return attempt;
  };
  const isCurrentLogin = attempt => Boolean(attempt && loginAttempt.current === attempt &&
    attempt.runtime === currentRuntime.current && attempt.scope === loginScope() && attempt.revision === runtime.session.revision);
  const reportLoginFailure = (attempt, error) => {
    if (isCurrentLogin(attempt) && !runtime.getSnapshot().user)
      setLoginFeedback({ status: "error", message: error.message });
  };
  const visibleLoginFeedback = isCurrentLogin(loginAttempt.current) ? loginFeedback : { status: "idle", message: "" };
  const navigate = (view, params = {}, historyState = {}) => {
    clearLoginFeedback();
    setSignedInAs(historyState.signedInAs || "");
    // Only public list coordinates go into navigation history.
    if (route.view === "events" && view === "event") {
      const {keyword, group, page, pageSize} = route;
      const catalogue = {params: {keyword, group, page, pageSize}, event: params.event, y: window.scrollY};
      window.history.replaceState({...window.history.state, restoreCatalogue: catalogue}, "");
      historyState = {...historyState, catalogue};
    }
    if (route.view === "event" && ["apply", "edit"].includes(view) && window.history.state?.catalogue)
      historyState = {...historyState, catalogue: window.history.state.catalogue};
    if (route.view === "apply" && view === "event" && window.history.state?.catalogue)
      historyState = {...historyState, catalogue: window.history.state.catalogue};
    if (view !== "login") loginUsername.current = "";
    const entryState = {...historyState};
    delete entryState.signedInAs;
    if(view !== "login" && route.ref&&params.event===route.event&&!params.ref)params={...params,ref:route.ref};
    window.history.pushState(entryState, "", hrefFor(view, params));
    setRoute(readLocation());
    if (!historyState.restoreCatalogue && !historyState.returnRegistration) window.scrollTo?.({
      top: 0,
      behavior: "instant",
    });
  };
  useEffect(() => {
    const changed = () => { clearLoginFeedback(); setSignedInAs(""); loginUsername.current = ""; setRoute(readLocation()); };
    const restored = (event) => {
      if (event.persisted) runtime.restore({force: true});
    };
    const online = () => {
      const {retryRestore, offlineActor, user} = runtime.getSnapshot();
      // Local-only consent stays in effect until the operator explicitly verifies online.
      if (retryRestore && !(offlineActor && !user)) runtime.restore();
    };
    window.addEventListener("online", online);
    window.addEventListener("popstate", changed);
    window.addEventListener("pageshow", restored);
    runtime.restore();
    return () => {
      window.removeEventListener("online", online);
      window.removeEventListener("popstate", changed);
      window.removeEventListener("pageshow", restored);
    };
  }, [runtime]);
  useEffect(() => {
    if (auth.user && !auth.checking) runtime.loadAccountProfile?.().catch(() => {});
  }, [runtime, auth.user?.id, auth.revision, auth.checking]);
  useLayoutEffect(() => {
    document.title = `${tr(
      {
        home: "Community events",
        events: "Explore events",
        event: "Event details",
        apply: "Join an event",
        login: "Log in",
        signup: "Create account",
        recovery: "Recover account access",
        create: "Create event",
        edit: "Edit event",
        registrations: "My registrations",
        whatsapp: "WhatsApp",
        manage: "Manage registrations",
        profile: "Profile",
        help: "Help",
        leader: "Leader workspace",
        operations: route.guestLookup ? "Check my application" : "Event operations",
        offline: "Offline drafts",
        "organizer-events": "Your events",
        analytics: "Registration overview",
      }[route.view] || "Page not found",
    )} | ROSE · PULSE`;
  }, [route.view, route.guestLookup, i18n.resolvedLanguage]);
  let content;
  switch (route.view) {
    case "whatsapp":
      if (!auth.checking && auth.user?.role === "user") {
        return <React.Suspense fallback={<p role="status">{tr("Loading current workspace…")}</p>}>
          <WhatsAppConversation key={auth.user.id + route.registration}
            runtime={runtime} auth={auth} navigate={navigate} registrationId={route.registration} />
        </React.Suspense>;
      }
      content = <RoleGate role="user" />;
      break;
    case "operations": {
      const workspace = <JourneyWorkspace runtime={runtime} auth={auth}
        initialEvent={route.event}
        initialRef={route.registration || route.guestLookup ? "" : route.ref}
        initialGuestLookup={route.guestLookup}
        openEventWorkspace
        initialRegistration={route.registration}
        navigate={navigate} />;
      content = route.registration ? <RoleGate role={auth.user?.role === "user" ? "user" : "organizer"}>{workspace}</RoleGate>
        : route.event && !route.guestLookup ? <OperationsEntry>{workspace}</OperationsEntry> : workspace;
      break;
    }
    case "home":
      content = auth.user?.role === "organizer" ? <OrganizerEvents home selectedEvent={route.event} runtime={runtime} auth={auth} navigate={navigate}/> : auth.user?.role === "leader" ? <JourneyWorkspace runtime={runtime} auth={auth} initialEvent={route.event} navigate={navigate} openEventWorkspace/> : <Events home />;
      break;
    case "events":
      content = <Events />;
      break;
    case "event":
      content = <EventDetail />;
      break;
    case "login":
      content = <AuthForm />;
      break;
    case "signup":
      content = <AuthForm signup />;
      break;
    case "recovery":
      content = <RecoveryWorkspace runtime={runtime} auth={auth} navigate={view => navigate(view, { event: route.event })} />;
      break;
    case "create":
      content = <RoleGate role="organizer"><JourneyWorkspace runtime={runtime} auth={auth} navigate={navigate} createOnly openEventWorkspace /></RoleGate>;
      break;
    case "edit":
      content = <EventEditor edit />;
      break;
    case "apply":
      content = <Apply />;
      break;
    case "registrations":
      content = <Registrations />;
      break;
    case "manage":
      content = <Registrations organizer />;
      break;
    case "organizer-events":
      content = (
        <OrganizerEvents runtime={runtime} auth={auth} navigate={navigate} />
      );
      break;
    case "analytics":
      content = (
        <OrganizerAnalytics runtime={runtime} auth={auth} navigate={navigate} />
      );
      break;
    case "profile":
      content = <Profile />;
      break;
    case "help":
      content = <Help />;
      break;
    case "leader":
      content = <RoleGate role="leader">
        <JourneyWorkspace runtime={runtime} auth={auth} initialEvent={route.event} initialRegistration={route.registration} navigate={navigate} openEventWorkspace />
      </RoleGate>;
      break;
    case "offline":
      content = canOpenDrafts(auth) ? (
        <OfflineWorkspace
          runtime={runtime}
          auth={draftAuth}
          initialEvent={route.event}
          navigate={navigate}
        />
      ) : <Notice>{tr("Staff access required for this workspace.")}</Notice>;
      break;
    default:
      content = (
        <div className="empty-state">
          <h1>{tr("Page not found")}</h1>
          <Link view="home" className="button">
            {tr("Back to home")}
          </Link>
        </div>
      );
  }
  return (
    <Context.Provider
      value={{
        runtime,
        auth,
        route,
        navigate,
        loginFeedback: visibleLoginFeedback,
        beginLogin,
        loginUsername,
        isCurrentLogin,
        reportLoginFailure,
      }}
    >
      <DemoToolsProvider>
      <Shell>
        <DemoControls onOpenDrafts={canOpenDrafts(auth) ? () => navigate("offline") : undefined}/>
        <div
          className="view-transition"
          key={`${route.view}:${route.event}:${auth.revision}`}
        >
          <React.Suspense
            fallback={
              <div className="loading-state" role="status">
                {tr("Loading current workspace…")}
              </div>
            }
          >
            {signedInAs && auth.user && <Notice>{tr("Signed in as {{name}} · {{role}}", {name: auth.user.username, role: titleCase(auth.user.role === "user" ? "participant" : auth.user.role)})}</Notice>}
            {content}
          </React.Suspense>
        </div>
      </Shell>
      </DemoToolsProvider>
    </Context.Provider>
  );
}
