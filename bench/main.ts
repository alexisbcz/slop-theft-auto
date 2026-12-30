import { join } from "node:path/posix";
import * as paths from "../tools/stage/paths.ts";
import { modified, Problem, run } from "../tools/stage/shell.ts";
import { APPS, serve } from "./serve.ts";

const HELP = `./workbench [APP]        ${APPS.join(", ")}; without a name, the start page

  --desktop     its own Mac window instead of a browser tab
  --port 8430   where to serve it; only this computer can reach it
  --quiet       serve only, open nothing`;

/** A small Mac window around the same pages. */
async function buildDesktop(): Promise<string> {
  const source = join(paths.root, "bench/desktop/main.swift");
  const program = join(paths.out, "workbench");
  if (await modified(program) < await modified(source)) {
    await Deno.mkdir(paths.out, { recursive: true });
    await run("swiftc", ["-O", source, "-o", program]);
  }
  return program;
}

try {
  const words = [...Deno.args];
  const flag = (name: string) => {
    const at = words.indexOf(name);
    if (at >= 0) words.splice(at, 1);
    return at >= 0;
  };
  if (flag("--help")) {
    console.log(HELP);
    Deno.exit(0);
  }
  const [desktop, quiet] = [flag("--desktop"), flag("--quiet")];
  const at = words.indexOf("--port");
  const port = at >= 0 ? Number(words.splice(at, 2)[1]) : 8430;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Problem("--port needs a number");
  const [app] = words;
  if (words.length > 1 || (app && !APPS.includes(app))) throw new Problem(HELP);
  const url = `${await serve(port)}/${app ? `bench/${app}/` : ""}`;
  console.log(url);
  if (desktop) {
    await new Deno.Command(await buildDesktop(), { args: [url] }).spawn().status;
    Deno.exit(0);
  }
  if (!quiet) await run("open", [url]);
} catch (error) {
  if (error instanceof Deno.errors.AddrInUse) console.error("That port is taken: the workbench may already be open. Try --port 8431.");
  else if (error instanceof Problem) console.error(error.message);
  else throw error;
  Deno.exit(1);
}
