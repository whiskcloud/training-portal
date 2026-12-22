import { mailOn, reminderDue, type MailMode } from "./model.js";
import type { InviteResult } from "./flows/enrolment.js";
import type { LearnerCourse, LearnerRow, ReminderRow } from "./store.js";

export const dayOf = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : null);

export const inviteLink = (status: LearnerRow["status"], base: string, inviteUrl: string | undefined) => (status === "active" ? `${base}/me` : inviteUrl ?? "");

export const invitedLink = (person: { status: string; invite_url: string }, otherwise: string) => (person.status === "invited" && person.invite_url ? person.invite_url : otherwise);

export const coursesStillToDo = (courses: readonly LearnerCourse[]) =>
  courses.filter((c) => c.enrolled && !c.certificate).map((c) => ({ title: c.title, due_on: dayOf(c.due_on) }));

export const shouldTell = (notify: boolean, status: LearnerRow["status"]) => notify && status !== "removed";

export const stillHere = (members: readonly LearnerRow[]) => members.filter((m) => m.status !== "removed");

export const isRemoval = (status: "active" | "removed") => status === "removed";

export const accessChange = (status: "active" | "removed") => (isRemoval(status) ? "Removed access" : "Gave access back");

export const isPass = (verdict: "passed" | "redo") => verdict === "passed";

export const markingNote = (verdict: "passed" | "redo") => (isPass(verdict) ? "Passed coursework" : "Sent coursework back");

export const inviteFailure = (r: InviteResult) => (r.outcome === "failed" ? { message: r.error ?? "Whisk could not add them." } : undefined);

export const createdStatus = (r: InviteResult) => (r.outcome === "added" ? 201 : 200);

export const dueReminders = (rows: readonly ReminderRow[], now: Date) =>
  rows
    .filter((r) => reminderDue(r.last_seen ? new Date(r.last_seen) : null, r.reminded_at ? new Date(r.reminded_at) : null, now))
    .slice(0, 500)
    .map((r) => r.user_id);

export const sendsReminders = (s: { reminders: boolean; mail_mode: MailMode }) => s.reminders && mailOn(s);
