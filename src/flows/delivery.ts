import { deliveryError, pendingDelivery, skippedNote, unsentEmail } from "../delivery-rules.js";
import { inTurn } from "../in-turn.js";
import type { Mail } from "../mail.js";
import { mailOn, webhookSignature, type WebhookEvent } from "../model.js";
import type { PostResult } from "../outbound.js";
import type { Ref } from "../refs.js";
import type * as store from "../store.js";

type Stored = "deliveryAttempt" | "deliveryById" | "emailById" | "holdDelivery" | "hooksFor" | "markEmail" | "queueEmail" | "recordDelivery" | "settings" | "webhookById";

export type DeliveryIo = Pick<typeof store, Stored> & {
  held: () => boolean;
  queueAvailable: () => boolean;
  isPreview: () => boolean;
  enqueue: (name: string, data: unknown, dedupe: string) => Promise<void>;
  deliver: (s: store.Settings, m: Mail) => Promise<"sent" | "skipped">;
  post: (url: string, headers: Record<string, string>, body: string, timeoutMs: number) => Promise<PostResult>;
  newId: () => string;
  now: () => Date;
  warn: (detail: object, message: string) => void;
  error: (detail: object, message: string) => void;
};

const nothing = () => Promise.resolve();

const heldEmail = "Demo: recorded, not sent.";

const dispatch = (io: DeliveryIo, name: string, data: Record<string, unknown>, dedupe: string, run: () => Promise<unknown>): Promise<void> => {
  const inline = () => {
    void run().catch((err: unknown) => io.warn({ err: String(err), name }, "background work failed"));
  };
  if (!io.queueAvailable() || io.isPreview()) return Promise.resolve(inline());
  return io.enqueue(name, data, dedupe).catch((err: unknown) => {
    io.warn({ err: String(err), name }, "queue refused the event; running it now");
    inline();
  });
};

export const sendEmailNow = (io: DeliveryIo, id: number, last = true): Promise<"sent" | "skipped" | "demo" | undefined> =>
  io.emailById(id).then((stored) => {
    const e = unsentEmail(stored);
    if (!e) return undefined;
    if (io.held()) return io.markEmail(id, "demo", heldEmail).then(() => "demo" as const);
    return io
      .settings()
      .then((s) => io.deliver(s, { to: e.to_email, subject: e.subject, html: e.html, text: e.text }))
      .then((result) => io.markEmail(id, result, skippedNote(result)).then(() => result))
      .catch((err: unknown) =>
        (last ? io.markEmail(id, "failed", String((err as Error).message ?? err)) : nothing()).then(() => Promise.reject(err)),
      );
  });

const sendQueued = (io: DeliveryIo, id: number) => {
  if (io.held()) return io.markEmail(id, "demo", heldEmail).then(nothing);
  return io.settings().then((s) => {
    if (!mailOn(s)) return io.markEmail(id, "skipped", "Email is off.").then(nothing);
    return dispatch(io, "email.send", { email_id: id }, `email-${id}`, () => sendEmailNow(io, id));
  });
};

export const email = (io: DeliveryIo, kind: string, message: Mail | Promise<Mail>): Promise<void> =>
  Promise.resolve(message)
    .then((m) => io.queueEmail({ kind, ...m }))
    .then((id) => sendQueued(io, id))
    .catch((err: unknown) => io.error({ err: String(err), kind }, "could not queue an email"));

const attempt = (io: DeliveryIo, d: store.Delivery & { url: string; secret: string }, id: number): Promise<{ status: number | null; error: string }> => {
  const body = JSON.stringify(d.payload);
  const t = Math.floor(io.now().getTime() / 1000);
  return nothing()
    .then(() => {
      const headers = {
        "content-type": "application/json",
        "user-agent": "training-portal-webhooks/1",
        "webhook-id": String((d.payload as { id?: string }).id ?? id),
        "webhook-event": d.event,
        "webhook-signature": webhookSignature(d.secret, t, body),
      };
      return io.post(d.url, headers, body, 10_000);
    })
    .then((res) => ({ status: res.status, error: res.ok ? "" : `The receiver answered ${res.status}.` }))
    .catch((err: unknown) => ({ status: null, error: deliveryError(err as Error) }));
};

export const deliverWebhookNow = (io: DeliveryIo, id: number): Promise<void> =>
  io.deliveryById(id).then((stored) => {
    const d = pendingDelivery(stored);
    if (!d) return undefined;
    if (io.held()) return io.holdDelivery(id).then(nothing);
    return attempt(io, d, id).then(({ status, error }) =>
      io.deliveryAttempt(id, status, error).then(() => (error ? Promise.reject(new Error(error)) : undefined)),
    );
  });

const hooksWanted = (io: DeliveryIo, event: WebhookEvent | "ping", only: number | undefined) =>
  only ? io.webhookById(only).then((h) => [h].filter((x) => x !== undefined)) : io.hooksFor(event);

const sendHook = (io: DeliveryIo, hookId: number, event: string, payload: unknown) =>
  io.recordDelivery(hookId, event, payload).then((id) => {
    if (io.held()) return io.holdDelivery(id).then(nothing);
    return dispatch(io, "webhook.deliver", { delivery_id: id }, `delivery-${id}`, () => deliverWebhookNow(io, id));
  });

export const emit = (io: DeliveryIo, event: WebhookEvent | "ping", data: Ref, only?: number): Promise<void> =>
  hooksWanted(io, event, only)
    .then((hooks) => {
      if (!hooks.length) return undefined;
      const payload = { id: `evt_${io.newId()}`, type: event, created_at: io.now().toISOString(), data };
      return inTurn(hooks, (h) => sendHook(io, h.id, event, payload)).then(nothing);
    })
    .catch((err: unknown) => io.error({ err: String(err), event }, "could not queue a webhook"));
