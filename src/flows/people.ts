import { inviteListProblem, knownId, newName, pastedList, pickedIds, readDueDay, readVerdict } from "../forms.js";
import { invitedOnly, ownedBy } from "../learning.js";
import { mailOn, parseInvites, progressCsv, type Course } from "../model.js";
import { posInt, text } from "../params.js";
import type * as store from "../store.js";
import type { Nav } from "../views/nav.js";
import { addLearnersPage, groupPage, inviteResultsPage, learnerPage, submissionPage } from "../views/people.js";
import { page, to, type Answer } from "./answer.js";
import type { InviteOptions, InviteResult } from "./enrolment.js";

type Stored =
  | "audit"
  | "completeCourse"
  | "createGroup"
  | "groupById"
  | "markingQueue"
  | "renameGroup"
  | "resetProgress"
  | "revokeCertificate"
  | "certificate"
  | "setLearnerGroup"
  | "unenrolGroup";

export type PeopleIo = Pick<typeof store, Stored> & {
  invitePeople: (rows: ReturnType<typeof parseInvites>["rows"], opts: InviteOptions) => Promise<InviteResult[]>;
  resendInvite: (userId: string, actor: string) => Promise<{ emailed: boolean }>;
  enrolPerson: (userId: string, course: Course, due: string | null, actor: string, notify: boolean) => Promise<unknown>;
  unenrolPerson: (userId: string, course: Course, actor: string) => Promise<unknown>;
  enrolGroup: (groupId: number, course: Course, due: string | null, actor: string, notify: boolean) => Promise<unknown>;
  finished: (userId: string, course: Course) => Promise<boolean>;
  markWork: (id: number, verdict: "passed" | "redo", feedback: string, actor: string) => Promise<unknown>;
  warn: (detail: object, message: string) => void;
};

type Form = Record<string, unknown>;
export type Person = { r: store.LearnerRow; back: string; actor: string; f: Form };

export const backTo = (userId: string) => `/edit/learners/${encodeURIComponent(userId)}`;

export const learnerQuery = (f: { q: string; group: number | null; status: string }) => ({ q: f.q || undefined, group: f.group ?? undefined, status: f.status || undefined });

export const addLearners = (
  io: PeopleIo,
  f: Form,
  p: { actor: string; all: Course[]; groups: store.Group[]; s: store.Settings; nav: Nav; navAfter: () => Promise<Nav> },
): Promise<Answer> => {
  const pasted = pastedList(f.people);
  const { rows, problems } = parseInvites(pasted);
  const problem = inviteListProblem(rows.length, problems.length);
  if (problem) return Promise.resolve(page("Add learners", addLearnersPage(p.all, p.groups, mailOn(p.s), p.nav, problem, pasted), { nav: "edit", status: 400 }));
  const picked = pickedIds(f.course);
  return io
    .invitePeople(rows, {
      courses: p.all.filter((co) => picked.includes(co.id)),
      due: readDueDay(f.due),
      groupId: knownId(p.groups, posInt(f.group) || null),
      sendEmail: f.send_email === "1",
      actor: p.actor,
    })
    .then((results) => p.navAfter().then((nav) => page("Add learners", inviteResultsPage(results, problems, nav), { nav: "edit" })));
};

const learnerErrors: Record<string, string> = {
  course: "Pick a course.",
  invite: "Whisk could not send the invite again. Try again in a minute.",
  nogroup: "That group no longer exists.",
};

export const learnerAnswer = (p: Omit<Parameters<typeof learnerPage>[0], "error" | "link" | "mailOn"> & { s: store.Settings; err: string | undefined }) => {
  const { s, err, ...view } = p;
  return page(p.r.name || p.r.email, learnerPage({ ...view, error: learnerErrors[err ?? ""], link: invitedOnly(p.r), mailOn: mailOn(s) }), { nav: "edit" });
};

export const enrol = (io: PeopleIo, p: Person, course: Course | undefined): Promise<Answer> => {
  if (!course) return Promise.resolve(to(`${p.back}?err=course`));
  return io.enrolPerson(p.r.user_id, course, readDueDay(p.f.due), p.actor, p.f.notify === "1").then(() => to(`${p.back}?ok=enrolled`));
};

export const unenrol = (io: PeopleIo, p: Person, course: Course | undefined): Promise<Answer> =>
  (course ? io.unenrolPerson(p.r.user_id, course, p.actor) : Promise.resolve()).then(() => to(`${p.back}?ok=saved`));

export const changeGroup = (io: PeopleIo, p: Person): Promise<Answer> => {
  const groupId = posInt(p.f.group) || null;
  return (groupId ? io.groupById(groupId) : Promise.resolve(undefined)).then((g) => {
    if (groupId && !g) return to(`${p.back}?err=nogroup`);
    return io
      .setLearnerGroup(p.r.user_id, groupId)
      .then(() => io.audit(p.actor, "Changed group", p.r.user_id, { group: g?.name ?? "none" }))
      .then(() => to(`${p.back}?ok=saved`));
  });
};

export const resend = (io: PeopleIo, p: Person): Promise<Answer> =>
  io
    .resendInvite(p.r.user_id, p.actor)
    .then(({ emailed }) => to(`${p.back}?ok=${emailed ? "resent" : "resent_link"}`))
    .catch((err: unknown) => {
      io.warn({ err: String(err) }, "resend failed");
      return to(`${p.back}?err=invite`);
    });

