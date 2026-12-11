import { createInterface } from "node:readline";
import { Writable } from "node:stream";

/** Password from NEWL1_PASSWORD, or a hidden prompt on a TTY. */
export async function getPassword(prompt: string, confirm = false): Promise<string> {
  const env = process.env.NEWL1_PASSWORD;
  if (env !== undefined) return env;
  if (!process.stdin.isTTY) throw new Error("no TTY for a password prompt: set NEWL1_PASSWORD");
  const ask = (q: string) =>
    new Promise<string>((resolve) => {
      let muted = false;
      const out = new Writable({
        write(chunk, enc, cb) {
          if (!muted) process.stderr.write(chunk, enc as BufferEncoding);
          cb();
        },
      });
      const rl = createInterface({ input: process.stdin, output: out, terminal: true });
      rl.question(q, (a) => {
        rl.close();
        process.stderr.write("\n");
        resolve(a);
      });
      muted = true;
    });
  const pw = await ask(prompt);
  if (confirm && (await ask("Repeat password: ")) !== pw) throw new Error("passwords do not match");
  return pw;
}
