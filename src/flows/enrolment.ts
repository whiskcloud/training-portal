import { certificateEmail, enrolledEmail, inviteEmail, markedEmail, submittedEmail } from "../emails.js";
import { inTurn } from "../in-turn.js";
import type { Mail } from "../mail.js";
import { courseProgress, mailOn, type Course, type InviteRow, type Lesson, type ModuleOutline, type WebhookEvent } from "../model.js";
import { accessChange, coursesStillToDo, invitedLink, inviteLink, isPass, isRemoval, markingNote, shouldTell, stillHere } from "../people-rules.js";
import { courseRefAt, learnerRef, lessonRef, type Ref } from "../refs.js";
import type * as store from "../store.js";

export type InviteResult = {
  email: string;
  name: string;
  outcome: "added" | "again" | "failed";
  user_id?: string;
  link?: string;
  emailed: boolean;
  error?: string;
};

export type InviteOptions = { courses: Course[]; due: string | null; groupId: number | null; sendEmail: boolean; actor: string };

type Customer = { id: string; email: string; invite_url?: string };

type Stored =
  | "addLearner"
  | "audit"
  | "complete"
  | "courseById"
  | "enrol"
  | "enrolGroup"
  | "groupById"
  | "groupByName"
  | "groupMembers"
  | "issueCertificate"
  | "learner"
  | "learnerByEmail"
  | "learnerCourses"
  | "lessonById"
  | "mark"
  | "setLearnerStatus"
  | "settings"
  | "submissionById"
  | "submit"
  | "unenrol";

export type EnrolmentIo = Pick<typeof store, Stored> & {
  courseState: (courseId: number, userId: string) => Promise<[ModuleOutline[], Set<number>]>;
  whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  email: (kind: string, message: Promise<Mail>) => Promise<void>;
  emit: (event: WebhookEvent, data: Ref) => Promise<void>;
  baseUrl: () => string;
  warn: (detail: object, message: string) => void;
};

const nothing = () => Promise.resolve();

const enrolledRef = (io: EnrolmentIo, l: Parameters<typeof learnerRef>[0], course: Course, due: string | null) => ({
  learner: learnerRef(l),
  course: courseRefAt(io.baseUrl(), course),
  due_on: due,
});

const existing = (io: EnrolmentIo, userId: string) => io.learner(userId).then((l) => l ?? Promise.reject(new Error("No such learner.")));

const inviteOne = (io: EnrolmentIo, s: store.Settings, r: InviteRow, opts: InviteOptions, emailing: boolean): Promise<InviteResult> =>
  io.learnerByEmail(r.email).then((before) =>
    (r.group ? io.groupByName(r.group) : Promise.resolve(opts.groupId)).then((groupId) =>
      io.whiskApi<Customer>("/customers", { email: r.email, name: r.name }).then((cust) =>
        io
          .addLearner({ user_id: cust.id, email: r.email, name: r.name, group_id: groupId, invite_url: cust.invite_url ?? "" })
          .then(() => inTurn(opts.courses, (c) => io.enrol(cust.id, c.id, opts.due, opts.actor)))
          .then(() => io.audit(opts.actor, before ? "Invited again" : "Invited", cust.id, { email: r.email, courses: opts.courses.map((c) => c.title).join(", ") }))
          .then(() => io.learner(cust.id))
          .then((added) => {
            const l = added!;
            return io
              .emit("learner.invited", { learner: learnerRef(l) })
              .then(() => inTurn(opts.courses, (c) => io.emit("learner.enrolled", enrolledRef(io, l, c, opts.due))))
              .then(() => {
                const link = inviteLink(l.status, io.baseUrl(), cust.invite_url);
                const courses = opts.courses.map((c) => ({ title: c.title, due_on: opts.due }));
                const sent = emailing ? io.email("invite", inviteEmail(s, { to: r.email, name: l.name, link, courses })) : nothing();
                return sent.then(() => ({ email: r.email, name: l.name, outcome: before ? ("again" as const) : ("added" as const), user_id: cust.id, link, emailed: emailing }));
              });
          }),
      ),
    ),
  );

