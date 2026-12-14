/** Writes the message to stderr, and gives the exit code 1. */
export const fail = (message: string): number => {
  process.stderr.write(`${message}\n`);
  return 1;
};

export const say = (message: string) => process.stdout.write(`${message}\n`);
