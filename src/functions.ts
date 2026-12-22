//purity:shell
import { reminderEmail } from "./emails.js";
import { baseUrl, deliverWebhookNow, sendEmailNow, email } from "./events.js";
import { inTurn } from "./in-turn.js";
import { mailIsOn } from "./mail.js";
import { dueReminders, invitedLink } from "./people-rules.js";
import * as store from "./store.js";
import { inngest } from "./whisk.js";

type Failure = { event: { data: { event: { data: Record<string, unknown> } } }; error: Error };

export const sendEmail = inngest.createFunction(
  {
    id: "send-email",
    triggers: [{ event: "email.send" }],
    retries: 4,
    throttle: { limit: 60, period: "1m" },
    onFailure: async ({ event, error }: Failure) => {
      await store.markEmail(Number(event.data.event.data.email_id), "failed", error.message);
    },
  },
  async ({ event, step }) => step.run("send", () => sendEmailNow(Number(event.data.email_id), false)),
);

export const deliverWebhook = inngest.createFunction(
  {
    id: "deliver-webhook",
    triggers: [{ event: "webhook.deliver" }],
    retries: 8,
    concurrency: { limit: 5 },
    onFailure: async ({ event }: Failure) => {
      await store.deliveryFailed(Number(event.data.event.data.delivery_id));
    },
  },
  async ({ event, step }) => step.run("deliver", () => deliverWebhookNow(Number(event.data.delivery_id))),
);

export const reminders = inngest.createFunction({ id: "reminders", triggers: [{ cron: "0 9 * * *" }] }, async ({ step }) => {
  const due = await step.run("find-learners", async () => {
    const s = await store.settings();
    const on = mailIsOn(s);
    if (!s.reminders || !on) return [];
    const now = new Date();
    return dueReminders(await store.reminderCandidates(), now);
  });
  return step.run("send-reminders", async () => {
    const s = await store.settings();
    const byId = new Map((await store.reminderCandidates()).map((r) => [r.user_id, r]));
    const reminded = await inTurn(due, async (id) => {
      const r = byId.get(id);
      if (!r) return false;
      await store.markReminded(id);
      await email("reminder", reminderEmail(s, { to: r.email, name: r.name, link: invitedLink(r, `${baseUrl()}/me`), courses: r.courses }));
      return true;
    });
    return { sent: reminded.filter(Boolean).length };
  });
});

export const functions = [sendEmail, deliverWebhook, reminders];