export const invitePeople = (io: EnrolmentIo, rows: InviteRow[], opts: InviteOptions): Promise<InviteResult[]> =>
  io.settings().then((s) => {
    const emailing = opts.sendEmail && mailOn(s);
    return inTurn(rows, (r) =>
      inviteOne(io, s, r, opts, emailing).catch((err: unknown): InviteResult => {
        const api = (err as { api?: { message?: string } }).api;
        io.warn({ err: String(err), email: r.email }, "invite failed");
        return { email: r.email, name: r.name, outcome: "failed", emailed: false, error: api?.message ?? "Whisk could not add them. Try again in a minute." };
      }),
    );
  });

export const resendInvite = (io: EnrolmentIo, userId: string, actor: string): Promise<{ link: string; emailed: boolean }> =>
  existing(io, userId).then((l) =>
    io.whiskApi<Customer>("/customers", { email: l.email, name: l.name }).then((cust) =>
      io
        .addLearner({ user_id: l.user_id, email: l.email, name: l.name, group_id: l.group_id, invite_url: cust.invite_url ?? l.invite_url })
        .then(() => io.settings())
        .then((s) =>
          io.learnerCourses(userId).then((mine) => {
            const link = inviteLink(l.status, io.baseUrl(), cust.invite_url);
            const emailing = mailOn(s);
            const sent = emailing ? io.email("invite", inviteEmail(s, { to: l.email, name: l.name, link, courses: coursesStillToDo(mine) })) : nothing();
            return sent.then(() => io.audit(actor, "Sent the invite again", userId, { email: l.email })).then(() => ({ link, emailed: emailing }));
          }),
        ),
    ),
  );

const tellEnrolled = (io: EnrolmentIo, s: store.Settings, to: store.LearnerRow, course: Course, due: string | null) =>
  io.email("enrolled", enrolledEmail(s, { to: to.email, name: to.name, course: course.title, due_on: due, link: invitedLink(to, `${io.baseUrl()}/courses/${course.slug}`) }));

export const enrolPerson = (io: EnrolmentIo, userId: string, course: Course, due: string | null, actor: string, notify: boolean) =>
  existing(io, userId).then((l) =>
    io
      .enrol(userId, course.id, due, actor)
      .then(() => io.audit(actor, "Enrolled", userId, { course: course.title, due_on: due ?? "" }))
      .then(() => io.emit("learner.enrolled", enrolledRef(io, l, course, due)))
      .then(() => io.settings())
      .then((s) => (shouldTell(notify, l.status) ? tellEnrolled(io, s, l, course, due) : nothing())),
  );

export const unenrolPerson = (io: EnrolmentIo, userId: string, course: Course, actor: string) =>
  io.unenrol(userId, course.id).then(() => io.audit(actor, "Took out of a course", userId, { course: course.title }));

export const enrolGroup = (io: EnrolmentIo, groupId: number, course: Course, due: string | null, actor: string, notify: boolean) =>
  io
    .enrolGroup(groupId, course.id, due)
    .then(() => io.groupById(groupId))
    .then((g) => io.audit(actor, "Gave a group a course", `group:${groupId}`, { group: g?.name ?? "", course: course.title, due_on: due ?? "" }))
    .then(() => io.groupMembers(groupId))
    .then((members) =>
      io.settings().then((s) =>
        inTurn(stillHere(members), (m) =>
          io.emit("learner.enrolled", enrolledRef(io, m, course, due)).then(() => (notify ? tellEnrolled(io, s, m, course, due) : nothing())),
        ),
      ),
    )
    .then(nothing);

export const setStatus = (io: EnrolmentIo, userId: string, status: "active" | "removed", actor: string) =>
  existing(io, userId).then((l) =>
    io
      .setLearnerStatus(userId, status)
      .then(() => io.audit(actor, accessChange(status), userId, { email: l.email }))
      .then(() => (isRemoval(status) ? io.emit("learner.removed", { learner: learnerRef(l) }) : nothing())),
  );

