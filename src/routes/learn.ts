//purity:shell
import type { Context, Hono } from "hono";
import { certificatePdf } from "../certificate.js";
import { courseRef, emit, learnerRef, lessonRef } from "../events.js";
import { courseworkFile, isCourseworkSize, readAnswers, readFileIds } from "../forms.js";
import { courseAccess, courseCard, handInRejected, isAssignment, isQuarantined, isQuiz, isShutOut, isTickable, mayOpenFile, myCourse, owedFirst, visibleCourses } from "../learning.js";
import { courseProgress, courseworkState, flatLessons, grade, mayTake, neighbors, slugify, type Course } from "../model.js";
import { learnerName, signedIn, text } from "../params.js";
import { finished, handIn, lessonDone } from "../people.js";
import * as store from "../store.js";
import { certificatePage, completePage, coursePage, home, lessonCoursework, lessonHref, lessonPage, message, mePage, quizPanel } from "../views/pages.js";
import { flash, notFound, removedPage, render, viewerOf, who } from "../web.js";
import { canEdit, env, log, whiskApi, type Identity } from "../whisk.js";

export const learnRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const id = who(c);
    const editor = canEdit(id);
    const member = signedIn(id);
    if (member) await store.seen(id);
    const v = await viewerOf(id);
    const shut = isShutOut(v);
    if (shut) return removedPage(c);
    const [s, list, done] = await Promise.all([store.settings(), store.courses(editor), store.completedAll(id.userId)]);
    const cards = await Promise.all(visibleCourses(list, v, member).map(async (course) => courseCard(course, await store.courseOutline(course.id), done, v, id.userId)));
    return render(c, s.portal_name, home(s, owedFirst(cards), editor, new Date()), { nav: "courses" });
  });

  app.get("/courses/:slug", async (c) => {
    const id = who(c);
    const course = await store.courseBySlug(c.req.param("slug"), canEdit(id));
    if (!course) return notFound(c, "course");
    const v = await viewerOf(id);
    const access = courseAccess(course, v, signedIn(id));
    const [o, done] = await Promise.all([store.courseOutline(course.id), store.completedIn(id.userId, course.id)]);
    return render(c, course.title, coursePage(course, o, done, courseProgress(o, done), signedIn(id), canEdit(id), access, v.enrolled.get(course.id) ?? null, new Date()), { nav: "courses" });
  });

  app.get("/verify/:code", async (c) => {
    const cert = await store.certificate(c.req.param("code"));
    if (!cert)
      return render(c, "Certificate not found", message("No certificate has this code", "Check the link you were given. A withdrawn certificate no longer shows here."), { status: 404 });
    const url = `${env("WHISK_PUBLIC_URL", new URL(c.req.url).origin)}/verify/${cert.code}`;
    return render(c, `Certificate: ${cert.course_title}`, certificatePage(await store.settings(), cert, url, cert.user_id === who(c).userId));
  });

  app.get("/verify/:code/pdf", async (c) => {
    const cert = await store.certificate(c.req.param("code"));
    if (!cert) return notFound(c, "certificate");
    const s = await store.settings();
    const url = `${env("WHISK_PUBLIC_URL", new URL(c.req.url).origin)}/verify/${cert.code}`;
    const pdf = await certificatePdf({ portal: s.portal_name, accent: s.accent, name: cert.learner_name, course: cert.course_title, issued: cert.issued_at, url });
    const file = `certificate-${slugify(cert.course_title, "course")}.pdf`;
    const download = c.req.query("download");
    return c.body(new Uint8Array(pdf), 200, {
      "content-type": "application/pdf",
      "content-disposition": `${download ? "attachment" : "inline"}; filename="${file}"`,
      "cache-control": "private, max-age=300",
    });
  });

  const needSignIn = (title: string, body: string) => async (c: Context, next: () => Promise<void>) => {
    const member = signedIn(who(c));
    if (!member) return render(c, "Sign in", message(title, body, { href: `/.whisk/login?return=${encodeURIComponent(c.req.path)}`, label: "Sign in" }), { status: 403 });
    await next();
  };
  app.use("/learn/*", needSignIn("Sign in to take courses", "Lessons are for signed-in learners."));
  app.use("/me", needSignIn("Sign in to see your learning", "Your progress is kept against your sign-in."));
  app.use("/files/*", needSignIn("Sign in to open this file", "Coursework files are private."));

  const loadLesson = async (c: Context) => {
    const id = who(c);
    const course = await store.courseBySlug(c.req.param("course")!, canEdit(id));
    if (!course) return notFound(c, "lesson");
    const o = await store.courseOutline(course.id);
    const lesson = flatLessons(o).find((l) => l.slug === c.req.param("lesson"));
    if (!lesson) return notFound(c, "lesson");
    const v = await viewerOf(id);
    const shut = isShutOut(v);
    if (shut) return removedPage(c);
    const open = mayTake(course, v);
    if (!open)
      return render(c, course.title, message("This course is by invitation", "Ask the business that runs this portal to enroll you.", { href: "/", label: "See your courses" }), { status: 403 });
    await store.seen(id);
    return { id, course, o, lesson };
  };

  const afterProgress = async (id: Identity, course: Course, next: string) => {
    const done = await finished(id.userId!, course, learnerName(id));
    return done ? `/learn/${course.slug}/complete` : next;
  };

  app.get("/learn/:course/complete", async (c) => {
    const id = who(c);
    const course = await store.courseBySlug(c.req.param("course"), canEdit(id));
    if (!course) return notFound(c, "course");
    const [o, done] = await Promise.all([store.courseOutline(course.id), store.completedIn(id.userId, course.id)]);
    const { complete } = courseProgress(o, done);
    if (!complete) return c.redirect(`/courses/${course.slug}`);
    await finished(id.userId!, course, learnerName(id));
    const cert = await store.issueCertificate(id.userId!, learnerName(id), course);
    return render(c, `Finished ${course.title}`, completePage(course, cert), { nav: "me" });
  });

  app.get("/learn/:course/:lesson", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return found;
    const { id, course, o, lesson } = found;
    const done = await store.completedIn(id.userId, course.id);
    const { prev, next } = neighbors(o, lesson.id);
    const quizzed = isQuiz(lesson);
    const assigned = isAssignment(lesson);
    const retry = c.req.query("retry");
    const quiz = quizzed
      ? quizPanel(course.slug, lesson, await store.questions(lesson.id), retry ? undefined : await store.lastAttempt(id.userId, lesson.id))
      : undefined;
    const coursework = assigned
      ? lessonCoursework(course.slug, lesson, await store.submissionsFor(id.userId!, lesson.id), canEdit(id), c.req.query("err") ?? "")
      : undefined;
    const body = lessonPage({ course, outline: o, lesson, done, progress: courseProgress(o, done), prev, next, editor: canEdit(id), quiz, coursework, flash: flash(c) });
    return render(c, lesson.title, body, { nav: "courses" });
  });

  app.post("/learn/:course/:lesson/complete", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return found;
    const { id, course, o, lesson } = found;
    const tickable = isTickable(lesson);
    if (!tickable) return c.redirect(lessonHref(course.slug, lesson));
    await store.complete(id.userId!, lesson.id);
    await lessonDone(id.userId!, course, lesson);
    const next = neighbors(o, lesson.id).next;
    return c.redirect(await afterProgress(id, course, next ? lessonHref(course.slug, next) : `/courses/${course.slug}`));
  });

  app.post("/learn/:course/:lesson/undo", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return found;
    const assigned = isAssignment(found.lesson);
    if (!assigned) await store.uncomplete(found.id.userId!, found.lesson.id);
    return c.redirect(lessonHref(found.course.slug, found.lesson));
  });

  app.post("/learn/:course/:lesson/quiz", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return found;
    const { id, course, lesson } = found;
    const quizzed = isQuiz(lesson);
    if (!quizzed) return notFound(c, "quiz");
    const qs = await store.questions(lesson.id);
    const form = await c.req.parseBody();
    const answers = readAnswers(form, qs);
    const g = grade(qs, answers, lesson.pass_mark);
    await store.recordAttempt(id.userId!, lesson.id, { ...g, answers });
    const l = await store.learner(id.userId!);
    if (l) await emit(g.passed ? "quiz.passed" : "quiz.failed", { learner: learnerRef(l), course: courseRef(course), lesson: lessonRef(lesson), score: g.score, total: g.total, pass_mark: lesson.pass_mark });
    const here = `${lessonHref(course.slug, lesson)}#quiz`;
    if (!g.passed) return c.redirect(here);
    await store.complete(id.userId!, lesson.id);
    await lessonDone(id.userId!, course, lesson);
    return c.redirect(await afterProgress(id, course, here));
  });

  app.post("/learn/:course/:lesson/upload", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return c.json({ error: "You cannot hand in work for this lesson." }, 403);
    const { id, lesson } = found;
    const assigned = isAssignment(lesson);
    if (!assigned) return c.json({ error: "This lesson takes no files." }, 400);
    const { canSubmit } = courseworkState(await store.submissionsFor(id.userId!, lesson.id));
    if (!canSubmit) return c.json({ error: "Your last work is still waiting to be marked." }, 409);
    const b = (await c.req.json().catch(() => ({}))) as { filename?: string; content_type?: string; size?: number };
    const size = Number(b.size);
    const fits = isCourseworkSize(size);
    if (!fits) return c.json({ error: "Each file must be smaller than 200 MB." }, 400);
    const { filename, type } = courseworkFile(b);
    try {
      const up = await whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename, content_type: type, max_bytes: Math.ceil(size), visibility: "private" });
      await store.grantUpload({ upload_id: up.id, user_id: id.userId!, filename, content_type: type, bytes: Math.ceil(size) });
      return c.json({ id: up.id, url: up.url, fields: up.fields });
    } catch (err) {
      log.warn({ request_id: id.requestId, err: String(err) }, "coursework upload not authorized");
      return c.json({ error: "The upload could not start. Try again in a minute." }, 502);
    }
  });

  app.post("/learn/:course/:lesson/submit", async (c) => {
    const found = await loadLesson(c);
    const refused = found instanceof Response;
    if (refused) return found;
    const { id, course, lesson } = found;
    const here = lessonHref(course.slug, lesson);
    const assigned = isAssignment(lesson);
    if (!assigned) return c.redirect(here);
    const { canSubmit } = courseworkState(await store.submissionsFor(id.userId!, lesson.id));
    if (!canSubmit) return c.redirect(`${here}?err=wait#coursework`);
    const f = await c.req.parseBody();
    const ids = readFileIds(f.files);
    const files = await store.grantedFiles(id.userId!, ids);
    const rejected = handInRejected(files, ids);
    if (rejected) return c.redirect(`${here}?err=files#coursework`);
    await handIn(id.userId!, course, lesson, text(f.note, 5000), files);
    return c.redirect(`${here}?ok=handed#coursework`);
  });

  app.get("/files/:id", async (c) => {
    const id = who(c);
    const owner = mayOpenFile(await store.fileOwner(c.req.param("id")), id.userId, canEdit(id));
    if (!owner) return notFound(c, "file");
    try {
      const up = await whiskApi<{ url?: string; status?: string }>(`/uploads/${encodeURIComponent(c.req.param("id"))}`);
      if (!up.url) throw new Error("no link");
      return c.redirect(up.url);
    } catch (err) {
      const blocked = isQuarantined(err);
      if (blocked) return render(c, "File blocked", message("This file was blocked", "The virus check flagged it, so it cannot be opened. Ask for it to be handed in again."), { status: 403 });
      log.warn({ request_id: id.requestId, err: String(err) }, "file link failed");
      return render(c, "File not ready", message("This file is not ready yet", "It may still be uploading or being checked. Try again in a minute."), { status: 502 });
    }
  });

  app.get("/me", async (c) => {
    const id = who(c);
    await store.seen(id);
    const v = await viewerOf(id);
    const shut = isShutOut(v);
    if (shut) return removedPage(c);
    const [rows, certs, done] = await Promise.all([store.learnerCourses(id.userId!), store.certificatesFor(id.userId!), store.completedAll(id.userId)]);
    const mine = await Promise.all(rows.filter((r) => r.published || v.editor).map(async (r) => myCourse(r, await store.courseOutline(r.course_id), done)));
    return render(c, "My learning", mePage(learnerName(id), mine, certs, new Date()), { nav: "me" });
  });
};
