import type { Identity } from "../identity.js";
import { isApiPath, signedIn } from "../params.js";
import type { Html } from "../views/layout.js";
import { message } from "../views/pages.js";

export type PageOptions = { nav?: "courses" | "me" | "edit"; status?: 200 | 400 | 403 | 404 | 502 };
type JsonStatus = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 502;
export type Answer =
  | { to: string; body?: never; json?: never }
  | ({ title: string; body: Html; to?: never; json?: never } & PageOptions)
  | { json: object; status?: JsonStatus; to?: never; body?: never }
  | { to?: never; body?: never; json?: never };

export const to = (url: string): Answer => ({ to: url });
export const page = (title: string, body: Html, options: PageOptions = {}): Answer => ({ title, body, ...options });
export const json = (body: object, status?: JsonStatus): Answer => ({ json: body, status });
export const empty: Answer = {};

export const notFound = (what = "page") =>
  page("Not found", message(`No such ${what}`, "It may have been moved or removed.", { href: "/", label: "See the courses" }), { status: 404 });

export const unknownPath = (path: string) =>
  isApiPath(path) ? json({ error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." } }, 404) : notFound();

export const removed = () => page("No access", message("Your access has been removed", "Ask the business that invited you if you think this is a mistake."), { status: 403 });

export const forbidUnless = (allowed: boolean, title: string, text: string) => (allowed ? undefined : page("Not allowed", message(title, text), { status: 403 }));

export const signInFirst = (id: Identity, path: string, title: string, text: string) =>
  signedIn(id) ? undefined : page("Sign in", message(title, text, { href: `/.whisk/login?return=${encodeURIComponent(path)}`, label: "Sign in" }), { status: 403 });
