let holder: string | null = null;
let count = 0;

export function claimPrompt(owner: string): boolean {
  if (holder !== null) return holder === owner;
  holder = owner;
  count += 1;
  return true;
}

export function releasePrompt(owner: string): void {
  if (holder === owner) holder = null;
}

/** A visit can skip feedback even if the other prompt has already closed. */
export function promptCount(): number {
  return count;
}
