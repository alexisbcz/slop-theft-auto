// What a change can affect, so that a check looks at that and no more.
import { dirname, join } from "node:path/posix";
import * as paths from "./paths.ts";
import { run } from "./shell.ts";

/** Demos to draw and packages to test. "all" when the change is in something they all share. */
export type Reach = "all" | { demos: string[]; packages: string[] };

/** Files that no demo is built from. The workspace file lists packages, which `blood check` goes through. */
const APART = /^(bench|docs|\.github)\/|^[^/]+\.md$|^(workbench|LICENSE|Makefile|\.gitignore|workspace\.blood)$/;

/** Name of the package that a file belongs to, if any. */
async function packageOf(file: string): Promise<string | undefined> {
  for (let folder = dirname(file); folder !== "."; folder = dirname(folder)) {
    const text = await Deno.readTextFile(join(paths.root, folder, "package.blood")).catch(() => "");
    const name = text.match(/^\s*name: "(\w+)"/m)?.[1];
    if (name) return name;
  }
}

export async function reach(files: string[]): Promise<Reach> {
  const demos = new Set<string>();
  const packages = new Set<string>();
  for (const file of files) {
    const demo = file.match(/^demos\/([^/]+)\//)?.[1];
    if (!demo && !APART.test(file)) return "all";
    // A demo that was taken away has nothing left to check.
    if (demo && paths.demos().includes(demo)) demos.add(demo);
    const name = await packageOf(file);
    if (name) packages.add(name);
  }
  return { demos: [...demos].sort(), packages: [...packages].sort() };
}

/** What two changes can both affect. */
export function both(a: Reach, b: Reach): Reach {
  if (a === "all") return b;
  if (b === "all") return a;
  return { demos: a.demos.filter((d) => b.demos.includes(d)), packages: a.packages.filter((p) => b.packages.includes(p)) };
}

/** Files that differ between two commits. A moved file counts at both places. Without `to`, the files as they are now. */
export async function changed(from: string, to?: string): Promise<string[]> {
  const diff = async (...more: string[]) =>
    lines(await run("git", ["diff", "--name-only", "--no-renames", ...more.slice(0, 1), from, ...to ? [to] : [], "--", ...more.slice(1)], paths.root));
  const [files, compiler] = await Promise.all([diff(), diff("-Gtoolchain:", "workspace.blood")]);
  // Another compiler builds everything anew.
  return compiler.length ? [...files, "toolchain"] : files;
}

/** Files that differ from where this work left main, saved in a commit or not. */
export async function changedHere(): Promise<string[]> {
  const base = await run("git", ["merge-base", "main", "HEAD"], paths.root);
  const [known, fresh] = await Promise.all([
    changed(base),
    run("git", ["ls-files", "--others", "--exclude-standard"], paths.root),
  ]);
  return [...known, ...lines(fresh)];
}

const lines = (text: string) => text.split("\n").filter(Boolean);
