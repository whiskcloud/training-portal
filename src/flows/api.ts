import {
  certificateJson,
  courseKey,
  isReadOnlyViolation,
  learnerCourseJson,
  learnerJson,
  readDue,
  readLearnerPatch,
  readNewLearner,
  readSince,
  statusChange,
  unmatched,
  type Problem,
} from "../api-shapes.js";
import { courseMinutes, flatLessons, type Course, type ModuleOutline } from "../model.js";
import { createdStatus, inviteFailure } from "../people-rules.js";
import { courseRefAt } from "../refs.js";
import type * as store from "../store.js";
import { empty, json, type Answer } from "./answer.js";
import type { InviteOptions, InviteResult } from "./enrolment.js";

type Stored = "allCertificates" | "audit" | "courseById" | "courseBySlug" | "groupByName" | "groups" | "learner" | "learnerByEmail" | "learnerCourses" | "learners" | "setLearnerGroup";

export type ApiIo = Pick<typeof store, Stored> & {
  coursesNamed: (wanted: unknown[]) => Promise<(Course | undefined)[]>;
  invitePeople: (rows: { email: string; name: string; group: string }[], opts: InviteOptions) => Promise<InviteResult[]>;
  setStatus: (userId: string, status: "active" | "removed", actor: string) => Promise<unknown>;
  enrolPerson: (userId: string, course: Course, due: string | null, actor: string, notify: boolean) => Promise<unknown>;
  unenrolPerson: (userId: string, course: Course, actor: string) => Promise<unknown>;
  refusal: (method: string, path: string) => object | undefined;
  baseUrl: () => string;
};

type Body = Record<string, unknown> | undefined;

export const fail = (status: 400 | 401 | 403 | 404 | 502, code: string, message: string, fix: string): Answer => json({ error: { code, message, fix } }, status);
const invalid = (p: Problem) => fail(400, p.code, p.message, p.fix);
const noLearner = () => fail(404, "LEARNER_NOT_FOUND", "No learner has that id.", "GET /api/v1/learners?email= finds a learner's id.");
const noCourse = (message: string) => fail(404, "COURSE_NOT_FOUND", message, "GET /api/v1/courses lists each course's id and slug.");

export const keyRefusal = (key: store.ApiKey | undefined, method: string): Answer | undefined => {
  if (!key)
    return fail(401, "API_KEY_INVALID", "No valid API key was sent.", "Send Authorization: Bearer <key> (or X-Api-Key, Basic auth with the key as the user name, or ?token=). An admin makes keys in Edit > Settings > API and webhooks.");
  return isReadOnlyViolation(method, key.scope) ? fail(403, "API_KEY_READ_ONLY", "This key can only read.", "Make a key with write access in Edit > Settings > API and webhooks.") : undefined;
};

export const actorOf = (key: store.ApiKey) => `API key "${key.label}"`;

export const courseNamed = (io: Pick<ApiIo, "courseById" | "courseBySlug">, v: unknown): Promise<Course | undefined> => {
  const key = courseKey(v);
  if (!key) return Promise.resolve(undefined);
  return "id" in key ? io.courseById(key.id) : io.courseBySlug(key.slug, true);
};

export const coursesAnswer = (base: string, list: readonly Course[], outlines: ModuleOutline[][]) =>
  json({
    courses: list.map((co, i) => ({
      ...courseRefAt(base, co),
      summary: co.summary,
      published: co.published,
      access: co.access,
      lessons: flatLessons(outlines[i]).length,
      minutes: courseMinutes(outlines[i]),
    })),
  });

export const findLearners = (io: ApiIo, query: (name: string) => string | undefined): Promise<Answer> => {
  const email = query("email");
  if (email) return io.learnerByEmail(email).then((l) => json({ learners: l ? [learnerJson(l)] : [] }));
  const groupName = query("group");
  const named = groupName ? io.groups().then((all) => all.find((g) => g.name === groupName)) : Promise.resolve(undefined);
  return named.then((group) => {
    if (groupName && !group) return json({ learners: [] });
    const status = query("status");
    return io.learners({ group: group?.id, status: status || undefined }).then((rows) => json({ learners: rows.map(learnerJson) }));
  });
};

