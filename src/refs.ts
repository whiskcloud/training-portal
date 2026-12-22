export type Ref = Record<string, unknown>;

export const learnerRef = (l: { user_id: string; email: string; name: string; group_name?: string | null }): Ref => ({
  id: l.user_id,
  email: l.email,
  name: l.name,
  group: l.group_name ?? null,
});

export const courseRefAt = (base: string, c: { id: number; slug: string; title: string }): Ref => ({ id: c.id, slug: c.slug, title: c.title, url: `${base}/courses/${c.slug}` });

export const lessonRef = (l: { id: number; slug: string; title: string; kind: string }): Ref => ({ id: l.id, slug: l.slug, title: l.title, kind: l.kind });
