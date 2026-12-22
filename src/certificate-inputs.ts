import { accentOr } from "./model.js";

export type CertificateFacts = { portal: string; accent: string; name: string; course: string; issued: Date; url: string };

export const certificateInputs = (p: CertificateFacts) => ({
  portal: p.portal,
  accent: accentOr(p.accent),
  name: p.name,
  course: p.course,
  issued: new Date(p.issued).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }),
  url: p.url,
  urlText: p.url.replace(/^https?:\/\//, ""),
});
