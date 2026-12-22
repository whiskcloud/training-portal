//purity:shell
import type { Context, Hono } from "hono";
import { forbidUnless, notFound as missing, to } from "../flows/answer.js";
import * as flow from "../flows/people.js";
import { markingTab, readLearnerFilters } from "../forms.js";
import { mailIsOn } from "../mail.js";
import type { Course } from "../model.js";
import { actorName, posInt } from "../params.js";
import { enrolGroup, enrolPerson, finished, invitePeople, markWork, resendInvite, setStatus, unenrolPerson } from "../people.js";
import * as store from "../store.js";
import { addLearnersPage, groupsPage, learnersPage, logPage, markingPage } from "../views/people.js";
import { flash, found, idParam, navFor, render, reply, unless, who } from "../web.js";
import { canAdmin, log } from "../whisk.js";

const io: flow.PeopleIo = {
  ...store,
  invitePeople,
  resendInvite,
  enrolPerson,
  unenrolPerson,
  enrolGroup,
  finished,
  markWork,
  warn: (detail, message) => log.warn(detail, message),
};

const actor = (c: Context) => actorName(who(c));
const notFoundLearner = missing("learner");
const notFoundGroup = missing("group");
const notFoundWork = missing("submission");

const courseOf = async (v: unknown): Promise<Course | undefined> => {
  const id = posInt(v);
  return id ? store.courseById(id) : undefined;
};

const onPerson = (act: (c: Context, p: flow.Person) => Promise<Response>) => (c: Context) =>
  found(c, store.learner(c.req.param("user")!), notFoundLearner, async (r) =>
    act(c, { r, back: flow.backTo(r.user_id), actor: actor(c), f: await c.req.parseBody() }),
  );

const changeStatus = (status: "active" | "removed", ok: string) =>
  onPerson(async (c, p) => {
    await setStatus(p.r.user_id, status, p.actor);
    return c.redirect(`${p.back}?ok=${ok}`);
  });
const onGroup = (act: (c: Context, g: store.Group) => Promise<Response>) => (c: Context) =>
  found(c, store.groupById(idParam(c)), notFoundGroup, (g) => act(c, g));

const onWork = (act: (c: Context, w: store.QueueItem) => Promise<Response>) => (c: Context) =>
  found(c, store.submissionById(idParam(c)), notFoundWork, (w) => act(c, w));

