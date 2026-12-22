//purity:shell
export const inTurn = <T, R>(items: readonly T[], run: (item: T, index: number) => Promise<R>): Promise<R[]> =>
  items.reduce(async (before, item, index) => [...(await before), await run(item, index)], Promise.resolve<R[]>([]));