export const resetCourse = (io: PeopleIo, p: Person, course: Course | undefined): Promise<Answer> => {
  if (!course) return Promise.resolve(to(`${p.back}?err=course`));
  return io
    .resetProgress(p.r.user_id, course.id)
    .then(() => io.audit(p.actor, "Cleared progress", p.r.user_id, { course: course.title }))
    .then(() => to(`${p.back}?ok=reset`));
};

export const completeFor = (io: PeopleIo, p: Person, course: Course | undefined): Promise<Answer> => {
  if (!course) return Promise.resolve(to(`${p.back}?err=course`));
  return io
    .completeCourse(p.r.user_id, course.id)
    .then(() => io.audit(p.actor, "Marked a course finished", p.r.user_id, { course: course.title }))
    .then(() => io.finished(p.r.user_id, course))
    .then(() => to(`${p.back}?ok=completed`));
};

export const revoke = (io: PeopleIo, p: Person): Promise<Answer> =>
  io
    .certificate(text(p.f.code, 40))
    .then((held) => {
      const cert = ownedBy(held, p.r.user_id);
      return cert ? io.revokeCertificate(cert.code).then(() => io.audit(p.actor, "Withdrew a certificate", p.r.user_id, { course: cert.course_title })) : undefined;
    })
    .then(() => to(`${p.back}?ok=revoked`));

const groupNameTaken = "A group with that name already exists.";

const groupsErrors: Record<string, string> = { name: groupNameTaken };

export const groupsError = (err: string | undefined) => groupsErrors[err ?? ""];

export const createGroup = (io: PeopleIo, f: Form, actor: string): Promise<Answer> => {
  const name = text(f.name, 80);
  if (!name) return Promise.resolve(to("/edit/groups"));
  return io.createGroup(name).then((id) => {
    if (!id) return to("/edit/groups?err=name");
    return io.audit(actor, "Made a group", `group:${id}`, { group: name }).then(() => to(`/edit/groups/${id}?ok=created`));
  });
};

const groupErrors: Record<string, string> = { name: groupNameTaken, course: "Pick a course." };

export const groupAnswer = (p: { g: store.Group; members: store.LearnerRow[]; courses: Course[]; s: store.Settings; nav: Nav; flash: string | undefined; err: string | undefined }) =>
  page(p.g.name, groupPage(p.g, p.members, p.courses, mailOn(p.s), p.nav, p.flash, groupErrors[p.err ?? ""]), { nav: "edit" });

export const renameGroup = (io: PeopleIo, g: store.Group, f: Form, actor: string): Promise<Answer> => {
  const renamed = newName(text(f.name, 80), g.name);
  const saved = to(`/edit/groups/${g.id}?ok=saved`);
  if (!renamed) return Promise.resolve(saved);
  return io.renameGroup(g.id, renamed).then((done) => {
    if (!done) return to(`/edit/groups/${g.id}?err=name`);
    return io.audit(actor, "Renamed a group", `group:${g.id}`, { from: g.name, to: renamed }).then(() => saved);
  });
};

export const giveGroupCourse = (io: PeopleIo, g: store.Group, course: Course | undefined, f: Form, actor: string): Promise<Answer> => {
  if (!course) return Promise.resolve(to(`/edit/groups/${g.id}?err=course`));
  return io.enrolGroup(g.id, course, readDueDay(f.due), actor, f.notify === "1").then(() => to(`/edit/groups/${g.id}?ok=enrolled`));
};

export const takeGroupCourse = (io: PeopleIo, g: store.Group, course: Course | undefined, actor: string): Promise<Answer> => {
  const taken = course
    ? io.unenrolGroup(g.id, course.id).then(() => io.audit(actor, "Took a group out of a course", `group:${g.id}`, { group: g.name, course: course.title }))
    : Promise.resolve();
  return taken.then(() => to(`/edit/groups/${g.id}?ok=saved`));
};

export const submissionAnswer = (p: { w: store.QueueItem; all: store.Submission[]; nav: Nav; flash: string | undefined; err: string | undefined }) => {
  const earlier = p.all.filter((s) => s.id !== p.w.id);
  const errors: Record<string, string> = { verdict: "Choose Pass or Try again." };
  return page(`Mark: ${p.w.lesson_title}`, submissionPage(p.w, earlier, p.nav, p.flash, errors[p.err ?? ""]), { nav: "edit" });
};

export const mark = (io: PeopleIo, w: store.QueueItem, f: Form, actor: string): Promise<Answer> => {
  const verdict = readVerdict(f.verdict);
  if (!verdict) return Promise.resolve(to(`/edit/marking/${w.id}?err=verdict`));
  return io
    .markWork(w.id, verdict, text(f.feedback, 5000), actor)
    .then(() => io.markingQueue("submitted"))
    .then((queue) => {
      const next = queue.at(0);
      return to(next ? `/edit/marking/${next.id}?ok=marked` : "/edit/marking?ok=marked");
    });
};

export const logBefore = (before: string | undefined) => posInt(before) || undefined;

export const progressFile = (rows: Parameters<typeof progressCsv>[0], now: Date) => ({
  body: progressCsv(rows),
  headers: {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="training-progress-${now.toISOString().slice(0, 10)}.csv"`,
  },
});
