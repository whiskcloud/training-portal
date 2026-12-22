export const pending = (files: readonly string[], done: ReadonlySet<string>) => files.filter((f) => f.endsWith(".sql") && !done.has(f)).toSorted();
