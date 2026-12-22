//purity:shell
import { randomBytes } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import { inTurn } from "./in-turn.js";
import { course, daysAgo, groupNames, learners, modules, sampleAnswers } from "./sample-course.js";

export const sampleData = async (tx: TransactionSql, withLearners = false, now: () => number = Date.now) => {
  const [{ id: courseId }] = await tx<{ id: number }[]>`insert into courses (slug, title, summary, published, position)
    values (${course.slug}, ${course.title}, ${course.summary}, true, 0) returning id`;
  const written = await inTurn(modules, async (m, mi) => {
    const [{ id: moduleId }] = await tx<{ id: number }[]>`insert into modules (course_id, position, title, summary)
      values (${courseId}, ${mi}, ${m.title}, ${m.summary}) returning id`;
    return inTurn(m.lessons, async (l, li) => {
      const [{ id: lessonId }] = await tx<{ id: number }[]>`insert into lessons (module_id, position, slug, title, kind, depth, optional, minutes, body)
        values (${moduleId}, ${li}, ${l.slug}, ${l.title}, ${l.kind ?? "read"}, ${l.depth ?? 0}, ${l.optional ?? false}, ${l.minutes}, ${l.body}) returning id`;
      const questionIds = await inTurn(
        l.quiz ?? [],
        async (q, qi) =>
          (
            await tx<{ id: number }[]>`insert into questions (lesson_id, position, prompt, choices, explanation)
              values (${lessonId}, ${qi}, ${q.prompt}, ${tx.json(q.choices)}, ${q.explanation}) returning id`
          )[0].id,
      );
      return { slug: l.slug, quiz: l.quiz ?? [], lessonId, questionIds };
    });
  });

  if (!withLearners) return;

  const lessons = new Map(written.flat().map((l) => [l.slug, l]));
  const groups = new Map(
    await inTurn(groupNames(), async (name) => [name, (await tx<{ id: number }[]>`insert into groups (name) values (${name}) returning id`)[0].id] as const),
  );

  await inTurn(learners, async (l) => {
    const at = now();
    const seen = daysAgo(at, l.seenDaysAgo);
    const joined = daysAgo(at, l.seenDaysAgo + 14);
    await tx`insert into learners (user_id, email, name, audience, status, group_id, first_seen, last_seen)
      values (${l.user_id}, ${l.email}, ${l.name}, 'customer', 'active', ${l.group ? groups.get(l.group)! : null}, ${joined}, ${seen})`;
    await tx`insert into audit (at, actor, action, subject, detail)
      values (${joined}, 'trainer@example.com', 'Invited', ${l.user_id}, ${tx.json({ email: l.email, courses: "" })})`;
    await inTurn(l.done, async (slug, i) => {
      await tx`insert into progress (user_id, lesson_id, completed_at) values (${l.user_id}, ${lessons.get(slug)!.lessonId}, ${new Date(seen.getTime() - (l.done.length - i) * 3_600_000)})`;
    });
    await inTurn(l.quizzes ?? [], async (a, i) => {
      const { quiz, questionIds, lessonId } = lessons.get(a.lesson)!;
      const answers = sampleAnswers(quiz, questionIds, a.right);
      const score = a.right.length;
      await tx`insert into attempts (user_id, lesson_id, score, total, passed, answers, created_at)
        values (${l.user_id}, ${lessonId}, ${score}, ${quiz.length}, ${score * 100 >= 80 * quiz.length}, ${tx.json(answers)}, ${new Date(seen.getTime() - (3 - i) * 600_000)})`;
    });
  });

  const at = now();
  const planning = lessons.get("plan-a-lesson")!.lessonId;
  await tx`insert into certificates (code, user_id, course_id, learner_name, course_title, issued_at)
    values (${randomBytes(9).toString("base64url")}, 'sample-ana', ${courseId}, 'Ana Example', ${course.title}, ${daysAgo(at, 2)})`;
  await tx`insert into submissions (user_id, lesson_id, note, status, feedback, marked_by, marked_at, created_at)
    values ('sample-ana', ${planning}, 'My lesson: how to set up the register for a new day. One idea, three steps, and a short quiz at the end.',
      'passed', 'Clear and short. The quiz idea is a good check.', 'trainer@example.com', ${daysAgo(at, 3)}, ${daysAgo(at, 4)})`;
  await tx`insert into submissions (user_id, lesson_id, note, created_at)
    values ('sample-ben', ${planning}, 'Lesson plan: cleaning the coffee machine at closing time. Learners would watch a one minute video, then answer two questions about the order of the steps.', ${daysAgo(at, 0.3)})`;
};

export const seed = async (sql: Sql): Promise<boolean> => {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from courses`;
  if (n) return false;
  await sql.begin((tx) => sampleData(tx, process.env.DEMO === "1"));
  return true;
};
