import { isDay, isEmail, type Course, type InviteRow } from "./model.js";
import { posInt } from "./params.js";
import type { AllowedStatus, CertificateRow, Group, LearnerCourse, LearnerRow, ProgressExport } from "./store.js";

type Body = Record<string, unknown> | undefined;
export type Problem = { code: string; message: string; fix: string };
type Read<T> = { ok: true; value: T } | { ok: false; problem: Problem };

const ok = <T>(value: T): Read<T> => ({ ok: true, value });
const no = (code: string, message: string, fix: string): { ok: false; problem: Problem } => ({ ok: false, problem: { code, message, fix } });

export const isReadOnlyViolation = (method: string, scope: "read" | "write") => method !== "GET" && scope !== "write";

export const courseKey = (v: unknown): { id: number } | { slug: string } | undefined => {
  if (typeof v === "number" || (typeof v === "string" && /^\d+$/.test(v))) return { id: posInt(v) };
  return typeof v === "string" ? { slug: v } : undefined;
};

const dueOf = (b: Body) => (typeof b?.due_on === "string" && b.due_on ? b.due_on : null);

export const readDue = (b: Body): Read<string | null> => {
  const due = dueOf(b);
  return due && !isDay(due) ? no("DUE_INVALID", "due_on is not a date.", "Send due_on as YYYY-MM-DD.") : ok(due);
};

export const readNewLearner = (b: Body): Read<{ invite: InviteRow; due: string | null; wanted: unknown[] }> => {
  const email = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  if (!isEmail(email)) return no("EMAIL_INVALID", "email is missing or not an email address.", 'Send {"email": "person@example.com"}.');
  const due = readDue(b);
  if (!due.ok) return due;
  const name = typeof b?.name === "string" ? b.name.trim().slice(0, 120) : "";
  const group = typeof b?.group === "string" ? b.group.trim().slice(0, 80) : "";
  return ok({ invite: { email, name, group }, due: due.value, wanted: Array.isArray(b?.courses) ? b.courses : [] });
};

export const unmatched = (wanted: readonly unknown[], found: readonly (Course | undefined)[]) => wanted.filter((_, i) => !found[i]);

export type LearnerPatch = { status?: AllowedStatus; group?: { name: string | null; shown: string } };

export const readLearnerPatch = (b: Record<string, unknown>): Read<LearnerPatch> => {
  if (b.status !== undefined && b.status !== "active" && b.status !== "removed") return no("STATUS_INVALID", "status must be active or removed.", 'Send {"status": "removed"} to take away access.');
  if (b.group !== undefined && b.group !== null && typeof b.group !== "string") return no("GROUP_INVALID", "group must be a name or null.", 'Send {"group": "Retail"}.');
  const group =
    b.group === undefined
      ? undefined
      : typeof b.group === "string"
        ? { name: b.group.trim().slice(0, 80) || null, shown: b.group }
        : { name: null, shown: "none" };
  return ok({ status: b.status, group });
};

export const statusChange = (wanted: AllowedStatus | undefined, current: string) => (wanted && wanted !== current ? wanted : undefined);

export const readSince = (since: string | undefined): Read<Date | undefined> => {
  const d = since ? new Date(since) : undefined;
  return d && Number.isNaN(d.getTime()) ? no("SINCE_INVALID", "since is not a date.", "Send since as an ISO date, like 2026-01-31.") : ok(d);
};

export const learnerJson = (l: LearnerRow) => ({
  id: l.user_id,
  email: l.email,
  name: l.name,
  status: l.status,
  group: l.group_name,
  invited_at: l.invited_at,
  last_seen: l.status === "invited" ? null : l.last_seen,
});

export const learnerCourseJson = (x: LearnerCourse) => ({
  id: x.course_id,
  slug: x.slug,
  title: x.title,
  enrolled: x.enrolled,
  due_on: x.due_on ? new Date(x.due_on).toISOString().slice(0, 10) : null,
  lessons_done: x.done,
  lessons_required: x.required,
  completed: !!x.certificate,
  certificate: x.certificate,
});

export const groupJson = (g: Group) => ({
  id: g.id,
  name: g.name,
  members: g.members,
  courses: g.courses.map((x) => ({ id: x.course_id, title: x.title, due_on: x.due_on })),
});

export const certificateJson = (x: CertificateRow, base: string) => ({
  code: x.code,
  url: `${base}/verify/${x.code}`,
  learner: { id: x.user_id, email: x.email, name: x.learner_name },
  course: { id: x.course_id, slug: x.course_slug ?? null, title: x.course_title },
  issued_at: x.issued_at,
});

export const progressJson = (r: ProgressExport) => ({
  email: r.email,
  name: r.name,
  group: r.group_name,
  status: r.status,
  course: r.course,
  enrolled: r.enrolled,
  due_on: r.due_on,
  lessons_done: r.done,
  lessons_required: r.required,
  completed_at: r.completed_at,
  certificate: r.certificate,
  last_seen: r.last_seen,
});
