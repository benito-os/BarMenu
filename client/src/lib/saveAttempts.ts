/**
 * Tells a dialog whether the save it is hearing back about is still the one on
 * screen. Closing or resetting the dialog abandons the attempt, so a late
 * answer cannot close a dialog that was opened again in the meantime.
 */
export function createSaveAttempts() {
  let current = 0;

  return {
    abandon() {
      current += 1;
    },

    /** Returns a check that stays true until abandon() or the next begin(). */
    begin(): () => boolean {
      const mine = ++current;
      return () => mine === current;
    },
  };
}
