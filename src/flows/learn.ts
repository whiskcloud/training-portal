import { courseworkFile, isCourseworkSize, readAnswers, readFileIds } from "../forms.js";
import type { Identity } from "../identity.js";
import { courseAccess, courseCard, handInRejected, isAssignment, isQuarantined, isQuiz, isShutOut, isTickable, myCourse, owedFirst, visibleCourses } from "../learning.js";
import { courseProgress, courseworkState, flatLessons, grade, mayTake, neighbors, slugify, type Course, type Lesson, type ModuleOutline, type Viewer, type WebhookEvent } from "../model.js";
import { learnerName, signedIn, text } from "../params.js";
import { courseRefAt, learnerRef, lessonRef, type Ref } from "../refs.js";
import type * as store from "../store.js";
import type { Identity as WhiskIdentity } from "../whisk.js";
import { certificatePage, completePage, coursePage, home, lessonCoursework, lessonHref, lessonPage, message, mePage, quizPanel } from "../views/pages.js";
import { json, notFound, page, removed, to, type Answer } from "./answer.js";

export type Found = { id: Identity & WhiskIdentity; course: Course; o: ModuleOutline[]; lesson: Lesson };

type Stored = "complete" | "completedIn" | "grantUpload" | "grantedFiles" | "issueCertificate" | "lastAttempt" | "learner" | "questions" | "recordAttempt" | "submissionsFor" | "uncomplete";

export type LearnIo = Pick<typeof store, Stored> & {
  finished: (userId: string, course: Course, fallbackName: string) => Promise<boolean>;
  lessonDone: (userId: string, course: Course, lesson: Lesson) => Promise<unknown>;
  handIn: (userId: string, course: Course, lesson: Lesson, note: string, files: store.FileRef[]) => Promise<unknown>;
  emit: (event: WebhookEvent, data: Ref) => Promise<void>;
  baseUrl: () => string;
  whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  warn: (detail: object, message: string) => void;
};

export const homeAnswer = (p: {
  s: store.Settings;
  courses: readonly Course[];
  outlines: ModuleOutline[][];
  done: ReadonlySet<number>;
  v: Viewer;
  userId: string | undefined;
  editor: boolean;
  today: Date;
}) => {
  const cards = p.courses.map((course, i) => courseCard(course, p.outlines[i], p.done, p.v, p.userId));
  return page(p.s.portal_name, home(p.s, owedFirst(cards), p.editor, p.today), { nav: "courses" });
};

export const shownCourses = (courses: readonly Course[], v: Viewer, id: Identity) => visibleCourses(courses, v, signedIn(id));

export const courseAnswer = (p: { course: Course; o: ModuleOutline[]; done: ReadonlySet<number>; v: Viewer; id: Identity; editor: boolean; today: Date }) => {
  const member = signedIn(p.id);
  const body = coursePage(p.course, p.o, p.done, courseProgress(p.o, p.done), member, p.editor, courseAccess(p.course, p.v, member), p.v.enrolled.get(p.course.id) ?? null, p.today);
  return page(p.course.title, body, { nav: "courses" });
};

export const noCertificate = () =>
  page("Certificate not found", message("No certificate has this code", "Check the link you were given. A withdrawn certificate no longer shows here."), { status: 404 });

export const verifiedAnswer = (s: store.Settings, cert: store.Certificate, url: string, userId: string | undefined) =>
  page(`Certificate: ${cert.course_title}`, certificatePage(s, cert, url, cert.user_id === userId));

export const pdfHeaders = (courseTitle: string, download: string | undefined) => ({
  "content-type": "application/pdf",
  "content-disposition": `${download ? "attachment" : "inline"}; filename="certificate-${slugify(courseTitle, "course")}.pdf"`,
  "cache-control": "private, max-age=300",
});

export const lessonBySlug = (o: ModuleOutline[], slug: string) => flatLessons(o).find((l) => l.slug === slug);

