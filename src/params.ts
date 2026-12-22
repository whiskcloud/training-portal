import type { Identity } from "./identity.js";

export const signedIn = (id: Identity) => id.audience === "team" || id.audience === "customer";
export const learnerName = (id: Identity) => id.name?.trim() || id.email || "Learner";
export const actorName = (id: Identity) => id.email || id.name || "someone";

const flashes: Record<string, string> = {
  saved: "Saved.",
  created: "Created.",
  deleted: "Deleted.",
  added: "Added.",
  enrolled: "Enrolled.",
  removed: "Access removed.",
  restored: "Access given back.",
  reset: "Progress cleared.",
  completed: "Marked as finished.",
  revoked: "Certificate withdrawn.",
  resent: "Invite sent again.",
  resent_link: "Here is their link again. Email is off, so send it yourself.",
  marked: "Marked.",
  handed: "Handed in. A trainer will mark it.",
  test_sent: "Test email sent. Check your inbox.",
  test_held: "This is a demo, so the test email was recorded below and not sent.",
  key_off: "Key turned off.",
  test_queued: "Test sent. It shows below in a moment.",
};
export const flashFor = (code: string | undefined) => flashes[code ?? ""];

export const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const intIn = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = Number(v);
  return v !== undefined && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;
};
export const posInt = (v: unknown) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};
export const safeRef = (requestId: string) => requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";
export const safeName = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, "");
export const stopWithinMs = (graceSeconds: string | undefined) => (Number(graceSeconds ?? 28) - 2) * 1000;
export const isApiPath = (path: string) => path.startsWith("/api/");