const celebrate = (io: EnrolmentIo, l: store.LearnerRow, course: Course, code: string, url: string) =>
  io
    .emit("course.completed", { learner: learnerRef(l), course: courseRefAt(io.baseUrl(), course), certificate: { code, url } })
    .then(() =>
      l.email ? io.settings().then((s) => io.email("certificate", certificateEmail(s, { to: l.email, name: l.name, course: course.title, link: url }))) : nothing(),
    );

export const finished = (io: EnrolmentIo, userId: string, course: Course, fallbackName = "Learner"): Promise<boolean> =>
  io.courseState(course.id, userId).then(([o, done]) => {
    if (!courseProgress(o, done).complete) return false;
    return io.learner(userId).then((l) =>
      io.issueCertificate(userId, l?.name || l?.email || fallbackName, course).then((cert) => {
        if (!cert.fresh) return false;
        const url = `${io.baseUrl()}/verify/${cert.code}`;
        return (l ? celebrate(io, l, course, cert.code, url) : nothing()).then(() => true);
      }),
    );
  });

export const lessonDone = (io: EnrolmentIo, userId: string, course: Course, lesson: Lesson) =>
  io.learner(userId).then((l) =>
    l ? io.emit("lesson.completed", { learner: learnerRef(l), course: courseRefAt(io.baseUrl(), course), lesson: lessonRef(lesson) }) : nothing(),
  );

export const handIn = (io: EnrolmentIo, userId: string, course: Course, lesson: Lesson, note: string, files: store.FileRef[]) =>
  io.submit(userId, lesson.id, note, files).then((id) =>
    io.learner(userId).then((l) => {
      const told = l
        ? io.emit("assignment.submitted", { learner: learnerRef(l), course: courseRefAt(io.baseUrl(), course), lesson: lessonRef(lesson), submission: { id, note, files } })
        : nothing();
      return told
        .then(() => io.settings())
        .then((s) =>
          s.notify_email
            ? io.email("submitted", submittedEmail(s, { to: s.notify_email, learner: l?.name || l?.email || "A learner", lesson: lesson.title, course: course.title, link: `${io.baseUrl()}/edit/marking/${id}` }))
            : nothing(),
        )
        .then(() => id);
    }),
  );

const passWork = (io: EnrolmentIo, userId: string, course: Course, lesson: Lesson) =>
  io
    .complete(userId, lesson.id)
    .then(() => lessonDone(io, userId, course, lesson))
    .then(() => finished(io, userId, course));

export const markWork = (io: EnrolmentIo, id: number, verdict: "passed" | "redo", feedback: string, actor: string) =>
  io.submissionById(id).then((sub) => {
    if (!sub) return Promise.reject(new Error("No such submission."));
    return io
      .mark(id, verdict, feedback, actor)
      .then(() => io.lessonById(sub.lesson_id).then((lesson) => io.learner(sub.user_id).then((l) => ({ lesson, l }))))
      .then(({ lesson, l }) =>
        (lesson ? io.courseById(lesson.course_id) : Promise.resolve(undefined)).then((course) => {
          if (!lesson || !course) return undefined;
          const passed = isPass(verdict);
          return io
            .audit(actor, markingNote(verdict), sub.user_id, { lesson: lesson.title, course: course.title })
            .then(() =>
              l
                ? io.emit("assignment.marked", { learner: learnerRef(l), course: courseRefAt(io.baseUrl(), course), lesson: lessonRef(lesson), submission: { id, status: verdict, feedback } })
                : nothing(),
            )
            .then(() => (passed ? passWork(io, sub.user_id, course, lesson) : Promise.resolve(false)))
            .then(() =>
              l?.email
                ? io.settings().then((s) =>
                    io.email("marked", markedEmail(s, { to: l.email, name: l.name, lesson: lesson.title, course: course.title, passed, feedback, link: `${io.baseUrl()}/learn/${course.slug}/${lesson.slug}#coursework` })),
                  )
                : nothing(),
            );
        }),
      );
  });
