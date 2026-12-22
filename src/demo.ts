//purity:shell
import type { Context, Hono } from "hono";
import { sql } from "./db.js";
import { demoMode, demoOn, isVisitor, leaveCookie, refusals, refusedPosts, startCookie, tablesToEmpty, wantsJson, type Refusal } from "./demo-rules.js";
import { sampleData } from "./seed.js";
import * as store from "./store.js";
import { landing, refusedPage } from "./views/demo.js";
import { render, who } from "./web.js";
import { inngest, log, setMode } from "./whisk.js";

export { asGuest, cookieName, cookieValue, demoMode, demoOn, guestId, leaveCookie, refusal, refusals, startCookie, tablesToEmpty } from "./demo-rules.js";

const refuse = async (c: Context, why: Refusal, as: "page" | "json", back: string): Promise<Response> => {
  const r = refusals[why];
  const json = wantsJson(as);
  if (json) return c.json({ error: `${r.message} ${r.fix}`, code: r.code, fix: r.fix }, 403);
  return render(c, "Not in the demo", refusedPage(r, back), { status: 403 });
};

export const reset = () =>
  sql.begin(async (tx) => {
    const found = await tx<{ tablename: string }[]>`select tablename from pg_tables where schemaname = current_schema()`;
    const tables = tablesToEmpty(found.map((r) => r.tablename));
    if (tables.length) await tx`truncate ${tx(tables)} restart identity cascade`;
    await tx`insert into settings (id) values (1) on conflict do nothing`;
    await sampleData(tx, true);
    return tables.length;
  });

const demoReset = inngest.createFunction({ id: "demo-reset", triggers: [{ cron: "TZ=America/New_York 0 3 * * *" }] }, async ({ step }) =>
  step.run("reset", async () => ({ emptied: await reset() })),
);

export const demo = (app: Hono, env: Readonly<Record<string, string | undefined>> = process.env) => {
  const on = demoOn(env);
  if (!on) return [];
  setMode(demoMode);

  app.post("/demo/start", (c) => {
    c.header("Set-Cookie", startCookie);
    return c.redirect("/edit", 303);
  });
  app.get("/demo/leave", (c) => {
    c.header("Set-Cookie", leaveCookie);
    return c.redirect("/", 303);
  });

  app.get("/", async (c, next) => {
    const visitor = isVisitor(who(c));
    if (!visitor) return next();
    return render(c, "Live demo", landing((await store.settings()).portal_name));
  });

  for (const r of refusedPosts) app.post(r.path, (c) => refuse(c, r.why, r.as, r.back));

  log.info("demo mode is on");
  return [demoReset];
};