export const createLearner = (io: ApiIo, body: () => Promise<Body>, actor: string): Promise<Answer> => {
  const off = io.refusal("POST", "/customers");
  if (off) return Promise.resolve(json({ error: off }, 403));
  return body().then((b) => {
    const read = readNewLearner(b);
    if (!read.ok) return invalid(read.problem);
    const { invite, due, wanted } = read.value;
    return io.coursesNamed(wanted).then((courses) => {
      const missing = unmatched(wanted, courses);
      if (missing.length) return noCourse(`No course matches ${missing.join(", ")}.`);
      return io.invitePeople([invite], { courses: courses as Course[], due, groupId: null, sendEmail: b?.send_email !== false, actor }).then(([r]) => {
        const failure = inviteFailure(r);
        if (failure) return fail(502, "INVITE_FAILED", failure.message, "Try again in a minute.");
        return io.learner(r.user_id!).then((l) => json({ learner: learnerJson(l!), invite_url: r.link, emailed: r.emailed, created: r.outcome === "added" }, createdStatus(r)));
      });
    });
  });
};

export const showLearner = (io: ApiIo, id: string): Promise<Answer> =>
  io.learner(id).then((l) => {
    if (!l) return noLearner();
    return io.learnerCourses(l.user_id).then((courses) => json({ learner: learnerJson(l), courses: courses.map(learnerCourseJson) }));
  });

const moveGroup = (io: ApiIo, userId: string, group: { name: string | null; shown: string }, actor: string) =>
  (group.name ? io.groupByName(group.name) : Promise.resolve(null))
    .then((groupId) => io.setLearnerGroup(userId, groupId))
    .then(() => io.audit(actor, "Changed group", userId, { group: group.shown }));

export const patchLearner = (io: ApiIo, id: string, body: () => Promise<Body>, actor: string): Promise<Answer> =>
  io.learner(id).then((l) => {
    if (!l) return noLearner();
    return body().then((b) => {
      const read = readLearnerPatch(b ?? {});
      if (!read.ok) return invalid(read.problem);
      const { group } = read.value;
      const status = statusChange(read.value.status, l.status);
      return (status ? io.setStatus(l.user_id, status, actor) : Promise.resolve())
        .then(() => (group ? moveGroup(io, l.user_id, group, actor) : undefined))
        .then(() => io.learner(l.user_id))
        .then((after) => json({ learner: learnerJson(after!) }));
    });
  });

export const enrolLearner = (io: ApiIo, id: string, body: () => Promise<Body>, actor: string): Promise<Answer> =>
  io.learner(id).then((l) => {
    if (!l) return noLearner();
    return body().then((sent) => {
      const b = sent ?? {};
      return courseNamed(io, b.course).then((course) => {
        if (!course) return noCourse("No course matches that id or slug.");
        const read = readDue(b);
        if (!read.ok) return invalid(read.problem);
        const due = read.value;
        return io
          .enrolPerson(l.user_id, course, due, actor, b.send_email !== false)
          .then(() => json({ enrolled: { learner: l.user_id, course: courseRefAt(io.baseUrl(), course), due_on: due } }, 201));
      });
    });
  });

export const dropCourse = (io: ApiIo, id: string, wanted: string, actor: string): Promise<Answer> =>
  io.learner(id).then((l) =>
    courseNamed(io, wanted).then((course) => {
      if (!l || !course) return fail(404, "NOT_FOUND", "No such learner or course.", "Check the learner id and the course id or slug.");
      return io.unenrolPerson(l.user_id, course, actor).then(() => empty);
    }),
  );

export const certificatesSince = (io: ApiIo, asked: string | undefined, base: string): Promise<Answer> => {
  const since = readSince(asked);
  if (!since.ok) return Promise.resolve(invalid(since.problem));
  return io.allCertificates(since.value).then((rows) => json({ certificates: rows.map((x) => certificateJson(x, base)) }));
};
