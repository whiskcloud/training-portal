export type Identity = {
  audience: "anonymous" | "team" | "customer" | "service";
  userId?: string;
  email?: string;
  name?: string;
  groups: string[];
  roles: string[];
  requestId: string;
  guest?: boolean;
};

export type ApiError = { code: string; message: string; fix?: string };

export type Mode = {
  guest: (id: Identity, cookies: string | undefined) => Identity;
  refuse: (method: string, path: string) => ApiError | undefined;
  hold: boolean;
  locked?: string;
  keysNote?: string;
  challengeForms: boolean;
};

export const plainMode: Mode = { guest: (id) => id, refuse: () => undefined, hold: false, challengeForms: false };

const list = (v: string | undefined) => (v ?? "").split(",").filter(Boolean);

export const fromHeaders = (h: (name: string) => string | undefined): Identity => ({
  audience: (h("x-whisk-audience") as Identity["audience"]) ?? "anonymous",
  userId: h("x-whisk-user-id"),
  email: h("x-whisk-email"),
  name: h("x-whisk-name"),
  groups: list(h("x-whisk-groups")),
  roles: list(h("x-whisk-roles")),
  requestId: h("x-whisk-request-id") ?? "",
});

export const canAdmin = (id: Identity) =>
  id.audience === "team" && (["owner", "admin"].some((r) => id.roles.includes(r)) || id.groups.includes("training-admins"));
export const canEdit = (id: Identity) => canAdmin(id) || (id.audience === "team" && (id.roles.includes("developer") || id.groups.includes("trainers")));
