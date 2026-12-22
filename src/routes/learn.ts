//purity:shell
import type { Context, Hono } from "hono";
import { certificatePdf } from "../certificate.js";
import { baseUrl, emit } from "../events.js";
import { notFound as missing, removed, signInFirst, type Answer } from "../flows/answer.js";
import * as flow from "../flows/learn.js";
import { isShutOut, mayOpenFile } from "../learning.js";
import { signedIn } from "../params.js";
import { finished, handIn, lessonDone } from "../people.js";
import * as store from "../store.js";
import { flash, found, idParam, notFound, render, reply, unless, viewerOf, who } from "../web.js";
import { canEdit, env, log, whiskApi } from "../whisk.js";

const io: flow.LearnIo = { ...store, finished, lessonDone, handIn, emit, baseUrl, whiskApi, warn: (detail, message) => log.warn(detail, message) };

export const learnRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const id = who(c);
    const editor = canEdit(id);
    const member = signedIn(id);
    if (member) await store.seen(id);
    const v = await viewerOf(id);
    const shut = isShutOut(v);
    if (shut) return reply(c, removed());
    const [s, list, done] = await Promise.all([store.settings(), store.courses(editor), store.completedAll(id.userId)]);
    const courses = flow.shownCourses(list, v, id);
    const outlines = await Promise.all(courses.map((course) => store.courseOutline(course.id)));
    return reply(c, flow.homeAnswer({ s, courses, outlines, done, v, userId: id.userId, editor, today: new Date() }));
  });

  const courseBySlug = (c: Context, param: string) => store.courseBySlug(c.req.param(param)!, canEdit(who(c)));

  app.get("/courses/:slug", (c) =>
    found(c, courseBySlug(c, "slug"), missing("course"), async (course) => {
      const id = who(c);
      const v = await viewerOf(id);
      const [o, done] = await Promise.all([store.courseOutline(course.id), store.completedIn(id.userId, course.id)]);
      return reply(c, flow.courseAnswer({ course, o, done, v, id, editor: canEdit(id), today: new Date() }));
    }),
  );

  const certificateUrl = (c: Context, code: string) => `${env("WHISK_PUBLIC_URL", new URL(c.req.url).origin)}/verify/${code}`;

  app.get("/verify/:code", (c) =>
    found(c, store.certificate(c.req.param("code")), flow.noCertificate(), async (cert) => {
      const url = certificateUrl(c, cert.code);
      return reply(c, flow.verifiedAnswer(await store.settings(), cert, url, who(c).userId));
    }),
  );

  app.get("/verify/:code/pdf", (c) =>
    found(c, store.certificate(c.req.param("code")), missing("certificate"), async (cert) => {
      const s = await store.settings();
      const url = certificateUrl(c, cert.code);
      const pdf = await certificatePdf({ portal: s.portal_name, accent: s.accent, name: cert.learner_name, course: cert.course_title, issued: cert.issued_at, url });
      return c.body(new Uint8Array(pdf), 200, flow.pdfHeaders(cert.course_title, c.req.query("download")));
    }),
  );

  const needSignIn = (title: string, body: string) => unless((c) => signInFirst(who(c), c.req.path, title, body));
  app.use("/learn/*", needSignIn("Sign in to take courses", "Lessons are for signed-in learners."));
  app.use("/me", needSignIn("Sign in to see your learning", "Your progress is kept against your sign-in."));
  app.use("/files/*", needSignIn("Sign in to open this file", "Coursework files are private."));

  const withLesson = async (c: Context, refused: (answer: Answer) => Response | Promise<Response>, then: (found: flow.Found) => Promise<Response>) => {
    const course = await courseBySlug(c, "course");
    if (!course) return refused(missing("lesson"));
    const o = await store.courseOutline(course.id);
    const lesson = flow.lessonBySlug(o, c.req.param("lesson")!);
    if (!lesson) return refused(missing("lesson"));
    const id = who(c);
    const refusal = flow.lessonRefusal(course, await viewerOf(id));
    if (refusal) return refused(refusal);
    await store.seen(id);
    return then({ id, course, o, lesson });
  };

  const onLesson = (answer: (c: Context, found: flow.Found) => Promise<Answer>) => (c: Context) =>
    withLesson(
      c,
      (refusal) => reply(c, refusal),
      async (lesson) => reply(c, await answer(c, lesson)),
    );

  app.get("/learn/:course/complete", (c) =>
    found(c, courseBySlug(c, "course"), missing("course"), async (course) => {
      const id = who(c);
      const [o, done] = await Promise.all([store.courseOutline(course.id), store.completedIn(id.userId, course.id)]);
      return reply(c, await flow.completedCourse(io, { id, course, o, done }));
    }),
  );

  app.get(
    "/learn/:course/:lesson",
    onLesson((c, lesson) => flow.lessonView(io, lesson, { retry: c.req.query("retry"), err: c.req.query("err"), editor: canEdit(who(c)), flash: flash(c) })),
  );
  app.post("/learn/:course/:lesson/complete", onLesson((_, lesson) => flow.markComplete(io, lesson)));
  app.post("/learn/:course/:lesson/undo", onLesson((_, lesson) => flow.undoComplete(io, lesson)));
  app.post("/learn/:course/:lesson/quiz", onLesson((c, lesson) => flow.takeQuiz(io, lesson, () => c.req.parseBody())));

  app.post("/learn/:course/:lesson/upload", (c) =>
    withLesson(
      c,
      () => c.json({ error: "You cannot hand in work for this lesson." }, 403),
      async (lesson) => reply(c, await flow.startUpload(io, lesson, () => c.req.json().catch(() => undefined).then((sent) => sent ?? {}))),
    ),
  );

  app.post("/learn/:course/:lesson/submit", onLesson((c, lesson) => flow.submitWork(io, lesson, () => c.req.parseBody())));

  app.get("/files/:id", async (c) => {
    const id = who(c);
    const fileId = c.req.param("id");
    const owner = mayOpenFile(await store.fileOwner(fileId), id.userId, canEdit(id));
    if (!owner) return notFound(c, "file");
    return reply(c, await flow.openFile(io, fileId, id.requestId));
  });

  app.get("/me", async (c) => {
    const id = who(c);
    await store.seen(id);
    const v = await viewerOf(id);
    const shut = isShutOut(v);
    if (shut) return reply(c, removed());
    const [all, certs, done] = await Promise.all([store.learnerCourses(id.userId!), store.certificatesFor(id.userId!), store.completedAll(id.userId)]);
    const rows = flow.coursesShownOnMine(all, v);
    const outlines = await Promise.all(rows.map((r) => store.courseOutline(r.course_id)));
    return reply(c, flow.mineAnswer({ id, rows, outlines, done, certs, today: new Date() }));
  });
};
