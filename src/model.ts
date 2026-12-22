import { createHmac } from "node:crypto";
import type { ProgressExport } from "./store.js";

export type Kind = "read" | "video" | "quiz" | "assignment";
export type Access = "open" | "enrolled";

export type Course = { id: number; slug: string; title: string; summary: string; published: boolean; position: number; access: Access };
export type Module = { id: number; course_id: number; position: number; title: string; summary: string };
export type Lesson = {
  id: number;
  module_id: number;
  position: number;
  slug: string;
  title: string;
  kind: Kind;
  depth: number;
  optional: boolean;
  minutes: number;
  body: string;
  video_upload_id: string | null;
  pass_mark: number;
};
export type Choice = { text: string; correct: boolean };
export type Question = { id: number; lesson_id: number; position: number; prompt: string; choices: Choice[]; explanation: string };

export type ModuleOutline = Module & { number: number; lessons: Lesson[] };

const byPosition = <T extends { position: number; id: number }>(a: T, b: T) => a.position - b.position || a.id - b.id;

export const outline = (modules: Module[], lessons: Lesson[]): ModuleOutline[] =>
  modules.toSorted(byPosition).map((m, i) => ({
    ...m,
    number: i + 1,
    lessons: lessons.filter((l) => l.module_id === m.id).toSorted(byPosition),
  }));

export const flatLessons = (o: ModuleOutline[]): Lesson[] => o.flatMap((m) => m.lessons);

export const neighbors = (o: ModuleOutline[], lessonId: number): { prev?: Lesson; next?: Lesson } => {
  const all = flatLessons(o);
  const i = all.findIndex((l) => l.id === lessonId);
  return i < 0 ? {} : { prev: all[i - 1], next: all[i + 1] };
};

export type Progress = {
  done: number;
  required: number;
  percent: number;
  complete: boolean;
  started: boolean;
  next?: Lesson;
};

export const courseProgress = (o: ModuleOutline[], completed: ReadonlySet<number>): Progress => {
  const all = flatLessons(o);
  const required = all.filter((l) => !l.optional);
  const done = required.filter((l) => completed.has(l.id)).length;
  const next = required.find((l) => !completed.has(l.id)) ?? all.find((l) => !completed.has(l.id));
  return {
    done,
    required: required.length,
    percent: required.length === 0 ? 0 : Math.round((done / required.length) * 100),
    complete: required.length > 0 && done === required.length,
    started: all.some((l) => completed.has(l.id)),
    next,
  };
};

export const courseMinutes = (o: ModuleOutline[]) => flatLessons(o).reduce((sum, l) => sum + l.minutes, 0);

export type Graded = {
  score: number;
  total: number;
  passed: boolean;
  results: { questionId: number; chosen: number | null; correct: number; right: boolean }[];
};

export const grade = (questions: Question[], answers: Record<number, number | undefined>, passMark: number): Graded => {
  const results = questions.map((q) => {
    const chosen = answers[q.id] ?? null;
    const correct = q.choices.findIndex((c) => c.correct);
    return { questionId: q.id, chosen, correct, right: chosen !== null && chosen === correct };
  });
  const score = results.filter((r) => r.right).length;
  const total = questions.length;
  return { score, total, passed: total === 0 || score * 100 >= passMark * total, results };
};

export const questionProblems = (prompt: string, choices: Choice[]): string[] => [
  ...(prompt.trim() ? [] : ["Write the question."]),
  ...(choices.length >= 2 ? [] : ["Give at least two answers."]),
  ...(choices.filter((c) => c.correct).length === 1 ? [] : ["Mark exactly one answer as correct."]),
];

export const slugify = (s: string, fallback = "item") =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "") || fallback;

export const uniqueSlug = (base: string, taken: ReadonlySet<string>): string => {
  const numbered = (n: number): string => (taken.has(`${base}-${n}`) ? numbered(n + 1) : `${base}-${n}`);
  return taken.has(base) ? numbered(2) : base;
};

export const moved = (ids: number[], id: number, dir: "up" | "down"): number[] => {
  const i = ids.indexOf(id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  return ids.map((x, k) => (k === i ? ids[j] : k === j ? ids[i] : x));
};

export const isColor = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

export const accentOr = (s: string) => (isColor(s) ? s : "#e85d2a");

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const duration = (minutes: number) =>
  minutes < 60 ? plural(minutes, "minute") : `${Math.floor(minutes / 60)} h ${minutes % 60 ? `${minutes % 60} min` : ""}`.trim();

export type Viewer = {
  editor: boolean;
  status: "invited" | "active" | "removed" | "new";
  enrolled: ReadonlyMap<number, Date | null>;
};

export const mayTake = (course: Pick<Course, "id" | "access" | "published">, v: Viewer): boolean => {
  if (v.editor) return true;
  if (v.status === "removed" || !course.published) return false;
  return course.access === "open" || v.enrolled.has(course.id);
};

export type Due = "none" | "later" | "soon" | "overdue" | "done";

export const dueState = (due: Date | null | undefined, complete: boolean, today: Date): Due => {
  if (complete) return "done";
  if (!due) return "none";
  const day = 86_400_000;
  const days = Math.floor((Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()) - Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())) / day);
  return days < 0 ? "overdue" : days <= 7 ? "soon" : "later";
};

export const earliest = (a: Date | null | undefined, b: Date | null | undefined): Date | null => (!a ? b ?? null : !b ? a : a < b ? a : b);

