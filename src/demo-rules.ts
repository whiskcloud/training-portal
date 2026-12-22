import type { ApiError, Identity, Mode } from "./identity.js";

export const demoOn = (env: Readonly<Record<string, string | undefined>>) => env.DEMO === "1";

export const cookieName = "guest";
export const guestId = "demo-guest";

export const cookieValue = (header: string | undefined, name: string): string | undefined =>
  (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.includes("="))
    .map((part) => [part.slice(0, part.indexOf("=")).trim(), part.slice(part.indexOf("=") + 1).trim()] as const)
    .find(([key]) => key === name)?.[1];

export const asGuest = (id: Identity, cookies: string | undefined): Identity =>
  id.audience !== "anonymous" || cookieValue(cookies, cookieName) !== "1"
    ? id
    : { audience: "team", userId: guestId, email: "guest@example.com", name: "Guest", roles: ["member"], groups: ["trainers", "training-admins"], requestId: id.requestId, guest: true };

export const refusals = {
  invites: {
    code: "DEMO_INVITES_OFF",
    message: "The demo does not invite anyone, because each invite makes a real Whisk customer.",
    fix: "Deploy your own copy of the portal to invite your customers. The sample learners show what invited learners look like.",
  },
  uploads: {
    code: "DEMO_UPLOADS_OFF",
    message: "The demo does not take files.",
    fix: "Deploy your own copy of the portal to upload videos and coursework.",
  },
  email: {
    code: "DEMO_EMAIL_HELD",
    message: "The demo records emails and never sends them.",
    fix: "Deploy your own copy of the portal to send email.",
  },
  locked: {
    code: "DEMO_SETTING_LOCKED",
    message: "This setting points outside the portal, so the demo shows it read-only.",
    fix: "Deploy your own copy of the portal to set your own email and webhooks.",
  },
} as const satisfies Record<string, ApiError>;
export type Refusal = keyof typeof refusals;

export const refusal = (method: string, path: string): ApiError | undefined =>
  method !== "POST" ? undefined : path === "/customers" ? refusals.invites : path === "/uploads" ? refusals.uploads : path === "/email/send" ? refusals.email : undefined;

export const startCookie = `${cookieName}=1; HttpOnly; Secure; SameSite=Lax; Path=/`;
export const leaveCookie = `${cookieName}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`;

export const tablesToEmpty = (tables: readonly string[]) => tables.filter((t) => t !== "schema_migrations");

export const demoMode: Mode = {
  guest: asGuest,
  refuse: refusal,
  hold: true,
  locked: `${refusals.locked.message} ${refusals.locked.fix}`,
  challengeForms: true,
  keysNote: "In the demo, keys work on the sample data and are removed every night.",
};

export const refusedPosts: readonly { path: string; why: Refusal; as: "page" | "json"; back: string }[] = [
  { path: "/edit/learners/add", why: "invites", as: "page", back: "/edit/learners" },
  { path: "/edit/learners/:user/resend", why: "invites", as: "page", back: "/edit/learners" },
  { path: "/edit/lessons/:id/upload", why: "uploads", as: "json", back: "" },
  { path: "/learn/:course/:lesson/upload", why: "uploads", as: "json", back: "" },
  { path: "/edit/settings/email", why: "locked", as: "page", back: "/edit/settings" },
  { path: "/edit/settings/api/webhooks", why: "locked", as: "page", back: "/edit/settings/api" },
  { path: "/edit/settings/api/webhooks/:id", why: "locked", as: "page", back: "/edit/settings/api" },
];

export const wantsJson = (as: "page" | "json") => as === "json";

export const isVisitor = (id: Identity) => id.audience === "anonymous";
