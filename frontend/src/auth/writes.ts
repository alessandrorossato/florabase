/** Writes under way: the offline copy is not updated while something is being saved. */
let underWay = 0;
let waiting: (() => void)[] = [];

export function writeStarted(): void {
  underWay += 1;
}

export function writeEnded(): void {
  underWay -= 1;
  if (underWay > 0) return;
  const ready = waiting;
  waiting = [];
  for (const resume of ready) resume();
}

export function nothingBeingSaved(): Promise<void> {
  return underWay === 0
    ? Promise.resolve()
    : new Promise((resolve) => {
        waiting.push(resolve);
      });
}