export const lessonRefusal = (course: Course, v: Viewer): Answer | undefined => {
  if (isShutOut(v)) return removed();
  return mayTake(course, v)
    ? undefined
    : page(course.title, message("This course is by invitation", "Ask the business that runs this portal to enroll you.", { href: "/", label: "See your courses" }), { status: 403 });
};

export const completedCourse = (io: LearnIo, p: { id: Identity; course: Course; o: ModuleOutline[]; done: ReadonlySet<number> }): Promise<Answer> => {
  if (!courseProgress(p.o, p.done).complete) return Promise.resolve(to(`/courses/${p.course.slug}`));
  const userId = p.id.userId!;
  return io
    .finished(userId, p.course, learnerName(p.id))
    .then(() => io.issueCertificate(userId, learnerName(p.id), p.course))
    .then((cert) => page(`Finished ${p.course.title}`, completePage(p.course, cert), { nav: "me" }));
};

export const lessonView = (io: LearnIo, found: Found, p: { retry: string | undefined; err: string | undefined; editor: boolean; flash: string | undefined }): Promise<Answer> => {
  const { id, course, o, lesson } = found;
  return io.completedIn(id.userId, course.id).then((done) => {
    const quiz = isQuiz(lesson)
      ? io.questions(lesson.id).then((qs) => (p.retry ? Promise.resolve(undefined) : io.lastAttempt(id.userId, lesson.id)).then((last) => quizPanel(course.slug, lesson, qs, last)))
      : Promise.resolve(undefined);
    return quiz.then((panel) =>
      (isAssignment(lesson)
        ? io.submissionsFor(id.userId!, lesson.id).then((subs) => lessonCoursework(course.slug, lesson, subs, p.editor, p.err ?? ""))
        : Promise.resolve(undefined)
      ).then((coursework) => {
        const { prev, next } = neighbors(o, lesson.id);
        const body = lessonPage({ course, outline: o, lesson, done, progress: courseProgress(o, done), prev, next, editor: p.editor, quiz: panel, coursework, flash: p.flash });
        return page(lesson.title, body, { nav: "courses" });
      }),
    );
  });
};

const afterProgress = (io: LearnIo, id: Identity, course: Course, next: string) =>
  io.finished(id.userId!, course, learnerName(id)).then((done) => to(done ? `/learn/${course.slug}/complete` : next));

const tick = (io: LearnIo, { id, course, lesson }: Found) => io.complete(id.userId!, lesson.id).then(() => io.lessonDone(id.userId!, course, lesson));

export const markComplete = (io: LearnIo, found: Found): Promise<Answer> => {
  const { id, course, o, lesson } = found;
  if (!isTickable(lesson)) return Promise.resolve(to(lessonHref(course.slug, lesson)));
  return tick(io, found).then(() => {
    const next = neighbors(o, lesson.id).next;
    return afterProgress(io, id, course, next ? lessonHref(course.slug, next) : `/courses/${course.slug}`);
  });
};

export const undoComplete = (io: LearnIo, { id, course, lesson }: Found): Promise<Answer> => {
  const undone = isAssignment(lesson) ? Promise.resolve() : io.uncomplete(id.userId!, lesson.id);
  return undone.then(() => to(lessonHref(course.slug, lesson)));
};

export const takeQuiz = (io: LearnIo, found: Found, form: () => Promise<Record<string, unknown>>): Promise<Answer> => {
  const { id, course, lesson } = found;
  if (!isQuiz(lesson)) return Promise.resolve(notFound("quiz"));
  return io.questions(lesson.id).then((qs) =>
    form().then((f) => {
      const answers = readAnswers(f, qs);
      const g = grade(qs, answers, lesson.pass_mark);
      const here = `${lessonHref(course.slug, lesson)}#quiz`;
      return io
        .recordAttempt(id.userId!, lesson.id, { ...g, answers })
        .then(() => io.learner(id.userId!))
        .then((l) =>
          l
            ? io.emit(g.passed ? "quiz.passed" : "quiz.failed", {
                learner: learnerRef(l),
                course: courseRefAt(io.baseUrl(), course),
                lesson: lessonRef(lesson),
                score: g.score,
                total: g.total,
                pass_mark: lesson.pass_mark,
              })
            : undefined,
        )
        .then(() => (g.passed ? tick(io, found).then(() => afterProgress(io, id, course, here)) : to(here)));
    }),
  );
};

