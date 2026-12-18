/**
 * On/off things you tap fast (a reaction, a task's tick): shown at once, and the server is brought
 * round one request at a time per thing, so on, off, on ends where the last tap left it, never with
 * two requests crossing. Nothing here touches React Native, so it can be checked on its own.
 */
export type ToggleOps = {
  /** Make it on at the server. Resolves when it is (already on counts as done). */
  on: () => Promise<void>;
  /** Make it off at the server. */
  off: () => Promise<void>;
  /** Show it on or off now. */
  show: (on: boolean) => void;
};

type Pending = { who: string; want: boolean; have: boolean; running: boolean };

export function makeToggles() {
  const pending = new Map<string, Pending>();
  return {
    /** Whether `who` has just turned `key` off and the server hasn't caught up: an "on" arriving now is stale. */
    turningOff: (key: string, who: string | null) => {
      const p = pending.get(key);
      return Boolean(p && p.who === who && !p.want);
    },
    /**
     * Flips `key` for `who`. `isOn` is what's shown now (used only when nothing is in flight).
     * Rejects with the server's error if a request fails; what's shown then goes back to the server's.
     */
    async flip(key: string, who: string, isOn: boolean, ops: ToggleOps): Promise<void> {
      let p = pending.get(key);
      if (p) p.want = !p.want;
      else {
        p = { who, want: !isOn, have: isOn, running: false };
        pending.set(key, p);
      }
      ops.show(p.want);
      if (p.running) return;
      p.running = true;
      try {
        while (p.want !== p.have) {
          const want = p.want;
          await (want ? ops.on() : ops.off());
          p.have = want;
        }
      } finally {
        pending.delete(key);
        ops.show(p.have);
      }
    },
  };
}
