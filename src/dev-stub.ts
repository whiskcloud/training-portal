import { createHash } from "node:crypto";

export const devAnswer = (o: { path: string; method: string; body: unknown; base: string; newHex: () => string }): { answer: unknown; unsent?: { to: string; subject: string } } | undefined => {
  const b = (o.body ?? {}) as Record<string, string>;
  if (o.path === "/customers" && o.method === "POST") {
    const id = `dev_${createHash("sha256").update(String(b.email).toLowerCase()).digest("hex").slice(0, 16)}`;
    return { answer: { id, email: b.email, name: b.name ?? "", status: "invited", invite_url: `${o.base}/?invite=${id}` } };
  }
  if (o.path === "/uploads" && o.method === "POST") {
    const id = `up${o.newHex()}`;
    return { answer: { id, url: `${o.base}/.dev/storage/${id}`, fields: { key: id } } };
  }
  const up = /^\/uploads\/([A-Za-z0-9_-]+)$/.exec(o.path);
  if (up && o.method === "GET") return { answer: { id: up[1], status: "clean", url: `${o.base}/.dev/storage/${up[1]}` } };
  if (o.path === "/email/send") return { answer: { id: "dev" }, unsent: { to: b.to, subject: b.subject } };
  return undefined;
};
