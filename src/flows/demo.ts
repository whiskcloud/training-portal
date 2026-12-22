import { refusals, type Refusal } from "../demo-rules.js";
import { refusedPage } from "../views/demo.js";
import { json, page } from "./answer.js";

export const refusalAnswer = (why: Refusal, as: "page" | "json", back: string) => {
  const r = refusals[why];
  return as === "json" ? json({ error: `${r.message} ${r.fix}`, code: r.code, fix: r.fix }, 403) : page("Not in the demo", refusedPage(r, back), { status: 403 });
};
