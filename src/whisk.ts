//purity:shell
import { randomBytes } from "node:crypto";
import { Inngest } from "inngest";
import pino from "pino";
import { devAnswer } from "./dev-stub.js";

export const env = (name: string, fallback?: string): string => {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`${name} is not set`);
  return v;
};

export const log = pino({ level: process.env.LOG_LEVEL ?? "info", base: { app: process.env.WHISK_APP_NAME } });

import { fromHeaders, plainMode, type ApiError, type Identity, type Mode } from "./identity.js";

export { canAdmin, canEdit, plainMode } from "./identity.js";
export type { ApiError, Identity, Mode } from "./identity.js";

export const identity = (h: (name: string) => string | undefined): Identity => mode.guest(fromHeaders(h), h("cookie"));

export const appApi = (path: string) => env("WHISK_QUEUE_URL").replace(/\/events$/, "") + path;

export const whiskApi = async <T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> => {
  const refused = mode.refuse(method, path);
  if (refused) throw Object.assign(new Error(refused.message), { api: refused });
  const stub = devStub();
  if (stub) return (await devApi(path, body, method)) as T;
  const res = await fetch(appApi(path), {
    method,
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: ApiError };
  if (!res.ok) throw Object.assign(new Error(json.error?.message ?? `Whisk API ${res.status}`), { api: json.error });
  return json as T;
};

export const inngest = new Inngest({
  id: process.env.WHISK_APP_NAME ?? "training",
  eventKey: process.env.WHISK_INNGEST_EVENT_KEY,
  signingKey: process.env.WHISK_INNGEST_SIGNING_KEY,
  baseUrl: process.env.WHISK_INNGEST_URL,
  isDev: process.env.WHISK_DEV === "1",
  logger: log,
});

export const queueAvailable = () => !!process.env.WHISK_QUEUE_URL && !!process.env.WHISK_SERVICE_TOKEN;

export const enqueue = async (name: string, data: unknown, dedupeKey?: string): Promise<void> => {
  const res = await fetch(env("WHISK_QUEUE_URL"), {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env("WHISK_SERVICE_TOKEN")}` },
    body: JSON.stringify({ name, data, dedupe_key: dedupeKey }),
  });
  if (!res.ok) throw new Error(`enqueue ${name}: ${res.status} ${await res.text()}`);
};
export const isPreview = () => (process.env.WHISK_ENV ?? "").startsWith("preview:");

let mode: Mode = plainMode;
export const setMode = (m: Mode) => {
  mode = m;
};
export const currentMode = () => mode;

export const devStub = () => process.env.WHISK_DEV === "1" && !process.env.WHISK_QUEUE_URL;
const devBase = () => process.env.WHISK_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 8080}`;

export const devApi = async (path: string, body: unknown, method: string): Promise<unknown> => {
  const stand = devAnswer({ path, method, body, base: devBase(), newHex: () => randomBytes(8).toString("hex") });
  if (!stand) throw Object.assign(new Error(`No local stand-in for ${method} ${path}`), { api: { code: "DEV_STUB", message: "Not available locally." } });
  if (stand.unsent) log.info(stand.unsent, "dev: email not sent");
  return stand.answer;
};
