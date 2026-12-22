export const inTurn = <T, R>(items: readonly T[], run: (item: T, index: number) => Promise<R>): Promise<R[]> =>
  items.reduce((before, item, index) => before.then((done) => run(item, index).then((result) => [...done, result])), Promise.resolve<R[]>([]));
