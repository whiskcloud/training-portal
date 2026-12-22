//purity:shell
import { Hono, type Context } from "hono";
import { groupJson, progressJson } from "./api-shapes.js";
import { baseUrl } from "./events.js";
import * as flow from "./flows/api.js";
import { keyFrom } from "./model.js";
import { enrolPerson, invitePeople, setStatus, unenrolPerson } from "./people.js";
import * as store from "./store.js";
import { reply } from "./web.js";
import { currentMode } from "./whisk.js";

type Env = { Variables: { key: store.ApiKey } };
export const api = new Hono<Env>();

const io: flow.ApiIo = {
  ...store,
  coursesNamed: (wanted) => Promise.all(wanted.map((v) => flow.courseNamed(store, v))),
  invitePeople,
  setStatus,
  enrolPerson,
  unenrolPerson,
  refusal: (method, path) => currentMode().refuse(method, path),
  baseUrl,
};

api.use("*", async (c, next) => {
  const raw = keyFrom((n) => c.req.header(n), c.req.query("token"));
  const key = raw ? await store.keyFor(raw) : undefined;
  const refusal = flow.keyRefusal(key, c.req.method);
  if (refusal) return reply(c, refusal);
  c.set("key", key!);
  await next();
});

const actor = (c: Context<Env>) => flow.actorOf(c.get("key"));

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
  const outlines = await Promise.all(list.map((co) => store.courseOutline(co.id)));
  return reply(c, flow.coursesAnswer(baseUrl(), list, outlines));
});

api.get("/learners", async (c) => reply(c, await flow.findLearners(io, (name) => c.req.query(name))));
api.post("/learners", async (c) => reply(c, await flow.createLearner(io, () => body(c), actor(c))));
api.get("/learners/:id", async (c) => reply(c, await flow.showLearner(io, c.req.param("id"))));
api.patch("/learners/:id", async (c) => reply(c, await flow.patchLearner(io, c.req.param("id"), () => body(c), actor(c))));
api.post("/learners/:id/courses", async (c) => reply(c, await flow.enrolLearner(io, c.req.param("id"), () => body(c), actor(c))));
api.delete("/learners/:id/courses/:course", async (c) => reply(c, await flow.dropCourse(io, c.req.param("id"), c.req.param("course"), actor(c))));

api.get("/groups", async (c) => c.json({ groups: (await store.groups()).map(groupJson) }));

api.get("/certificates", async (c) => {
  const base = process.env.WHISK_PUBLIC_URL ?? new URL(c.req.url).origin;
  return reply(c, await flow.certificatesSince(io, c.req.query("since"), base));
});

api.get("/progress", async (c) => c.json({ progress: (await store.progressExport()).map(progressJson) }));

api.notFound((c) => reply(c, flow.fail(404, "NOT_FOUND", "There is no such API endpoint.", "GET /api/v1 lists the endpoints.")));
