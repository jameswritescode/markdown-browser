const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Runs `job` again when it fails, at most `tries` times, with a pause between. Gives the last error. */
export async function retry<T>(job: () => Promise<T>, tries: number, pauseMs: number): Promise<T> {
  for (let left = tries - 1; ; left--) {
    try {
      return await job();
    } catch (error) {
      if (left <= 0) throw error;
      await sleep(pauseMs);
    }
  }
}
