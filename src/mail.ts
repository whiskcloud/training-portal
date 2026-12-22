//purity:shell
import { fromHeader } from "./emails.js";
import { mailOn } from "./model.js";
import type { Settings } from "./store.js";
import { whiskApi } from "./whisk.js";

export { mailOn as mailIsOn } from "./model.js";

export type Mail = { to: string; subject: string; html: string; text: string };

export const deliver = async (s: Settings, m: Mail): Promise<"sent" | "skipped"> => {
  const on = mailOn(s);
  if (!on) return "skipped";
  await whiskApi("/email/send", { to: m.to, subject: m.subject, html: m.html, text: m.text, from: fromHeader(s), reply_to: s.notify_email || undefined });
  return "sent";
};
