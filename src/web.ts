//purity:shell
import type { Context } from "hono";
import { notFound as missing, type Answer, type PageOptions } from "./flows/answer.js";
import { flashFor, posInt } from "./params.js";
import * as store from "./store.js";
import { layout, type Html } from "./views/layout.js";
import type { Nav } from "./views/nav.js";
import { canAdmin, canEdit, currentMode, identity, type Identity } from "./whisk.js";

export const who = (c: Context): Identity => identity((n) => c.req.header(n));

export const render = async (c: Context, title: string, body: Html, opts: PageOptions = {}) =>
  c.html(layout({ s: await store.settings(), id: who(c), title, nav: opts.nav, body, here: c.req.path, challenge: currentMode().challengeForms }), opts.status ?? 200);

export const reply = async (c: Context, a: Answer): Promise<Response> =>
  a.to ? c.redirect(a.to) : a.body ? render(c, a.title, a.body, a) : a.json ? c.json(a.json, a.status) : c.body(null, 204);

export const found = async <T>(c: Context, load: T | undefined | Promise<T | undefined>, otherwise: Answer, then: (value: T) => Response | Promise<Response>): Promise<Response> => {
  const value = await load;
  return value ? then(value) : reply(c, otherwise);
};

export const unless = (refusal: (c: Context) => Answer | undefined) => async (c: Context, next: () => Promise<void>) => {
  const refused = refusal(c);
  if (refused) return reply(c, refused);
  await next();
};

export const notFound = (c: Context, what = "page") => reply(c, missing(what));

export const flash = (c: Context) => flashFor(c.req.query("ok"));

export const idParam = (c: Context, name = "id") => posInt(c.req.param(name));

export const navFor = async (c: Context): Promise<Nav> => ({ admin: canAdmin(who(c)), toMark: await store.toMarkCount() });

export const viewerOf = (id: Identity) => store.viewer(id, canEdit(id));
