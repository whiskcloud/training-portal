import { daysAgo, sampleAnswers, type SampleLearner } from "./sample-course.js";
import type { Choice } from "./model.js";

type Written = { lessonId: number; quiz: readonly { choices: Choice[] }[]; questionIds: readonly number[] };

export const learnerRows = (l: SampleLearner, at: number, lessons: ReadonlyMap<string, Written>, groups: ReadonlyMap<string, number>) => {
  const seen = daysAgo(at, l.seenDaysAgo);
  return {
    seen,
    joined: daysAgo(at, l.seenDaysAgo + 14),
    groupId: l.group ? groups.get(l.group)! : null,
    progress: l.done.map((slug, i) => ({ lessonId: lessons.get(slug)!.lessonId, at: new Date(seen.getTime() - (l.done.length - i) * 3_600_000) })),
    attempts: (l.quizzes ?? []).map((a, i) => {
      const { quiz, questionIds, lessonId } = lessons.get(a.lesson)!;
      const score = a.right.length;
      return {
        lessonId,
        score,
        total: quiz.length,
        passed: score * 100 >= 80 * quiz.length,
        answers: sampleAnswers(quiz, questionIds, a.right),
        at: new Date(seen.getTime() - (3 - i) * 600_000),
      };
    }),
  };
};

export const closingDates = (at: number) => ({
  certified: daysAgo(at, 2),
  marked: daysAgo(at, 3),
  handed: daysAgo(at, 4),
  waiting: daysAgo(at, 0.3),
});
