/**
 * Owns the camera stream for one scanner: at most one live stream, and none
 * once stop() has been called, even if a permission prompt is still open.
 */

export interface StoppableStream {
  getTracks(): ReadonlyArray<{ stop(): void }>;
}

export function createCameraSession<S extends StoppableStream, C>(deps: {
  getUserMedia: (constraints: C) => Promise<S>;
}) {
  let current: S | null = null;
  // Bumped by every start() and stop(); a request whose number is stale lost.
  let generation = 0;

  const release = (stream: S) => stream.getTracks().forEach((track) => track.stop());

  const stop = () => {
    generation += 1;
    if (current) {
      release(current);
      current = null;
    }
  };

  return {
    stop,

    /**
     * Resolves null when stop() or a newer start() happened while waiting:
     * the caller must not attach anything or report an error.
     */
    async start(constraints: C): Promise<S | null> {
      stop();
      const mine = generation;
      let stream: S;
      try {
        stream = await deps.getUserMedia(constraints);
      } catch (error) {
        if (mine !== generation) return null;
        throw error;
      }
      if (mine !== generation) {
        release(stream);
        return null;
      }
      current = stream;
      return stream;
    },

    /** Whether this stream is still the live one. */
    holds(stream: S): boolean {
      return current === stream;
    },
  };
}
