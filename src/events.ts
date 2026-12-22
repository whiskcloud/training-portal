//purity:shell
import { randomUUID } from "node:crypto";
import * as flow from "./flows/delivery.js";
import { deliver, type Mail } from "./mail.js";
import type { WebhookEvent } from "./model.js";
import { postJson } from "./outbound.js";
import { courseRefAt, type Ref } from "./refs.js";
import * as store from "./store.js";
import { currentMode, devStub, enqueue, isPreview, log, queueAvailable } from "./whisk.js";

export { learnerRef, lessonRef } from "./refs.js";
export type { Ref } from "./refs.js";

export const baseUrl = () => (process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`).replace(/\/$/, "");

const io: flow.DeliveryIo = {
  ...store,
  held: () => currentMode().hold,
  queueAvailable,
  isPreview,
  enqueue,
  deliver,
  post: (url, headers, body, timeoutMs) => postJson(url, headers, body, timeoutMs, devStub()),
  newId: randomUUID,
  now: () => new Date(),
  warn: (detail, message) => log.warn(detail, message),
  error: (detail, message) => log.error(detail, message),
};

export const email = (kind: string, message: Mail | Promise<Mail>) => flow.email(io, kind, message);

export const sendEmailNow = (id: number, last?: boolean) => flow.sendEmailNow(io, id, last);

export const courseRef = (c: { id: number; slug: string; title: string }): Ref => courseRefAt(baseUrl(), c);

export const emit = (event: WebhookEvent | "ping", data: Ref, only?: number) => flow.emit(io, event, data, only);

export const deliverWebhookNow = (id: number) => flow.deliverWebhookNow(io, id);
