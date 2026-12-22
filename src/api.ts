//purity:shell
import { Hono, type Context } from "hono";
import {
  certificateJson,
  courseKey,
  groupJson,
  isReadOnlyViolation,
  learnerCourseJson,
  learnerJson,
  progressJson,
  readDue,
  readLearnerPatch,
  readNewLearner,
  readSince,
  statusChange,
  unmatched,
} from "./api-shapes.js";
import { courseRef } from "./events.js";
import { courseMinutes, flatLessons, keyFrom, type Course } from "./model.js";
import { createdStatus, inviteFailure } from "./people-rules.js";
import { enrolPerson, invitePeople, setStatus, unenrolPerson } from "./people.js";
import * as store from "./store.js";
import { currentMode } from "./whisk.js";

type Env = { Variables: { key: store.ApiKey } };
export const api = new Hono<Env>();

const fail = (c: Context, status: 400 | 401 | 403 | 404 | 502, code: string, message: string, fix: string) => c.json({ error: { code, message, fix } }, status);

api.use("*", async (c, next) => {
  const raw = keyFrom((n) => c.req.header(n), c.req.query("token"));
  const key = raw ? await store.keyFor(raw) : undefined;
  if (!key) return fail(c, 401, "API_KEY_INVALID", "No valid API key was sent.", "Send Authorization: Bearer <key> (or X-Api-Key, Basic auth with the key as the user name, or ?token=). An admin makes keys in Edit > Settings > API and webhooks.");
  const readOnly = isReadOnlyViolation(c.req.method, key.scope);
  if (readOnly)
    return fail(c, 403, "API_KEY_READ_ONLY", "This key can only read.", "Make a key with write access in Edit > Settings > API and webhooks.");
  c.set("key", key);
  await next();
});

const actor = (c: Context<Env>) => `API key "${c.get("key").label}"`;

const courseFrom = async (v: unknown): Promise<Course | undefined> => {
  const key = courseKey(v);
  if (!key) return undefined;
  const numbered = "id" in key;
  return numbered ? store.courseById(key.id) : store.courseBySlug(key.slug, true);
};

const body = async (c: Context) => (await c.req.json().catch(() => undefined)) as Record<string, unknown> | undefined;

api.get("/", (c) =>
  c.json({
    endpoints: [
      "GET /api/v1/courses",
      "GET /api/v1/learners?email=&group=&status=",
      "POST /api/v1/learners {email, name?, group?, courses?: [id or slug], due_on?: YYYY-MM-DD, send_email?: true}",
      "GET /api/v1/learners/:id",
      "PATCH /api/v1/learners/:id {status?: active | removed, group?: name | null}",
      "POST /api/v1/learners/:id/courses {course: id or slug, due_on?, send_email?: true}",
      "DELETE /api/v1/learners/:id/courses/:course",
      "GET /api/v1/groups",
      "GET /api/v1/certificates?since=ISO-date",
      "GET /api/v1/progress",
    ],
  }),
);

api.get("/courses", async (c) => {
  const list = await store.courses(true);
  return c.json({
    courses: await Promise.all(
      list.map(async (co) => {
        const o = await store.courseOutline(co.id);
        return { ...courseRef(co), summary: co.summary, published: co.published, access: co.access, lessons: flatLessons(o).length, minutes: courseMinutes(o) };
      }),
    ),
  });
});

api.get("/learners", async (c) => {
  const email = c.req.query("email");
  if (email) {
    const l = await store.learnerByEmail(email);
    return c.json({ learners: l ? [learnerJson(l)] : [] });
  }
  const groupName = c.req.query("group");
  const group = groupName ? (await store.groups()).find((g) => g.name === groupName) : undefined;
  if (groupName && !group) return c.json({ learners: [] });
  const status = c.req.query("status");
  return c.json({ learners: (await store.learners({ group: group?.id, status: status || undefined })).map(learnerJson) });
});

