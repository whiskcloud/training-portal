//purity:shell
import type { Context, Hono } from "hono";
import { notFound as missing } from "../flows/answer.js";
import * as flow from "../flows/courses.js";
import { directionOf } from "../forms.js";
import { markdown } from "../markdown.js";
import { moved } from "../model.js";
import * as store from "../store.js";
import { editHome } from "../views/editor.js";
import { flash, found, idParam, navFor, render, reply, who } from "../web.js";
import { log, whiskApi } from "../whisk.js";

const io: flow.CourseIo = { ...store, whiskApi, warn: (detail, message) => log.warn(detail, message) };

const direction = async (c: Context) => directionOf((await c.req.parseBody()).dir);

const onRecord =
  <T>(load: (id: number) => Promise<T | undefined>, otherwise: ReturnType<typeof missing>) =>
  (act: (c: Context, record: T) => Response | Promise<Response>) =>
  (c: Context) =>
    found(c, load(idParam(c)), otherwise, (record) => act(c, record));

const onCourse = onRecord(store.courseById, missing("course"));
const onModule = onRecord(store.moduleById, missing("module"));
const onLesson = onRecord(store.lessonById, missing("lesson"));
const onLessonJson = onRecord(store.lessonById, flow.noLesson);
const onQuestion = onRecord(store.questionLesson, missing("question"));

const form = (c: Context) => c.req.parseBody();
const jsonBody = (c: Context) => c.req.json().catch(() => undefined).then((sent) => sent ?? {});

export const courseRoutes = (app: Hono) => {
  app.get("/edit", async (c) => render(c, "Courses", editHome(await store.editorCourses(), await navFor(c), flash(c)), { nav: "edit" }));

  app.post("/edit/courses", async (c) => reply(c, await flow.createCourse(io, await form(c))));

  app.post("/edit/courses/:id/move", async (c) => {
    const ids = (await store.courseIds()).map((r) => r.id);
    await store.reorder("courses", moved(ids, idParam(c), await direction(c)));
    return c.redirect("/edit");
  });

  app.get(
    "/edit/courses/:id",
    onCourse(async (c, course) => reply(c, flow.courseEditAnswer(course, await store.courseOutline(course.id), flash(c), c.req.query("err")))),
  );

  app.post("/edit/courses/:id", onCourse(async (c, course) => reply(c, await flow.saveCourse(io, course, await form(c)))));

  app.post("/edit/courses/:id/delete", async (c) => {
    await store.deleteCourse(idParam(c));
    return c.redirect("/edit?ok=deleted");
  });

  app.post("/edit/courses/:id/modules", onCourse(async (c, course) => reply(c, await flow.addModule(io, course, await form(c)))));

  app.post("/edit/modules/:id", onModule(async (c, m) => reply(c, await flow.saveModule(io, m, await form(c)))));

  app.post(
    "/edit/modules/:id/move",
    onModule(async (c, m) => {
      const ids = (await store.moduleIds(m.course_id)).map((r) => r.id);
      await store.reorder("modules", moved(ids, m.id, await direction(c)));
      return c.redirect(`/edit/courses/${m.course_id}#module-${m.id}`);
    }),
  );

  app.post(
    "/edit/modules/:id/delete",
    onModule(async (c, m) => {
      await store.deleteModule(m.id);
      return c.redirect(`/edit/courses/${m.course_id}?ok=deleted`);
    }),
  );

  app.post("/edit/modules/:id/lessons", onModule(async (c, m) => reply(c, await flow.addLesson(io, m, await form(c)))));

  app.get(
    "/edit/lessons/:id",
    onLesson(async (c, l) => {
      const [course, m, qs] = await Promise.all([store.courseById(l.course_id), store.moduleById(l.module_id), store.questions(l.id)]);
      return reply(c, flow.lessonEditAnswer({ course: course!, m: m!, l, qs, flash: flash(c), err: c.req.query("err") }));
    }),
  );

  app.post("/edit/lessons/:id", onLesson(async (c, l) => reply(c, await flow.saveLesson(io, l, await form(c)))));

  app.post(
    "/edit/lessons/:id/move",
    onLesson(async (c, l) => {
      const ids = (await store.lessonIds(l.module_id)).map((r) => r.id);
      await store.reorder("lessons", moved(ids, l.id, await direction(c)));
      return c.redirect(`/edit/courses/${l.course_id}#module-${l.module_id}`);
    }),
  );

  app.post(
    "/edit/lessons/:id/delete",
    onLesson(async (c, l) => {
      await store.deleteLesson(l.id);
      return c.redirect(`/edit/courses/${l.course_id}?ok=deleted#module-${l.module_id}`);
    }),
  );

  app.post("/edit/lessons/:id/upload", onLessonJson(async (c) => reply(c, await flow.startMediaUpload(io, await jsonBody(c), who(c).requestId))));

  app.post("/edit/lessons/:id/video", onLessonJson(async (c, l) => reply(c, await flow.attachVideo(io, l.id, await jsonBody(c)))));

  app.post("/edit/lessons/:id/questions", onLesson(async (c, l) => reply(c, await flow.addQuestion(io, l.id, await c.req.parseBody({ all: true })))));

  app.post(
    "/edit/questions/:id",
    onQuestion(async (c, lessonId) => reply(c, await flow.saveQuestion(io, lessonId, idParam(c), await c.req.parseBody({ all: true })))),
  );

  app.post(
    "/edit/questions/:id/move",
    onQuestion(async (c, lessonId) => {
      const ids = (await store.questionIds(lessonId)).map((r) => r.id);
      await store.reorder("questions", moved(ids, idParam(c), await direction(c)));
      return c.redirect(`/edit/lessons/${lessonId}`);
    }),
  );

  app.post(
    "/edit/questions/:id/delete",
    onQuestion(async (c, lessonId) => {
      await store.deleteQuestion(idParam(c));
      return c.redirect(`/edit/lessons/${lessonId}?ok=deleted`);
    }),
  );

  app.post("/edit/preview", async (c) => c.html(markdown((await c.req.text()).slice(0, 100_000))));
};