export const peopleRoutes = (app: Hono) => {
  const adminsOnly = unless((c) => forbidUnless(canAdmin(who(c)), "Only admins can do this", "Ask an owner of this business to add you to its training-admins group."));
  for (const action of ["remove", "restore", "reset", "complete", "revoke"]) app.use(`/edit/learners/:user/${action}`, adminsOnly);
  app.use("/edit/log", adminsOnly);

  app.get("/edit/learners", async (c) => {
    const f = readLearnerFilters((name) => c.req.query(name));
    const [rows, groups, nav] = await Promise.all([store.learners(flow.learnerQuery(f)), store.groups(), navFor(c)]);
    return render(c, "Learners", learnersPage(rows, groups, f, nav, flash(c)), { nav: "edit" });
  });

  app.get("/edit/learners/add", async (c) => {
    const [courses, groups, s, nav] = await Promise.all([store.courses(true), store.groups(), store.settings(), navFor(c)]);
    return render(c, "Add learners", addLearnersPage(courses, groups, mailIsOn(s), nav), { nav: "edit" });
  });

  app.post("/edit/learners/add", async (c) => {
    const f = await c.req.parseBody({ all: true });
    const [all, groups, s, nav] = await Promise.all([store.courses(true), store.groups(), store.settings(), navFor(c)]);
    return reply(c, await flow.addLearners(io, f, { actor: actor(c), all, groups, s, nav, navAfter: () => navFor(c) }));
  });

  app.get("/edit/learners/:user", (c) =>
    found(c, store.learner(c.req.param("user")), notFoundLearner, async (r) => {
      const [courses, allCourses, groups, work, changes, s, nav] = await Promise.all([
        store.learnerCourses(r.user_id),
        store.courses(true),
        store.groups(),
        store.submissionsByUser(r.user_id),
        store.auditFor(r.user_id),
        store.settings(),
        navFor(c),
      ]);
      return reply(c, flow.learnerAnswer({ today: new Date(), r, courses, allCourses, groups, work, changes, nav, flash: flash(c), s, err: c.req.query("err") }));
    }),
  );

  app.post("/edit/learners/:user/enrol", onPerson(async (c, p) => reply(c, await flow.enrol(io, p, await courseOf(p.f.course)))));
  app.post("/edit/learners/:user/unenrol", onPerson(async (c, p) => reply(c, await flow.unenrol(io, p, await courseOf(p.f.course)))));
  app.post("/edit/learners/:user/group", onPerson(async (c, p) => reply(c, await flow.changeGroup(io, p))));
  app.post("/edit/learners/:user/resend", onPerson(async (c, p) => reply(c, await flow.resend(io, p))));

  app.post("/edit/learners/:user/remove", changeStatus("removed", "removed"));
  app.post("/edit/learners/:user/restore", changeStatus("active", "restored"));

  app.post("/edit/learners/:user/reset", onPerson(async (c, p) => reply(c, await flow.resetCourse(io, p, await courseOf(p.f.course)))));
  app.post("/edit/learners/:user/complete", onPerson(async (c, p) => reply(c, await flow.completeFor(io, p, await courseOf(p.f.course)))));
  app.post("/edit/learners/:user/revoke", onPerson(async (c, p) => reply(c, await flow.revoke(io, p))));

  app.get("/edit/groups", async (c) =>
    render(c, "Groups", groupsPage(await store.groups(), await navFor(c), flash(c), flow.groupsError(c.req.query("err"))), { nav: "edit" }),
  );

  app.post("/edit/groups", async (c) => reply(c, await flow.createGroup(io, await c.req.parseBody(), actor(c))));

  app.get(
    "/edit/groups/:id",
    onGroup(async (c, g) => {
      const [members, courses, s, nav] = await Promise.all([store.groupMembers(g.id), store.courses(true), store.settings(), navFor(c)]);
      return reply(c, flow.groupAnswer({ g, members, courses, s, nav, flash: flash(c), err: c.req.query("err") }));
    }),
  );

  app.post("/edit/groups/:id", onGroup(async (c, g) => reply(c, await flow.renameGroup(io, g, await c.req.parseBody(), actor(c)))));

  app.post(
    "/edit/groups/:id/delete",
    onGroup(async (c, g) => {
      await store.deleteGroup(g.id);
      await store.audit(actor(c), "Deleted a group", "", { group: g.name });
      return reply(c, to("/edit/groups?ok=deleted"));
    }),
  );

  app.post(
    "/edit/groups/:id/enrol",
    onGroup(async (c, g) => {
      const f = await c.req.parseBody();
      return reply(c, await flow.giveGroupCourse(io, g, await courseOf(f.course), f, actor(c)));
    }),
  );

  app.post(
    "/edit/groups/:id/unenrol",
    onGroup(async (c, g) => reply(c, await flow.takeGroupCourse(io, g, await courseOf((await c.req.parseBody()).course), actor(c)))),
  );

  app.get("/edit/marking", async (c) => {
    const { which, status } = markingTab(c.req.query("show"));
    const [items, nav] = await Promise.all([store.markingQueue(status), navFor(c)]);
    return render(c, "To mark", markingPage(items, which, nav.toMark, nav), { nav: "edit" });
  });

  app.get(
    "/edit/marking/:id",
    onWork(async (c, w) => {
      const all = await store.submissionsFor(w.user_id, w.lesson_id);
      return reply(c, flow.submissionAnswer({ w, all, nav: await navFor(c), flash: flash(c), err: c.req.query("err") }));
    }),
  );

  app.post("/edit/marking/:id", onWork(async (c, w) => reply(c, await flow.mark(io, w, await c.req.parseBody(), actor(c)))));

  app.get("/edit/log", async (c) => {
    const before = flow.logBefore(c.req.query("before"));
    return render(c, "Change log", logPage(await store.auditLog(before), await navFor(c)), { nav: "edit" });
  });

  app.get("/edit/export/progress.csv", async (c) => {
    const rows = await store.progressExport();
    await store.audit(actor(c), "Exported progress", "", { rows: String(rows.length) });
    const file = flow.progressFile(rows, new Date());
    return c.body(file.body, 200, file.headers);
  });
};
