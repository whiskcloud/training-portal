//purity:shell
import { randomUUID } from "node:crypto";
import { deliveryError, pendingDelivery, skippedNote, unsentEmail } from "./delivery-rules.js";
import { deliver, mailIsOn, type Mail } from "./mail.js";
import { webhookSignature, type WebhookEvent } from "./model.js";
import { courseRefAt, type Ref } from "./refs.js";
import * as store from "./store.js";
import { postJson } from "./outbound.js";
import { currentMode, devStub, enqueue, isPreview, log, queueAvailable } from "./whisk.js";

export { learnerRef, lessonRef } from "./refs.js";
export type { Ref } from "./refs.js";

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");

const dispatch = async (name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<void>) => {
  const inline = () => void run().catch((err) => log.warn({ err: String(err), name }, "background work failed"));
  const runHere = !queueAvailable() || isPreview();
  if (runHere) return inline();
  try {
    await enqueue(name, data, dedupe);
  } catch (err) {
    log.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  }
};

export const email = async (kind: string, message: Mail | Promise<Mail>) => {
  try {
    const m = await message;
    const id = await store.queueEmail({ kind, ...m });
    const held = currentMode().hold;
    if (held) return void (await store.markEmail(id, "demo", heldEmail));
    const on = mailIsOn(await store.settings());
    if (!on) return void (await store.markEmail(id, "skipped", "Email is off."));
    await dispatch("email.send", { email_id: id }, `email-${id}`, async () => void (await sendEmailNow(id)));
  } catch (err) {
    log.error({ err: String(err), kind }, "could not queue an email");
  }
};

const heldEmail = "Demo: recorded, not sent.";

export const sendEmailNow = async (id: number, last = true): Promise<"sent" | "skipped" | "demo" | undefined> => {
  const e = unsentEmail(await store.emailById(id));
  if (!e) return;
  const held = currentMode().hold;
  if (held) {
    await store.markEmail(id, "demo", heldEmail);
    return "demo";
  }
  try {
    const result = await deliver(await store.settings(), { to: e.to_email, subject: e.subject, html: e.html, text: e.text });
    await store.markEmail(id, result, skippedNote(result));
    return result;
  } catch (err) {
    if (last) await store.markEmail(id, "failed", String((err as Error).message ?? err));
    throw err;
  }
};

export const courseRef = (c: { id: number; slug: string; title: string }): Ref => courseRefAt(baseUrl(), c);

export const emit = async (event: WebhookEvent | "ping", data: Ref, only?: number) => {
  try {
    const hooks = only ? [await store.webhookById(only)].filter((h) => h !== undefined) : await store.hooksFor(event);
    if (!hooks.length) return;
    const payload = { id: `evt_${randomUUID()}`, type: event, created_at: new Date().toISOString(), data };
    for (const h of hooks) {
      const id = await store.recordDelivery(h.id, event, payload);
      const held = currentMode().hold;
      if (held) {
        await store.holdDelivery(id);
        continue;
      }
      await dispatch("webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(id));
    }
  } catch (err) {
    log.error({ err: String(err), event }, "could not queue a webhook");
  }
};

const attempt = async (d: store.Delivery & { url: string; secret: string }, id: number): Promise<{ status: number | null; error: string }> => {
  const body = JSON.stringify(d.payload);
  const t = Math.floor(Date.now() / 1000);
  try {
    const headers = {
      "content-type": "application/json",
      "user-agent": "training-portal-webhooks/1",
      "webhook-id": String((d.payload as { id?: string }).id ?? id),
      "webhook-event": d.event,
      "webhook-signature": webhookSignature(d.secret, t, body),
    };
    const res = await postJson(d.url, headers, body, 10_000, devStub());
    return { status: res.status, error: res.ok ? "" : `The receiver answered ${res.status}.` };
  } catch (err) {
    return { status: null, error: deliveryError(err as Error) };
  }
};

export const deliverWebhookNow = async (id: number) => {
  const d = pendingDelivery(await store.deliveryById(id));
  if (!d) return;
  const held = currentMode().hold;
  if (held) return void (await store.holdDelivery(id));
  const { status, error } = await attempt(d, id);
  await store.deliveryAttempt(id, status, error);
  if (error) throw new Error(error);
};
