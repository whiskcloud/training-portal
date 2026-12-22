//purity:shell
import type { Context, Hono } from "hono";
import { baseUrl, emit, sendEmailNow } from "../events.js";
import { forbidUnless, notFound as missing, to, type Answer } from "../flows/answer.js";
import * as flow from "../flows/settings.js";
import { actorName } from "../params.js";
import * as store from "../store.js";
import { flash, found, idParam, navFor, reply, unless, who } from "../web.js";
import { canAdmin, currentMode, devStub } from "../whisk.js";

const io: flow.SettingsIo = { ...store, sendEmailNow };

const actor = (c: Context) => actorName(who(c));

export const settingsRoutes = (app: Hono) => {
  const adminsOnly = unless((c) => forbidUnless(canAdmin(who(c)), "Only admins can change settings", "Ask an owner of this business to add you to its training-admins group."));
  app.use("/edit/settings", adminsOnly);
  app.use("/edit/settings/*", adminsOnly);

  const shown = (c: Context, nav: Awaited<ReturnType<typeof navFor>>) => ({ nav, flash: flash(c), err: c.req.query("err"), locked: currentMode().locked });

  app.get("/edit/settings", async (c) => {
    const [s, emails, nav] = await Promise.all([store.settings(), store.recentEmails(), navFor(c)]);
    return reply(c, flow.settingsAnswer({ ...shown(c, nav), s, emails, me: who(c).email }));
  });

  app.post("/edit/settings/look", async (c) => reply(c, await flow.saveLook(io, await c.req.parseBody(), actor(c))));
  app.post("/edit/settings/email", async (c) => reply(c, await flow.saveMail(io, await c.req.parseBody(), actor(c))));
  app.post("/edit/settings/test-email", async (c) => reply(c, await flow.sendTest(io, await c.req.parseBody(), who(c).email)));

  const apiView = async (c: Context, newKey?: string): Promise<Answer> => {
    const [keys, hooks, nav] = await Promise.all([store.apiKeys(), store.webhooks(), navFor(c)]);
    const deliveries = await Promise.all(hooks.map((h) => store.recentDeliveries(h.id)));
    return flow.apiAnswer({ ...shown(c, nav), keys, hooks, deliveries, base: baseUrl(), newKey, keysNote: currentMode().keysNote });
  };

  app.get("/edit/settings/api", async (c) => reply(c, await apiView(c)));

  app.post("/edit/settings/api/keys", async (c) => reply(c, await flow.makeKey(io, await c.req.parseBody(), actor(c), (key) => apiView(c, key))));

  app.post("/edit/settings/api/keys/:id/revoke", async (c) => {
    await store.revokeKey(idParam(c));
    await store.audit(actor(c), "Turned off an API key", "", { key: String(idParam(c)) });
    return reply(c, to("/edit/settings/api?ok=key_off"));
  });

  const hookForm = (c: Context) => c.req.parseBody({ all: true });

  app.post("/edit/settings/api/webhooks", async (c) => reply(c, await flow.addWebhook(io, await hookForm(c), devStub(), actor(c))));

  const onHook = (otherwise: Answer, act: (c: Context, h: store.Webhook) => Promise<Response>) => (c: Context) =>
    found(c, store.webhookById(idParam(c)), otherwise, (h) => act(c, h));
  const noHook = missing("webhook");

  app.get(
    "/edit/settings/api/webhooks/:id",
    onHook(noHook, async (c, h) => {
      const [deliveries, nav] = await Promise.all([store.recentDeliveries(h.id), navFor(c)]);
      return reply(c, flow.webhookAnswer({ ...shown(c, nav), h, deliveries }));
    }),
  );

  app.post("/edit/settings/api/webhooks/:id", onHook(noHook, async (c, old) => reply(c, await flow.saveWebhook(io, old, await hookForm(c), devStub(), actor(c)))));

  app.post(
    "/edit/settings/api/webhooks/:id/test",
    onHook(noHook, async (c, h) => {
      await emit("ping", { message: "A test from your training portal." }, h.id);
      return reply(c, to(`/edit/settings/api/webhooks/${h.id}?ok=test_queued`));
    }),
  );

  const deleted = to("/edit/settings/api?ok=deleted");
  app.post(
    "/edit/settings/api/webhooks/:id/delete",
    onHook(deleted, async (c, h) => {
      await store.deleteWebhook(h.id);
      await store.audit(actor(c), "Deleted a webhook", "", { url: h.url });
      return reply(c, deleted);
    }),
  );
};
