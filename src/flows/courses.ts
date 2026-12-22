import { defaultMinutes, isMediaType, isUploadId, isVideoSize, kindOf, readCourseForm, readLessonForm, readQuestion } from "../forms.js";
import { questionProblems, slugify, uniqueSlug, type Course, type Lesson, type Module, type Question } from "../model.js";
import { text } from "../params.js";
import type * as store from "../store.js";
import { editCourse, editLesson, lessonEditError, courseEditError } from "../views/editor.js";
import { json, page, to, type Answer } from "./answer.js";

type Stored =
  | "courseSlugs"
  | "createCourse"
  | "createFirstModule"
  | "slugClashes"
  | "updateCourse"
  | "createModule"
  | "updateModule"
  | "lessonSlugs"
  | "createLesson"
  | "updateLesson"
  | "setLessonVideo"
  | "createQuestion"
  | "updateQuestion";

export type CourseIo = Pick<typeof store, Stored> & {
  whiskApi: <T>(path: string, body?: unknown) => Promise<T>;
  warn: (detail: object, message: string) => void;
};

type Form = Record<string, unknown>;

export const noLesson = json({ error: "That lesson no longer exists." }, 404);

export const createCourse = (io: CourseIo, f: Form): Promise<Answer> => {
  const title = text(f.title, 120);
  if (!title) return Promise.resolve(to("/edit"));
  return io.courseSlugs().then((rows) =>
    io
      .createCourse(uniqueSlug(slugify(title, "course"), new Set(rows.map((r) => r.slug))), title, text(f.summary, 400))
      .then((id) => io.createFirstModule(id).then(() => to(`/edit/courses/${id}?ok=created`))),
  );
};

export const courseEditAnswer = (course: Course, o: Parameters<typeof editCourse>[1], flash: string | undefined, err: string | undefined) =>
  page(`Edit ${course.title}`, editCourse(course, o, flash, courseEditError(err)), { nav: "edit" });

export const saveCourse = (io: CourseIo, course: Course, f: Form): Promise<Answer> => {
  const slug = slugify(text(f.slug, 60), course.slug);
  return io.slugClashes(slug, course.id).then((clash) => {
    if (clash.length) return to(`/edit/courses/${course.id}?err=slug`);
    return io.updateCourse(course.id, { ...readCourseForm(f, course), slug }).then(() => to(`/edit/courses/${course.id}?ok=saved`));
  });
};

export const addModule = (io: CourseIo, course: Course, f: Form): Promise<Answer> => {
  const title = text(f.title, 120);
  if (!title) return Promise.resolve(to(`/edit/courses/${course.id}`));
  return io.createModule(course.id, title).then((id) => to(`/edit/courses/${course.id}?ok=added#module-${id}`));
};

export const saveModule = (io: CourseIo, m: Module, f: Form): Promise<Answer> =>
  io.updateModule(m.id, text(f.title, 120) || m.title, text(f.summary, 600)).then(() => to(`/edit/courses/${m.course_id}?ok=saved#module-${m.id}`));

const takenLessonSlugs = (io: CourseIo, courseId: number, except = 0) =>
  io.lessonSlugs(courseId, except).then((rows) => new Set(["complete", ...rows.map((r) => r.slug)]));

export const addLesson = (io: CourseIo, m: Module, f: Form): Promise<Answer> => {
  const title = text(f.title, 120);
  if (!title) return Promise.resolve(to(`/edit/courses/${m.course_id}`));
  const kind = kindOf(f.kind, "read");
  return takenLessonSlugs(io, m.course_id).then((taken) =>
    io
      .createLesson({ module_id: m.id, title, slug: uniqueSlug(slugify(title, "lesson"), taken), kind, minutes: defaultMinutes(kind) })
      .then((id) => to(`/edit/lessons/${id}?ok=created`)),
  );
};

export const lessonEditAnswer = (p: { course: Course; m: Module; l: Lesson; qs: Question[]; flash: string | undefined; err: string | undefined }) =>
  page(`Edit ${p.l.title}`, editLesson(p.course, p.m, p.l, p.qs, p.flash, lessonEditError(p.err)), { nav: "edit" });

export const saveLesson = (io: CourseIo, l: Lesson & { course_id: number }, f: Form): Promise<Answer> => {
  const slug = slugify(text(f.slug, 60), l.slug);
  return takenLessonSlugs(io, l.course_id, l.id).then((taken) => {
    if (taken.has(slug)) return to(`/edit/lessons/${l.id}?err=slug`);
    return io.updateLesson(l.id, { ...readLessonForm(f, l), slug }).then(() => to(`/edit/lessons/${l.id}?ok=saved`));
  });
};

type MediaAsk = { filename?: string; content_type?: string; size?: number };

export const startMediaUpload = (io: CourseIo, body: unknown, requestId: string): Promise<Answer> => {
  const b = body as MediaAsk;
  const type = text(b.content_type, 100);
  if (!isMediaType(type)) return Promise.resolve(json({ error: "Choose a video or audio file." }, 400));
  const size = Number(b.size);
  if (!isVideoSize(size)) return Promise.resolve(json({ error: "The file must be smaller than 5 GB." }, 400));
  return io
    .whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", {
      filename: text(b.filename, 200) || "video",
      content_type: type,
      max_bytes: Math.ceil(size),
      visibility: "private",
    })
    .then((up) => json({ id: up.id, url: up.url, fields: up.fields }))
    .catch((err: unknown) => {
      io.warn({ request_id: requestId, err: String(err) }, "upload not authorized");
      return json({ error: "Whisk could not start the upload. Try again in a minute." }, 502);
    });
};

export const attachVideo = (io: CourseIo, lessonId: number, body: unknown): Promise<Answer> => {
  const uploadId = text((body as { upload_id?: string }).upload_id, 80);
  if (!isUploadId(uploadId)) return Promise.resolve(json({ error: "That upload id is not valid." }, 400));
  return io.setLessonVideo(lessonId, uploadId).then(() => json({ ok: true }));
};

const readValidQuestion = (f: Form) => {
  const q = readQuestion(f);
  return questionProblems(q.prompt, q.choices).length ? undefined : q;
};

export const addQuestion = (io: CourseIo, lessonId: number, f: Form): Promise<Answer> => {
  const q = readValidQuestion(f);
  if (!q) return Promise.resolve(to(`/edit/lessons/${lessonId}?err=question`));
  return io.createQuestion(lessonId, q).then(() => to(`/edit/lessons/${lessonId}?ok=added`));
};

export const saveQuestion = (io: CourseIo, lessonId: number, questionId: number, f: Form): Promise<Answer> => {
  const q = readValidQuestion(f);
  if (!q) return Promise.resolve(to(`/edit/lessons/${lessonId}?err=question`));
  return io.updateQuestion(questionId, q).then(() => to(`/edit/lessons/${lessonId}?ok=saved`));
};
