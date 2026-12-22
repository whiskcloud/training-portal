import assert from "node:assert/strict";
import { test } from "node:test";
import { keyRefusal } from "../src/flows/api.ts";
import { lessonRefusal, submitWork, type Found, type LearnIo } from "../src/flows/learn.ts";
import { revoke, type PeopleIo, type Person } from "../src/flows/people.ts";

const status = (a: unknown) => (a as { status?: number } | undefined)?.status;

test("an API key is needed, and a read key only reads", () => {
  const key = (scope: "read" | "write") => ({ scope }) as Parameters<typeof keyRefusal>[0];
  assert.deepEqual(
    [keyRefusal(undefined, "GET"), keyRefusal(key("read"), "POST"), keyRefusal(key("read"), "GET"), keyRefusal(key("write"), "DELETE")].map(status),
    [401, 403, undefined, undefined],
  );
});

test("a removed learner and one not invited are kept out of a lesson", () => {
  const course = { id: 1, title: "Safety", published: true, access: "enrolled" } as Found["course"];
  const refusal = (status: "active" | "removed", editor: boolean, enrolled: number[]) =>
    lessonRefusal(course, { status, editor, enrolled: new Map(enrolled.map((id) => [id, null])) }) as { title?: string } | undefined;
  assert.deepEqual(
    [refusal("removed", false, [1]), refusal("active", false, []), refusal("active", false, [1]), refusal("removed", true, [])].map((a) => a?.title),
    ["No access", "Safety", undefined, undefined],
  );
});

test("work waiting to be marked cannot be handed in again", async () => {
  const io = { submissionsFor: () => Promise.resolve([{ status: "submitted" }]) } as unknown as LearnIo;
  const found = { id: { userId: "u1" }, course: { slug: "safety" }, lesson: { id: 2, slug: "plan", kind: "assignment" } } as Found;
  assert.deepEqual(await submitWork(io, found, () => assert.fail("the form is not read")), { to: "/learn/safety/plan?err=wait#coursework" });
});

test("only the learner's own certificate is withdrawn", async () => {
  const withdrawn: string[] = [];
  const io = (owner: string) =>
    ({
      certificate: () => Promise.resolve({ code: "c1", user_id: owner, course_title: "Safety" }),
      revokeCertificate: (code: string) => Promise.resolve(withdrawn.push(code)),
      audit: () => Promise.resolve(),
    }) as unknown as PeopleIo;
  const person = { r: { user_id: "u1" }, back: "/back", actor: "a", f: { code: "c1" } } as unknown as Person;
  await revoke(io("u2"), person);
  assert.deepEqual(withdrawn, []);
  await revoke(io("u1"), person);
  assert.deepEqual(withdrawn, ["c1"]);
});