export type InviteRow = { email: string; name: string; group: string };
export type InviteProblem = { line: number; text: string; why: string };

const emailOk = (e: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e);

export const parseInvites = (text: string): { rows: InviteRow[]; problems: InviteProblem[] } => {
  const lines = text.split(/\r?\n/).map((t, i) => ({ line: i + 1, text: t.trim() })).filter((l) => l.text);
  const parsed = lines
    .filter((l, i) => !(i === 0 && /^e-?mail\b/i.test(l.text)))
    .map((l) => {
      const [email = "", name = "", group = ""] = l.text.split(/\t|,|;/).map((c) => c.trim().replace(/^"|"$/g, ""));
      return { ...l, email: email.toLowerCase(), name, group };
    });
  const firstLine = new Map(parsed.toReversed().map((p) => [p.email, p.line]));
  return parsed.reduce(
    (acc, p) => {
      if (!emailOk(p.email)) return { ...acc, problems: [...acc.problems, { line: p.line, text: p.text, why: "Not an email address." }] };
      if (firstLine.get(p.email) !== p.line) return { ...acc, problems: [...acc.problems, { line: p.line, text: p.text, why: "Already on an earlier line." }] };
      return { ...acc, rows: [...acc.rows, { email: p.email, name: p.name.slice(0, 120), group: p.group.slice(0, 80) }] };
    },
    { rows: [] as InviteRow[], problems: [] as InviteProblem[] },
  );
};

export const reminderDue = (lastSeen: Date | null, remindedAt: Date | null, now: Date, days = 7) => {
  const gap = days * 86_400_000;
  return (!lastSeen || now.getTime() - lastSeen.getTime() >= gap) && (!remindedAt || now.getTime() - remindedAt.getTime() >= gap);
};

export const csv = (rows: (string | number | null | undefined)[][]) =>
  rows
    .map((r) =>
      r
        .map((v) => {
          const s0 = v === null || v === undefined ? "" : String(v);
          const s = /^[=+\-@\t\r]/.test(s0) ? `'${s0}` : s0;
          return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\r\n") + "\r\n";

export const webhookEvents = [
  "learner.invited",
  "learner.enrolled",
  "learner.removed",
  "lesson.completed",
  "quiz.passed",
  "quiz.failed",
  "assignment.submitted",
  "assignment.marked",
  "course.completed",
] as const;
export type WebhookEvent = (typeof webhookEvents)[number];

export const isPublicUrl = (u: string) => {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && !/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/.test(url.hostname) && url.hostname.includes(".");
  } catch {
    return false;
  }
};

export const keyFrom = (header: (name: string) => string | undefined, token?: string): string => {
  const auth = (header("authorization") ?? "").trim();
  const bearer = /^bearer\s+(.+)$/i.exec(auth)?.[1];
  const basic = /^basic\s+(.+)$/i.exec(auth)?.[1];
  const user = basic ? Buffer.from(basic.trim(), "base64").toString("utf8").split(":")[0] : undefined;
  return (bearer ?? user ?? header("x-api-key") ?? token ?? "").trim();
};

export const webhookSignature = (secret: string, t: number, body: string) =>
  `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${body}`).digest("hex")}`;

export type MailMode = "whisk" | "off";

export const mailOn = (s: { mail_mode: MailMode }) => s.mail_mode === "whisk";

export const isEmail = emailOk;

export const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

export const maxFiles = 10;
export const maxFileBytes = 200 * 1024 ** 2;

export type SubmissionStatus = "submitted" | "passed" | "redo";

export const courseworkState = (subs: { status: SubmissionStatus }[]): { state: SubmissionStatus | "none"; canSubmit: boolean } => {
  const latest = subs.at(0);
  return { state: latest?.status ?? "none", canSubmit: !latest || latest.status === "redo" };
};

export const fileProblems = (files: { size: number }[]) => [
  ...(files.length === 0 ? ["Add at least one file."] : []),
  ...(files.length > maxFiles ? [`Hand in at most ${maxFiles} files.`] : []),
  ...(files.some((f) => !(f.size > 0) || f.size > maxFileBytes) ? ["Each file must be smaller than 200 MB."] : []),
];

export const bytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(1)} GB`;

export const dueByCourse = (rows: readonly { course_id: number; due_on: Date | null }[]) =>
  new Map(rows.map((r) => [r.course_id, rows.filter((x) => x.course_id === r.course_id).reduce((due: Date | null, x) => earliest(due, x.due_on), null)]));

export const isWaiting = (status: "submitted" | "marked") => status === "submitted";

const dayOrBlank = (d: Date | null) => (d ? new Date(d).toISOString().slice(0, 10) : "");

export const progressCsv = (rows: readonly ProgressExport[]) =>
  csv([
    ["Email", "Name", "Group", "Status", "Course", "Enrolled", "Due", "Lessons done", "Lessons needed", "Finished", "Certificate", "Last seen"],
    ...rows.map((r) => [r.email, r.name, r.group_name ?? "", r.status, r.course, r.enrolled ? "yes" : "no", r.due_on ?? "", r.done, r.required, dayOrBlank(r.completed_at), r.certificate ?? "", r.status === "invited" ? "" : dayOrBlank(r.last_seen)]),
  ]);

export const anywhere = (q: string | undefined) => `%${q ?? ""}%`;

export const byId = <T extends { id: number }>(items: readonly T[], id: number) => items.find((x) => x.id === id);
