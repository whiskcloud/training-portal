import { isColor, isDay, isEmail, isPublicUrl, maxFileBytes, webhookEvents, type Choice, type Kind, type Question } from "./model.js";
import { intIn, posInt, text } from "./params.js";

type Form = Record<string, unknown>;

export const directionOf = (v: unknown) => (v === "up" ? "up" : "down");

const kinds: Kind[] = ["read", "video", "quiz", "assignment"];
export const kindOf = (v: unknown, fallback: Kind): Kind => (kinds.includes(v as Kind) ? (v as Kind) : fallback);

export const defaultMinutes = (kind: Kind) => (kind === "video" ? 8 : kind === "assignment" ? 30 : 5);

export const readCourseForm = (f: Form, old: { title: string }) => ({
  title: text(f.title, 120) || old.title,
  summary: text(f.summary, 400),
  published: f.published === "1",
  access: f.access === "enrolled" ? "enrolled" : "open",
});

export const readLessonForm = (f: Form, old: { title: string; kind: Kind; body: string; minutes: number; pass_mark: number }) => ({
  title: text(f.title, 120) || old.title,
  kind: kindOf(f.kind, old.kind),
  body: typeof f.body === "string" ? f.body.slice(0, 100_000) : old.body,
  minutes: intIn(f.minutes, 0, 600, old.minutes),
  pass_mark: intIn(f.pass_mark, 0, 100, old.pass_mark),
  depth: f.depth === "1" ? 1 : 0,
  optional: f.optional === "1",
});

export const readQuestion = (f: Form) => {
  const boxes = Array.isArray(f.choice) ? f.choice : [f.choice];
  const correct = Number(f.correct);
  const choices: Choice[] = boxes.map((t, i) => ({ text: text(t, 300), correct: i === correct })).filter((ch) => ch.text);
  return { prompt: text(f.prompt, 1000), choices, explanation: text(f.explanation, 1500) };
};

export const readAnswers = (f: Form, questions: readonly Question[]): Record<number, number | undefined> =>
  Object.fromEntries(
    questions.map((q) => {
      const v = Number(f[`q${q.id}`]);
      return [q.id, Number.isInteger(v) && v >= 0 && v < q.choices.length ? v : undefined];
    }),
  );

export const isMediaType = (type: string) => /^(video|audio)\//.test(type);
export const isVideoSize = (size: number) => Number.isFinite(size) && size > 0 && size <= 5 * 1024 ** 3;
export const isUploadId = (id: string) => /^[A-Za-z0-9_-]{6,80}$/.test(id);

export const isCourseworkSize = (size: number) => Number.isFinite(size) && size > 0 && size <= maxFileBytes;

export const courseworkFile = (b: { filename?: string; content_type?: string }) => ({
  filename: text(b.filename, 200).replace(/[\\/\0]/g, "_") || "file",
  type: /^[\w.+-]+\/[\w.+-]+$/.test(text(b.content_type, 100)) ? text(b.content_type, 100) : "application/octet-stream",
});

export const readFileIds = (files: unknown): string[] => {
  try {
    const parsed = JSON.parse(typeof files === "string" ? files : "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.filter((x): x is string => typeof x === "string").slice(0, 20))] : [];
  } catch {
    return [];
  }
};

export const readDueDay = (v: unknown) => {
  const d = text(v, 10);
  return isDay(d) ? d : null;
};

const statuses = ["invited", "active", "removed"];

export const readLearnerFilters = (query: (name: string) => string | undefined) => ({
  q: text(query("q"), 100),
  group: posInt(query("group")) || null,
  status: statuses.includes(query("status") ?? "") ? query("status")! : "",
});

export const inviteListProblem = (rows: number, problems: number) =>
  rows === 0
    ? problems
      ? "None of those lines has an email address."
      : "Paste at least one email address."
    : rows > 500
      ? "Add at most 500 people at a time."
      : undefined;

export const pastedList = (v: unknown) => (typeof v === "string" ? v.slice(0, 200_000) : "");

export const pickedIds = (v: unknown) => (Array.isArray(v) ? v : [v]).map(posInt);

export const knownId = (items: readonly { id: number }[], id: number | null) => (items.some((x) => x.id === id) ? id : null);

export const newName = (name: string, current: string) => (name && name !== current ? name : undefined);

export const readVerdict = (v: unknown) => (v === "passed" ? "passed" : v === "redo" ? "redo" : undefined);

export const markingTab = (show: string | undefined) => (show === "marked" ? { which: "marked" as const, status: "marked" as const } : { which: "waiting" as const, status: "submitted" as const });

export const readLook = (f: Form) => {
  const accent = text(f.accent, 7);
  return isColor(accent) ? { portal_name: text(f.portal_name, 80) || "Training", tagline: text(f.tagline, 200), accent: accent.toLowerCase() } : undefined;
};

export const readMail = (f: Form) => {
  const mode: "off" | "whisk" = f.mail_mode === "off" ? "off" : "whisk";
  const from = text(f.email_from, 200).toLowerCase();
  const notify = text(f.notify_email, 200).toLowerCase();
  return {
    problem: from && !isEmail(from) ? "from" : notify && !isEmail(notify) ? "notify" : undefined,
    mail: { mail_mode: mode, email_from: from, notify_email: notify, reminders: f.reminders === "1" },
  };
};

export const testOutcome = (result: string | undefined) => (result === "demo" ? "test_held" : "test_sent");

export const keyScope = (v: unknown): "read" | "write" => (v === "write" ? "write" : "read");

export const readHook = (f: Form, allowLocal: boolean) => {
  const url = text(f.url, 500);
  const events = (Array.isArray(f.events) ? f.events : [f.events]).filter((e): e is string => typeof e === "string" && (webhookEvents as readonly string[]).includes(e));
  const reachable = isPublicUrl(url) || (allowLocal && /^http:\/\/localhost:\d+\//.test(url));
  return { url, events, active: f.active === "1", problem: !reachable ? "url" : events.length === 0 ? "events" : "" };
};
