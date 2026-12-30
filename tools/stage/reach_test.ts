import { both, reach } from "./reach.ts";

function same(a: unknown, b: unknown) {
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  if (x !== y) throw new Error(`${x} is not ${y}`);
}

Deno.test("a demo reaches only itself", async () => {
  same(await reach(["demos/drive/look.blood", "README.md"]), { demos: ["drive"], packages: ["drive"] });
});

Deno.test("the workbench reaches no demo", async () => {
  same(await reach(["bench/models/lab/table.blood", "workspace.blood"]), { demos: [], packages: ["models_lab"] });
});

Deno.test("the engine, the tools and unknown files reach everything", async () => {
  for (const file of ["engine/stage/frame.blood", "tools/stage/build.ts", "stage", "package.lock", "toolchain", "new/thing.txt"]) {
    same(await reach(["demos/drive/look.blood", file]), "all");
  }
});

Deno.test("two changes meet where both reach", () => {
  const [a, b] = [{ demos: ["drive", "house"], packages: ["drive"] }, { demos: ["house"], packages: ["house"] }];
  same(both(a, b), { demos: ["house"], packages: [] });
  same(both("all", b), b);
  same(both(a, "all"), a);
  same(both("all", "all"), "all");
});
