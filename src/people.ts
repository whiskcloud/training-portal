//purity:shell
import * as flow from "./flows/enrolment.js";
import { baseUrl, email, emit } from "./events.js";
import * as store from "./store.js";
import { log, whiskApi } from "./whisk.js";

export type { InviteResult } from "./flows/enrolment.js";

export const enrolmentIo: flow.EnrolmentIo = {
  ...store,
  courseState: (courseId, userId) => Promise.all([store.courseOutline(courseId), store.completedIn(userId, courseId)]),
  whiskApi,
  email,
  emit,
  baseUrl,
  warn: (detail, message) => log.warn(detail, message),
};

const bound =
  <A extends unknown[], R>(run: (io: flow.EnrolmentIo, ...args: A) => R) =>
  (...args: A) =>
    run(enrolmentIo, ...args);

export const invitePeople = bound(flow.invitePeople);
export const resendInvite = bound(flow.resendInvite);
export const enrolPerson = bound(flow.enrolPerson);
export const unenrolPerson = bound(flow.unenrolPerson);
export const enrolGroup = bound(flow.enrolGroup);
export const setStatus = bound(flow.setStatus);
export const finished = bound(flow.finished);
export const lessonDone = bound(flow.lessonDone);
export const handIn = bound(flow.handIn);
export const markWork = bound(flow.markWork);
