import type { Delivery, Email } from "./store.js";

export const unsentEmail = (e: Email | undefined) => (e?.status === "pending" ? e : undefined);

export const pendingDelivery = <T extends Pick<Delivery, "status">>(d: T | undefined) => (d?.status === "pending" ? d : undefined);

export const skippedNote = (result: "sent" | "skipped") => (result === "skipped" ? "Email is off." : "");

export const addressFamily = (version: number) => (version === 6 ? "ipv6" : "ipv4");

export const deliveryError = (err: Error) => (err.name === "TimeoutError" ? "No answer within 10 seconds." : `Could not connect: ${err.message}`);

export const isLocalStub = (url: URL, allowLocal: boolean) => allowLocal && url.protocol === "http:" && url.hostname === "localhost";

export const isCallable = (url: URL, local: boolean) => url.protocol === "https:" || local;
