import assert from "node:assert/strict";
import { test } from "node:test";
import { courseKey, readLearnerPatch, readNewLearner } from "../src/api-shapes.ts";
import { inviteListProblem, readFileIds, readHook, readMail } from "../src/forms.ts";
import { dueByCourse, moved, parseInvites, uniqueSlug } from "../src/model.ts";

test("a new learner from the API: what is refused, and what is kept", () => {
  for (const [body, want] of [
    [undefined, "EMAIL_INVALID"],
    [{ email: "x" }, "EMAIL_INVALID"],
    [{ email: "a@example.com", due_on: "soon" }, "DUE_INVALID"],
  ] as const) {
    const r = readNewLearner(body);
    assert.equal(r.ok ? "ok" : r.problem.code, want);
  }
  assert.deepEqual(readNewLearner({ email: " A@Example.com ", name: " Kim ", courses: [1] }), {
    ok: true,
    value: { invite: { email: "a@example.com", name: "Kim", group: "" }, due: null, wanted: [1] },
  });
  assert.deepEqual([courseKey(3), courseKey("3"), courseKey("intro"), courseKey(null)], [{ id: 3 }, { id: 3 }, { slug: "intro" }, undefined]);
});

test("a learner patch says whether the group changes", () => {
  const group = (body: Record<string, unknown>) => {
    const r = readLearnerPatch(body);
    return r.ok ? r.value.group : r.problem.code;
  };
  assert.equal(group({}), undefined);
  assert.deepEqual(group({ group: " Retail " }), { name: "Retail", shown: " Retail " });
  assert.deepEqual(group({ group: null }), { name: null, shown: "none" });
  assert.equal(group({ group: 3 }), "GROUP_INVALID");
  assert.equal(group({ status: "invited" }), "STATUS_INVALID");
});

test("forms: invite lists, handed-in file ids, mail and webhooks", () => {
  assert.deepEqual([inviteListProblem(0, 0), inviteListProblem(501, 0), inviteListProblem(1, 1)], ["Paste at least one email address.", "Add at most 500 people at a time.", undefined]);
  assert.deepEqual([readFileIds('["a","a",1]'), readFileIds("{"), readFileIds(undefined)], [["a"], [], []]);
  assert.equal(readMail({ email_from: "x" }).problem, "from");
  assert.equal(readMail({ notify_email: "x" }).problem, "notify");
  assert.equal(readHook({ url: "http://localhost:3000/h", events: "lesson.completed" }, false).problem, "url");
  assert.equal(readHook({ url: "http://localhost:3000/h", events: "lesson.completed" }, true).problem, "");
});

test("ordering, slugs, repeated invites and due dates", () => {
  assert.deepEqual([moved([1, 2, 3], 2, "up"), moved([1, 2, 3], 3, "down")], [[2, 1, 3], [1, 2, 3]]);
  assert.equal(uniqueSlug("a", new Set(["a", "a-2"])), "a-3");
  assert.deepEqual(parseInvites("a@example.com\nA@example.com").problems, [{ line: 2, text: "A@example.com", why: "Already on an earlier line." }]);
  const early = new Date("2026-01-01");
  assert.deepEqual([...dueByCourse([{ course_id: 1, due_on: null }, { course_id: 1, due_on: early }, { course_id: 2, due_on: null }])], [[1, early], [2, null]]);
});
