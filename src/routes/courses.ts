//purity:shell
import type { Context, Hono } from "hono";
import { sql } from "../db.js";
import { defaultMinutes, directionOf, isMediaType, isUploadId, isVideoSize, kindOf, readCourseForm, readLessonForm, readQuestion as readQuestionForm } from "../forms.js";
import { markdown } from "../markdown.js";
import { moved, questionProblems, slugify, uniqueSlug } from "../model.js";
import { text } from "../params.js";
import * as store from "../store.js";
import { courseEditError, editCourse, editHome, editLesson, lessonEditError, type CourseRow } from "../views/editor.js";
import { flash, idParam, navFor, notFound, render, who } from "../web.js";
import { log, whiskApi } from "../whisk.js";

export const courseRoutes = (app: Hono) => {
  const direction = async (c: Context) => directionOf((await c.req.parseBody()).dir);

  app.get("/edit", async (c) => {
    const rows = await sql<CourseRow[]>`
      select co.id, co.slug, co.title, co.summary, co.published, co.position, co.access,
        (select count(*)::int from lessons l join modules m on m.id = l.module_id where m.course_id = co.id) as lessons,
        (select count(distinct p.user_id)::int from progress p join lessons l on l.id = p.lesson_id join modules m on m.id = l.module_id where m.course_id = co.id) as learners
      from courses co order by co.position, co.id`;
    return render(c, "Courses", editHome(rows, await navFor(c), flash(c)), { nav: "edit" });
  });

  app.post("/edit/courses", async (c) => {
    const f = await c.req.parseBody();
    const title = text(f.title, 120);
    if (!title) return c.redirect("/edit");
    const taken = new Set((await sql<{ slug: string }[]>`select slug from courses`).map((r) => r.slug));
    const [{ id }] = await sql<{ id: number }[]>`insert into courses (slug, title, summary, position)
      values (${uniqueSlug(slugify(title, "course"), taken)}, ${title}, ${text(f.summary, 400)}, (select coalesce(max(position), 0) + 1 from courses)) returning id`;
    await sql`insert into modules (course_id, title, position) values (${id}, 'Getting started', 0)`;
    return c.redirect(`/edit/courses/${id}?ok=created`);
  });

  app.post("/edit/courses/:id/move", async (c) => {
    const ids = (await sql<{ id: number }[]>`select id from courses order by position, id`).map((r) => r.id);
    await store.reorder("courses", moved(ids, idParam(c), await direction(c)));
    return c.redirect("/edit");
  });

  app.get("/edit/courses/:id", async (c) => {
    const course = await store.courseById(idParam(c));
    if (!course) return notFound(c, "course");
    const error = courseEditError(c.req.query("err"));
    return render(c, `Edit ${course.title}`, editCourse(course, await store.courseOutline(course.id), flash(c), error), { nav: "edit" });
  });

  app.post("/edit/courses/:id", async (c) => {
    const course = await store.courseById(idParam(c));
    if (!course) return notFound(c, "course");
    const f = await c.req.parseBody();
    const slug = slugify(text(f.slug, 60), course.slug);
    const clash = await sql`select 1 from courses where slug = ${slug} and id <> ${course.id}`;
    if (clash.length) return c.redirect(`/edit/courses/${course.id}?err=slug`);
    const next = readCourseForm(f, course);
    await sql`update courses set title = ${next.title}, slug = ${slug}, summary = ${next.summary},
      published = ${next.published}, access = ${next.access}, updated_at = now() where id = ${course.id}`;
    return c.redirect(`/edit/courses/${course.id}?ok=saved`);
  });

  app.post("/edit/courses/:id/delete", async (c) => {
    await sql`delete from courses where id = ${idParam(c)}`;
    return c.redirect("/edit?ok=deleted");
  });

  app.post("/edit/courses/:id/modules", async (c) => {
    const course = await store.courseById(idParam(c));
    if (!course) return notFound(c, "course");
    const title = text((await c.req.parseBody()).title, 120);
    if (!title) return c.redirect(`/edit/courses/${course.id}`);
    const [{ id }] = await sql<{ id: number }[]>`insert into modules (course_id, title, position)
      values (${course.id}, ${title}, (select coalesce(max(position), 0) + 1 from modules where course_id = ${course.id})) returning id`;
    return c.redirect(`/edit/courses/${course.id}?ok=added#module-${id}`);
  });

  app.post("/edit/modules/:id", async (c) => {
    const m = await store.moduleById(idParam(c));
    if (!m) return notFound(c, "module");
    const f = await c.req.parseBody();
    await sql`update modules set title = ${text(f.title, 120) || m.title}, summary = ${text(f.summary, 600)} where id = ${m.id}`;
    return c.redirect(`/edit/courses/${m.course_id}?ok=saved#module-${m.id}`);
  });

  app.post("/edit/modules/:id/move", async (c) => {
    const m = await store.moduleById(idParam(c));
    if (!m) return notFound(c, "module");
    const ids = (await sql<{ id: number }[]>`select id from modules where course_id = ${m.course_id} order by position, id`).map((r) => r.id);
    await store.reorder("modules", moved(ids, m.id, await direction(c)));
    return c.redirect(`/edit/courses/${m.course_id}#module-${m.id}`);
  });

  app.post("/edit/modules/:id/delete", async (c) => {
    const m = await store.moduleById(idParam(c));
    if (!m) return notFound(c, "module");
    await sql`delete from modules where id = ${m.id}`;
    return c.redirect(`/edit/courses/${m.course_id}?ok=deleted`);
  });

  const takenLessonSlugs = async (courseId: number, except = 0) =>
    new Set([
      "complete",
      ...(await sql<{ slug: string }[]>`select l.slug from lessons l join modules m on m.id = l.module_id where m.course_id = ${courseId} and l.id <> ${except}`).map((r) => r.slug),
    ]);

  app.post("/edit/modules/:id/lessons", async (c) => {
    const m = await store.moduleById(idParam(c));
    if (!m) return notFound(c, "module");
    const f = await c.req.parseBody();
    const title = text(f.title, 120);
    if (!title) return c.redirect(`/edit/courses/${m.course_id}`);
    const kind = kindOf(f.kind, "read");
    const slug = uniqueSlug(slugify(title, "lesson"), await takenLessonSlugs(m.course_id));
    const [{ id }] = await sql<{ id: number }[]>`insert into lessons (module_id, title, slug, kind, minutes, position)
      values (${m.id}, ${title}, ${slug}, ${kind}, ${defaultMinutes(kind)},
        (select coalesce(max(position), 0) + 1 from lessons where module_id = ${m.id})) returning id`;
    return c.redirect(`/edit/lessons/${id}?ok=created`);
  });

  app.get("/edit/lessons/:id", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return notFound(c, "lesson");
    const [course, m, qs] = await Promise.all([store.courseById(l.course_id), store.moduleById(l.module_id), store.questions(l.id)]);
    return render(c, `Edit ${l.title}`, editLesson(course!, m!, l, qs, flash(c), lessonEditError(c.req.query("err"))), { nav: "edit" });
  });

  app.post("/edit/lessons/:id", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return notFound(c, "lesson");
    const f = await c.req.parseBody();
    const slug = slugify(text(f.slug, 60), l.slug);
    const clash = (await takenLessonSlugs(l.course_id, l.id)).has(slug);
    if (clash) return c.redirect(`/edit/lessons/${l.id}?err=slug`);
    const next = readLessonForm(f, l);
    await sql`update lessons set title = ${next.title}, slug = ${slug}, kind = ${next.kind},
      body = ${next.body}, minutes = ${next.minutes},
      pass_mark = ${next.pass_mark}, depth = ${next.depth}, optional = ${next.optional},
      updated_at = now() where id = ${l.id}`;
    return c.redirect(`/edit/lessons/${l.id}?ok=saved`);
  });

  app.post("/edit/lessons/:id/move", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return notFound(c, "lesson");
    const ids = (await sql<{ id: number }[]>`select id from lessons where module_id = ${l.module_id} order by position, id`).map((r) => r.id);
    await store.reorder("lessons", moved(ids, l.id, await direction(c)));
    return c.redirect(`/edit/courses/${l.course_id}#module-${l.module_id}`);
  });

  app.post("/edit/lessons/:id/delete", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return notFound(c, "lesson");
    await sql`delete from lessons where id = ${l.id}`;
    return c.redirect(`/edit/courses/${l.course_id}?ok=deleted#module-${l.module_id}`);
  });

  app.post("/edit/lessons/:id/upload", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return c.json({ error: "That lesson no longer exists." }, 404);
    const b = (await c.req.json().catch(() => ({}))) as { filename?: string; content_type?: string; size?: number };
    const type = text(b.content_type, 100);
    const media = isMediaType(type);
    if (!media) return c.json({ error: "Choose a video or audio file." }, 400);
    const size = Number(b.size);
    const fits = isVideoSize(size);
    if (!fits) return c.json({ error: "The file must be smaller than 5 GB." }, 400);
    try {
      const up = await whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", {
        filename: text(b.filename, 200) || "video",
        content_type: type,
        max_bytes: Math.ceil(size),
        visibility: "private",
      });
      return c.json({ id: up.id, url: up.url, fields: up.fields });
    } catch (err) {
      log.warn({ request_id: who(c).requestId, err: String(err) }, "upload not authorized");
      return c.json({ error: "Whisk could not start the upload. Try again in a minute." }, 502);
    }
  });

  app.post("/edit/lessons/:id/video", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return c.json({ error: "That lesson no longer exists." }, 404);
    const b = (await c.req.json().catch(() => ({}))) as { upload_id?: string };
    const uploadId = text(b.upload_id, 80);
    const known = isUploadId(uploadId);
    if (!known) return c.json({ error: "That upload id is not valid." }, 400);
    await sql`update lessons set video_upload_id = ${uploadId}, updated_at = now() where id = ${l.id}`;
    return c.json({ ok: true });
  });

  const readQuestion = async (c: Context) => readQuestionForm(await c.req.parseBody({ all: true }));

  app.post("/edit/lessons/:id/questions", async (c) => {
    const l = await store.lessonById(idParam(c));
    if (!l) return notFound(c, "lesson");
    const q = await readQuestion(c);
    const problems = questionProblems(q.prompt, q.choices);
    if (problems.length) return c.redirect(`/edit/lessons/${l.id}?err=question`);
    await sql`insert into questions (lesson_id, prompt, choices, explanation, position)
      values (${l.id}, ${q.prompt}, ${sql.json(q.choices)}, ${q.explanation}, (select coalesce(max(position), 0) + 1 from questions where lesson_id = ${l.id}))`;
    return c.redirect(`/edit/lessons/${l.id}?ok=added`);
  });

  const questionLesson = async (id: number) => (await sql<{ lesson_id: number }[]>`select lesson_id from questions where id = ${id}`)[0]?.lesson_id;

  app.post("/edit/questions/:id", async (c) => {
    const lessonId = await questionLesson(idParam(c));
    if (!lessonId) return notFound(c, "question");
    const q = await readQuestion(c);
    const problems = questionProblems(q.prompt, q.choices);
    if (problems.length) return c.redirect(`/edit/lessons/${lessonId}?err=question`);
    await sql`update questions set prompt = ${q.prompt}, choices = ${sql.json(q.choices)}, explanation = ${q.explanation} where id = ${idParam(c)}`;
    return c.redirect(`/edit/lessons/${lessonId}?ok=saved`);
  });

  app.post("/edit/questions/:id/move", async (c) => {
    const lessonId = await questionLesson(idParam(c));
    if (!lessonId) return notFound(c, "question");
    const ids = (await sql<{ id: number }[]>`select id from questions where lesson_id = ${lessonId} order by position, id`).map((r) => r.id);
    await store.reorder("questions", moved(ids, idParam(c), await direction(c)));
    return c.redirect(`/edit/lessons/${lessonId}`);
  });

  app.post("/edit/questions/:id/delete", async (c) => {
    const lessonId = await questionLesson(idParam(c));
    if (!lessonId) return notFound(c, "question");
    await sql`delete from questions where id = ${idParam(c)}`;
    return c.redirect(`/edit/lessons/${lessonId}?ok=deleted`);
  });

  app.post("/edit/preview", async (c) => c.html(markdown((await c.req.text()).slice(0, 100_000))));
};
