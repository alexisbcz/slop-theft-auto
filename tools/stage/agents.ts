// Lets many agents work on main at once. Each gets its own folder (a Git worktree with no branch),
// and `ship` puts finished work on main one agent at a time.
import { basename, dirname, join } from "node:path/posix";
import { root } from "./paths.ts";
import { both, changed, type Reach, reach } from "./reach.ts";
import { attempt, Problem, run } from "./shell.ts";

const git = (args: string[], cwd = root) => run("git", args, cwd);

/** The checkout that has main in it. Every worktree shares its history. */
async function mainCheckout(): Promise<string> {
  return dirname(await git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
}

/** Worktrees sit beside the repo, so nothing in them can be committed by mistake. */
async function folderFor(name: string): Promise<string> {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Problem("use lower-case letters, digits and dashes for the name");
  return join(dirname(await mainCheckout()), "agents", name);
}

export async function start(name: string) {
  const folder = await folderFor(name);
  await git(["worktree", "add", "--detach", folder, "main"]);
  console.log(folder);
}

export async function list() {
  console.log(await git(["worktree", "list"]));
}

export async function finish(name: string) {
  const folder = await folderFor(name);
  const unsaved = await git(["status", "--porcelain"], folder);
  if (unsaved) throw new Problem(`${name} has work that was never shipped:\n${unsaved}`);
  const unshipped = await git(["log", "--oneline", "main..HEAD"], folder);
  if (unshipped) throw new Problem(`${name} has commits that are not on main:\n${unshipped}`);
  // Only build products are left at this point.
  await git(["worktree", "remove", "--force", folder]);
}

/** Moves this worktree's commits on top of the newest main. */
export async function sync() {
  const result = await attempt("git", ["rebase", "main"], root);
  if (result.ok) return;
  const files = await git(["diff", "--name-only", "--diff-filter=U"]);
  await attempt("git", ["rebase", "--abort"], root);
  throw new Problem(
    files
      ? `someone else changed the same lines in:\n${files}\nRun "git rebase main", settle them, then ship again.`
      : result.text,
  );
}

/** Only one full check at a time on this computer: several at once would slow each other down. */
export async function alone<T>(work: () => Promise<T>): Promise<T> {
  return await locked(await mainCheckout(), "stage-check.lock", Infinity, work);
}

/** Holds a lock that every worktree can see. Gives up after `patience` seconds. */
async function locked<T>(home: string, name: string, patience: number, work: () => Promise<T>): Promise<T> {
  const lock = join(home, ".git", name);
  for (let tries = 0;; tries++) {
    try {
      await Deno.writeTextFile(lock, String(Deno.pid), { createNew: true });
      break;
    } catch (error) {
      if (!(error instanceof Deno.errors.AlreadyExists)) throw error;
      const owner = Number(await Deno.readTextFile(lock).catch(() => "0"));
      if (owner && !(await attempt("ps", ["-p", String(owner)])).ok) {
        await Deno.remove(lock).catch(() => {});
      } else if (tries >= patience * 10) {
        throw new Problem(`another agent (process ${owner}) has held ${lock} for ${patience} s`);
      } else if (tries === 10) {
        console.log(`waiting for another agent (process ${owner}) to finish`);
      }
      await new Promise((done) => setTimeout(done, 100));
    }
  }
  try {
    return await work();
  } finally {
    await Deno.remove(lock).catch(() => {});
  }
}

/** Commits, moves onto the newest main, checks what the work can affect, and only then moves main forward. Never pushes. */
export async function ship(message: string | undefined, check: (what: Reach) => Promise<void>) {
  const home = await mainCheckout();
  if (await git(["branch", "--show-current"], home) !== "main") throw new Problem(`${home} is not on main`);
  if (home === root) throw new Problem("ship runs inside an agent's folder; this is the main checkout");
  if (await git(["status", "--porcelain"])) {
    if (!message) throw new Problem('say what changed: ./stage agent ship "feat(area): summary"');
    await git(["add", "--all"]);
    await git(["commit", "--quiet", "--message", message]);
  }
  let checked: string | undefined;
  for (let tries = 0; tries < 8; tries++) {
    await sync();
    const base = await git(["rev-parse", "main"]);
    if (base === await git(["rev-parse", "HEAD"])) throw new Problem("there is nothing to ship");
    const mine = await reach(await changed(base, "HEAD"));
    // Someone shipped while we were checking: only what their work and ours both affect needs another look.
    await check(checked ? both(mine, await reach(await changed(checked, base))) : mine);
    checked = base;
    const moved = await locked(home, "stage-ship.lock", 30, async () => {
      if (await git(["rev-parse", "main"]) !== base) return false;
      await git(["merge", "--ff-only", "--quiet", await git(["rev-parse", "HEAD"])], home);
      return true;
    });
    if (moved) {
      console.log(`${basename(root)} is on main:\n${await git(["log", "--oneline", `${base}..HEAD`])}`);
      return;
    }
  }
  throw new Problem("main kept moving; try again in a moment");
}