api.post("/learners", async (c) => {
  const off = currentMode().refuse("POST", "/customers");
  if (off) return c.json({ error: off }, 403);
  const b = await body(c);
  const read = readNewLearner(b);
  if (!read.ok) return fail(c, 400, read.problem.code, read.problem.message, read.problem.fix);
  const { invite, due, wanted } = read.value;
  const courses = await Promise.all(wanted.map(courseFrom));
  const missing = unmatched(wanted, courses);
  if (missing.length) return fail(c, 404, "COURSE_NOT_FOUND", `No course matches ${missing.join(", ")}.`, "GET /api/v1/courses lists each course's id and slug.");
  const [r] = await invitePeople([invite], { courses: courses as Course[], due, groupId: null, sendEmail: b?.send_email !== false, actor: actor(c) });
  const failure = inviteFailure(r);
  if (failure) return fail(c, 502, "INVITE_FAILED", failure.message, "Try again in a minute.");
  const l = (await store.learner(r.user_id!))!;
  const status = createdStatus(r);
  const created = r.outcome === "added";
  return c.json({ learner: learnerJson(l), invite_url: r.link, emailed: r.emailed, created }, status);
});

api.get("/learners/:id", async (c) => {
  const l = await store.learner(c.req.param("id"));
  if (!l) return fail(c, 404, "LEARNER_NOT_FOUND", "No learner has that id.", "GET /api/v1/learners?email= finds a learner's id.");
  const courses = await store.learnerCourses(l.user_id);
  return c.json({ learner: learnerJson(l), courses: courses.map(learnerCourseJson) });
});

api.patch("/learners/:id", async (c) => {
  const l = await store.learner(c.req.param("id"));
  if (!l) return fail(c, 404, "LEARNER_NOT_FOUND", "No learner has that id.", "GET /api/v1/learners?email= finds a learner's id.");
  const read = readLearnerPatch((await body(c)) ?? {});
  if (!read.ok) return fail(c, 400, read.problem.code, read.problem.message, read.problem.fix);
  const { group } = read.value;
  const status = statusChange(read.value.status, l.status);
  if (status) await setStatus(l.user_id, status, actor(c));
  if (group) {
    const groupId = group.name ? await store.groupByName(group.name) : null;
    await store.setLearnerGroup(l.user_id, groupId);
    await store.audit(actor(c), "Changed group", l.user_id, { group: group.shown });
  }
  return c.json({ learner: learnerJson((await store.learner(l.user_id))!) });
});

api.post("/learners/:id/courses", async (c) => {
  const l = await store.learner(c.req.param("id"));
  if (!l) return fail(c, 404, "LEARNER_NOT_FOUND", "No learner has that id.", "GET /api/v1/learners?email= finds a learner's id.");
  const b = (await body(c)) ?? {};
  const course = await courseFrom(b.course);
  if (!course) return fail(c, 404, "COURSE_NOT_FOUND", "No course matches that id or slug.", "GET /api/v1/courses lists each course's id and slug.");
  const read = readDue(b);
  if (!read.ok) return fail(c, 400, read.problem.code, read.problem.message, read.problem.fix);
  const due = read.value;
  await enrolPerson(l.user_id, course, due, actor(c), b.send_email !== false);
  return c.json({ enrolled: { learner: l.user_id, course: courseRef(course), due_on: due } }, 201);
});

api.delete("/learners/:id/courses/:course", async (c) => {
  const l = await store.learner(c.req.param("id"));
  const course = await courseFrom(c.req.param("course"));
  if (!l || !course) return fail(c, 404, "NOT_FOUND", "No such learner or course.", "Check the learner id and the course id or slug.");
  await unenrolPerson(l.user_id, course, actor(c));
  return c.body(null, 204);
});

api.get("/groups", async (c) => c.json({ groups: (await store.groups()).map(groupJson) }));

api.get("/certificates", async (c) => {
  const since = readSince(c.req.query("since"));
  if (!since.ok) return fail(c, 400, since.problem.code, since.problem.message, since.problem.fix);
  const base = process.env.WHISK_PUBLIC_URL ?? new URL(c.req.url).origin;
  return c.json({ certificates: (await store.allCertificates(since.value)).map((x) => certificateJson(x, base)) });
});

api.get("/progress", async (c) => c.json({ progress: (await store.progressExport()).map(progressJson) }));

api.notFound((c) => fail(c, 404, "NOT_FOUND", "There is no such API endpoint.", "GET /api/v1 lists the endpoints."));
