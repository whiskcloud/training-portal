import { html } from "hono/html";
import type { ApiError } from "../identity.js";

export const landing = (portal: string) => html`
<div class="wrap" style="padding:72px 24px 96px">
  <section class="panel" style="max-width:38rem;margin:0 auto;text-align:center;padding:40px 28px">
    <span class="badge accent">Live demo</span>
    <h1 style="margin:16px 0 8px">${portal}</h1>
    <p class="lead" style="margin:0 auto 24px;max-width:32rem">A training portal for your customers: courses with videos, quizzes, coursework and certificates. Look around as a trainer, mark the work that is waiting, and take the sample course yourself.</p>
    <form method="post" action="/demo/start"><button class="btn primary">Look around</button></form>
    <p class="small muted" style="margin:20px 0 0">No sign-up. Emails and webhooks are recorded, never sent. Everything starts fresh each night.</p>
  </section>
</div>`;

export const refusedPage = (r: ApiError, back: string) => html`
<div class="wrap" style="padding:80px 24px"><div class="empty">
  <h2>Not in the demo</h2>
  <p>${r.message}</p>
  <p>${r.fix}</p>
  <p class="small"><code>${r.code}</code></p>
  <a class="btn primary" href="${back}">Back</a>
</div></div>`;