type UploadAsk = { filename?: string; content_type?: string; size?: number };
type Upload = { id: string; url: string; fields: Record<string, string> };

const grantUpload = (io: LearnIo, id: Found["id"], ask: UploadAsk): Promise<Answer> => {
  const size = Number(ask.size);
  if (!isCourseworkSize(size)) return Promise.resolve(json({ error: "Each file must be smaller than 200 MB." }, 400));
  const { filename, type } = courseworkFile(ask);
  return io
    .whiskApi<Upload>("/uploads", { filename, content_type: type, max_bytes: Math.ceil(size), visibility: "private" })
    .then((up) =>
      io
        .grantUpload({ upload_id: up.id, user_id: id.userId!, filename, content_type: type, bytes: Math.ceil(size) })
        .then(() => json({ id: up.id, url: up.url, fields: up.fields })),
    )
    .catch((err: unknown) => {
      io.warn({ request_id: id.requestId, err: String(err) }, "coursework upload not authorized");
      return json({ error: "The upload could not start. Try again in a minute." }, 502);
    });
};

export const startUpload = (io: LearnIo, { id, lesson }: Found, body: () => Promise<unknown>): Promise<Answer> => {
  if (!isAssignment(lesson)) return Promise.resolve(json({ error: "This lesson takes no files." }, 400));
  return io.submissionsFor(id.userId!, lesson.id).then((subs) => {
    if (!courseworkState(subs).canSubmit) return json({ error: "Your last work is still waiting to be marked." }, 409);
    return body().then((b) => grantUpload(io, id, b as UploadAsk));
  });
};

export const submitWork = (io: LearnIo, { id, course, lesson }: Found, form: () => Promise<Record<string, unknown>>): Promise<Answer> => {
  const here = lessonHref(course.slug, lesson);
  if (!isAssignment(lesson)) return Promise.resolve(to(here));
  return io.submissionsFor(id.userId!, lesson.id).then((subs) => {
    if (!courseworkState(subs).canSubmit) return to(`${here}?err=wait#coursework`);
    return form().then((f) => {
      const ids = readFileIds(f.files);
      return io.grantedFiles(id.userId!, ids).then((files) => {
        if (handInRejected(files, ids)) return to(`${here}?err=files#coursework`);
        return io.handIn(id.userId!, course, lesson, text(f.note, 5000), files).then(() => to(`${here}?ok=handed#coursework`));
      });
    });
  });
};

export const openFile = (io: LearnIo, fileId: string, requestId: string): Promise<Answer> =>
  io
    .whiskApi<{ url?: string; status?: string }>(`/uploads/${encodeURIComponent(fileId)}`)
    .then((up) => (up.url ? to(up.url) : Promise.reject(new Error("no link"))))
    .catch((err: unknown) => {
      if (isQuarantined(err))
        return page("File blocked", message("This file was blocked", "The virus check flagged it, so it cannot be opened. Ask for it to be handed in again."), { status: 403 });
      io.warn({ request_id: requestId, err: String(err) }, "file link failed");
      return page("File not ready", message("This file is not ready yet", "It may still be uploading or being checked. Try again in a minute."), { status: 502 });
    });

export const coursesShownOnMine = (rows: readonly store.LearnerCourse[], v: Viewer) => rows.filter((r) => r.published || v.editor);

export const mineAnswer = (p: { id: Identity; rows: readonly store.LearnerCourse[]; outlines: ModuleOutline[][]; done: ReadonlySet<number>; certs: store.Certificate[]; today: Date }) => {
  const mine = p.rows.map((r, i) => myCourse(r, p.outlines[i], p.done));
  return page("My learning", mePage(learnerName(p.id), mine, p.certs, p.today), { nav: "me" });
};
