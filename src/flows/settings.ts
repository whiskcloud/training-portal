import { testEmail } from "../emails.js";
import { keyScope, readHook, readLook, readMail, testOutcome } from "../forms.js";
import type { Mail } from "../mail.js";
import { isEmail } from "../model.js";
import { text } from "../params.js";
import type * as store from "../store.js";
import type { Nav } from "../views/nav.js";
import { apiPage, settingsPage, webhookPage } from "../views/admin.js";
import { page, to, type Answer } from "./answer.js";

type Stored = "saveLook" | "saveMail" | "audit" | "settings" | "queueEmail" | "createKey" | "createWebhook" | "updateWebhook";

export type SettingsIo = Pick<typeof store, Stored> & {
  sendEmailNow: (id: number) => Promise<string | undefined>;
};

type Form = Record<string, unknown>;

const errors: Record<string, string> = {
  color: "Pick a color.",
  from: "The from address is not an email address.",
  notify: "The trainers' address is not an email address.",
  test: "The test email failed. The reason is in the list below.",
  url: "Use an https address on the public internet.",
  events: "Pick at least one event.",
  label: "Give the key a name.",
};

type Shown = { nav: Nav; flash: string | undefined; err: string | undefined; locked: string | undefined };

export const settingsAnswer = (p: Shown & { s: store.Settings; emails: store.Email[]; me: string | undefined }) =>
  page("Settings", settingsPage(p.s, p.emails, p.nav, p.me ?? "", p.flash, errors[p.err ?? ""], p.locked), { nav: "edit" });

export const apiAnswer = (
  p: Shown & { keys: store.ApiKey[]; hooks: store.Webhook[]; deliveries: store.Delivery[][]; base: string; newKey: string | undefined; keysNote: string | undefined },
) => {
  const hooks = p.hooks.map((h, i) => ({ ...h, failing: p.deliveries[i].filter((d) => d.status === "failed").length }));
  return page("API and webhooks", apiPage(p.keys, hooks, p.base, p.nav, p.newKey, p.flash, errors[p.err ?? ""], p.locked, p.keysNote), { nav: "edit" });
};

export const webhookAnswer = (p: Shown & { h: store.Webhook; deliveries: store.Delivery[] }) =>
  page("Webhook", webhookPage(p.h, p.deliveries, p.nav, p.flash, errors[p.err ?? ""], p.locked), { nav: "edit" });

export const saveLook = (io: SettingsIo, f: Form, actor: string): Promise<Answer> => {
  const look = readLook(f);
  if (!look) return Promise.resolve(to("/edit/settings?err=color"));
  return io
    .saveLook(look)
    .then(() => io.audit(actor, "Changed the portal's look"))
    .then(() => to("/edit/settings?ok=saved"));
};

export const saveMail = (io: SettingsIo, f: Form, actor: string): Promise<Answer> => {
  const { problem, mail } = readMail(f);
  if (problem) return Promise.resolve(to(`/edit/settings?err=${problem}#email`));
  return io
    .saveMail(mail)
    .then(() => io.audit(actor, "Changed email settings", "", { mode: mail.mail_mode }))
    .then(() => to("/edit/settings?ok=saved#email"));
};

const queueTest = (io: SettingsIo, m: Mail) => io.queueEmail({ kind: "test", ...m });

export const sendTest = (io: SettingsIo, f: Form, me: string | undefined): Promise<Answer> => {
  const address = text(f.to, 200) || me || "";
  if (!isEmail(address)) return Promise.resolve(to("/edit/settings?err=from#email"));
  return io
    .settings()
    .then((s) => testEmail(s, address))
    .then((m) => queueTest(io, m))
    .then((id) =>
      io
        .sendEmailNow(id)
        .then((result) => to(`/edit/settings?ok=${testOutcome(result)}#email`))
        .catch(() => to("/edit/settings?err=test#email")),
    );
};

export const makeKey = (io: SettingsIo, f: Form, actor: string, shown: (key: string) => Promise<Answer>): Promise<Answer> => {
  const label = text(f.label, 80);
  if (!label) return Promise.resolve(to("/edit/settings/api?err=label"));
  const scope = keyScope(f.scope);
  return io.createKey(label, scope, actor).then((key) => io.audit(actor, "Made an API key", "", { name: label, access: scope }).then(() => shown(key)));
};

export const addWebhook = (io: SettingsIo, f: Form, allowLocal: boolean, actor: string): Promise<Answer> => {
  const h = readHook(f, allowLocal);
  if (h.problem) return Promise.resolve(to(`/edit/settings/api?err=${h.problem}`));
  return io
    .createWebhook(h.url, h.events, actor)
    .then((made) => io.audit(actor, "Added a webhook", "", { url: h.url }).then(() => to(`/edit/settings/api/webhooks/${made.id}?ok=created`)));
};

export const saveWebhook = (io: SettingsIo, old: store.Webhook, f: Form, allowLocal: boolean, actor: string): Promise<Answer> => {
  const h = readHook(f, allowLocal);
  if (h.problem) return Promise.resolve(to(`/edit/settings/api/webhooks/${old.id}?err=${h.problem}`));
  return io
    .updateWebhook(old.id, h.url, h.events, h.active)
    .then(() => io.audit(actor, "Changed a webhook", "", { url: h.url, on: h.active ? "yes" : "no" }))
    .then(() => to(`/edit/settings/api/webhooks/${old.id}?ok=saved`));
};
