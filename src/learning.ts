import { courseMinutes, courseProgress, fileProblems, flatLessons, mayTake, type Course, type Lesson, type ModuleOutline, type Viewer } from "./model.js";
import type { LearnerCourse } from "./store.js";
import { lessonHref, type CourseAccess, type CourseCard } from "./views/pages.js";

export const isShutOut = (v: Viewer) => v.status === "removed" && !v.editor;

export const visibleCourses = (courses: readonly Course[], v: Viewer, signedIn: boolean) =>
  courses.filter((co) => v.editor || (signedIn ? mayTake(co, v) : co.access === "open"));

export const courseCard = (course: Course, o: ModuleOutline[], done: ReadonlySet<number>, v: Viewer, userId: string | undefined): CourseCard => ({
  ...course,
  lessons: flatLessons(o).length,
  minutes: courseMinutes(o),
  progress: userId ? courseProgress(o, done) : undefined,
  enrolled: v.enrolled.has(course.id),
  due: v.enrolled.get(course.id) ?? null,
});

const isOwed = (c: CourseCard) => c.enrolled && !c.progress?.complete;

export const owedFirst = (cards: readonly CourseCard[]) => cards.toSorted((a, b) => Number(isOwed(b)) - Number(isOwed(a)));

export const courseAccess = (course: Course, v: Viewer, signedIn: boolean): CourseAccess =>
  !signedIn ? "signin" : isShutOut(v) ? "removed" : mayTake(course, v) ? "ok" : "not-enrolled";

export const isQuiz = (l: Lesson) => l.kind === "quiz";
export const isAssignment = (l: Lesson) => l.kind === "assignment";
export const isTickable = (l: Lesson) => !isQuiz(l) && !isAssignment(l);

export const mayOpenFile = <T extends { user_id: string }>(owner: T | undefined, userId: string | undefined, editor: boolean) =>
  owner && (owner.user_id === userId || editor) ? owner : undefined;

export const isQuarantined = (err: unknown) => (err as { api?: { code?: string } }).api?.code === "OBJECT_QUARANTINED";

export const handInRejected = (files: { size: number }[], asked: readonly string[]) => files.length !== asked.length || fileProblems(files).length > 0;

export const ownedBy = <T extends { user_id: string }>(item: T | undefined, userId: string) => (item?.user_id === userId ? item : undefined);

export const invitedOnly = (r: { status: string; invite_url: string }) => (r.status === "invited" ? r.invite_url : undefined);

export const myCourse = (r: LearnerCourse, o: ModuleOutline[], done: ReadonlySet<number>) => {
  const next = courseProgress(o, done).next;
  return { ...r, next: next && !r.certificate ? lessonHref(r.slug, next) : undefined };
};
