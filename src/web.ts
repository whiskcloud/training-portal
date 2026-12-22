//purity:shell
import type { Context } from "hono";
import { flashFor, posInt } from "./params.js";
import * as store from "./store.js";
import { layout, type Html } from "./views/layout.js";
import type { Nav } from "./views/nav.js";
import { message } from "./views/pages.js";
import { canAdmin, canEdit, currentMode, identity, type Identity } from "./whisk.js";

export const who = (c: Context): Identity => identity((n) => c.req.header(n));

export const render = async (c: Context, title: string, body: Html, opts: { nav?: "courses" | "me" | "edit"; status?: 200 | 400 | 403 | 404 | 502 } = {}) =>
  c.html(layout({ s: await store.settings(), id: who(c), title, nav: opts.nav, body, here: c.req.path, challenge: currentMode().challengeForms }), opts.status ?? 200);

export const notFound = (c: Context, what = "page") =>
  render(c, "Not found", message(`No such ${what}`, "It may have been moved or removed.", { href: "/", label: "See the courses" }), { status: 404 });

export const flash = (c: Context) => flashFor(c.req.query("ok"));

export const idParam = (c: Context, name = "id") => posInt(c.req.param(name));

export const navFor = async (c: Context): Promise<Nav> => ({ admin: canAdmin(who(c)), toMark: await store.toMarkCount() });

export const viewerOf = (id: Identity) => store.viewer(id, canEdit(id));

export const removedPage = (c: Context) =>
  render(c, "No access", message("Your access has been removed", "Ask the business that invited you if you think this is a mistake."), { status: 403 });
