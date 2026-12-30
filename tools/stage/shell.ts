// Running other programs, and the one kind of error that is shown without a stack trace.

export class Problem extends Error {}

export interface Ran {
  ok: boolean;
  text: string;
}

/** Runs a program and collects everything it prints. */
export async function attempt(command: string, args: string[], cwd?: string): Promise<Ran> {
  const decode = (b: Uint8Array) => new TextDecoder().decode(b);
  const r = await new Deno.Command(command, { args, cwd, stdout: "piped", stderr: "piped", stdin: "null" }).output();
  return { ok: r.success, text: (decode(r.stdout) + decode(r.stderr)).trim() };
}

/** Like `attempt`, but a failure stops the task and shows what the program said. */
export async function run(command: string, args: string[], cwd?: string): Promise<string> {
  const r = await attempt(command, args, cwd);
  if (!r.ok) throw new Problem(`${command} ${args.slice(0, 3).join(" ")} failed:\n${r.text}`);
  return r.text;
}

export async function modified(path: string): Promise<number> {
  try {
    return (await Deno.stat(path)).mtime?.getTime() ?? 0;
  } catch {
    return 0;
  }
}

/** Calls `react` after files under `folders` change, waiting for a burst of saves to settle. */
export async function watch(folders: string[], react: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = Promise.resolve();
  for await (const event of Deno.watchFs(folders)) {
    if (event.kind === "access") continue;
    clearTimeout(timer);
    timer = setTimeout(() => {
      busy = busy.then(react).catch((e) => console.error(e instanceof Problem ? e.message : e));
    }, 80);
  }
}
