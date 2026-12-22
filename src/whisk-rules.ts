import type { ApiError } from "./identity.js";

type Env = Readonly<Record<string, string | undefined>>;

export const methodFor = (body: unknown) => (body === undefined ? "GET" : "POST");

export const appPath = (queueUrl: string, path: string) => queueUrl.replace(/\/events$/, "") + path;

export const apiRequest = (token: string, method: string, body: unknown) => ({
  method,
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const apiFailure = (res: { ok: boolean; status: number }, json: { error?: ApiError }) =>
  res.ok ? undefined : { message: json.error?.message ?? `Whisk API ${res.status}`, api: json.error };

export const hasQueue = (env: Env) => !!env.WHISK_QUEUE_URL && !!env.WHISK_SERVICE_TOKEN;

export const isDevStub = (env: Env) => env.WHISK_DEV === "1" && !env.WHISK_QUEUE_URL;

export const isPreviewEnv = (env: Env) => (env.WHISK_ENV ?? "").startsWith("preview:");
