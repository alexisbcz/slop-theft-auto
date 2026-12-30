# Working in this repo

This repo holds small, separate demonstrations of game behaviour, drawn by our own engine on Mac (Metal) and on
the web (WebGPU). It is not a game yet. Code is Blood wherever Blood can do the job.

## Where things go

| Folder | What it holds | Who edits it |
| --- | --- | --- |
| `demos/NAME/` | One demo, complete in its folder | One agent at a time |
| `engine/stage/` | What demos use: shapes, text, camera, input, menu | Shared: add, avoid changing |
| `engine/people/` | The mannequin: walking, climbing, and the ground it stands on | Shared |
| `engine/save/` | The `.slop` save format, see `docs/saves.md` | Shared: old files must stay readable |
| `engine/render/` | Shaders and the list of passes, one copy for Mac and web | Shared |
| `engine/host_mac/`, `engine/host_web/` | Thin programs that show what a demo describes | Rarely |
| `bench/` | The workbench: browser tools to run demos and look inside them. `./workbench` opens it | Rarely |
| `tools/stage/` | The `./stage` command | Rarely |

`docs/architecture.md` explains how the parts fit and how to change the shared ones.

## Rules

1. A demo never imports another demo. When two need the same thing, move it to `engine/`.
2. A demo changes only in `tick`, always by 1/60 s, and only from its seed and its input. No clock, no outside
   randomness. Replays, videos, live reload and the Mac/web comparison all depend on this.
3. Mac and web must show the same picture. MetalFX is an extra for the Mac and never the only way to get a look.
4. Look at your work before calling it done: `./stage sheet NAME` puts many moments in one picture.
5. `./stage check` must pass before anything goes on main, once. It works out what your changes can affect:
   - only a demo or `bench/`: that it builds, its own tests and its own pictures;
   - `engine/`, `tools/` or anything shared: everything, one agent at a time. The others wait their turn.
   Do not run it again by hand before `ship`, which runs it for you.
6. Measure before and after anything meant to be faster, or that adds a pass, lamps or many triangles:
   `./stage profile NAME --save before`, then `--against before`. See `docs/performance.md`.
7. Commits are one line in Conventional Commits form, `feat(demos): summary`, with no body and no attribution.

## Working beside other agents

Everyone works on main, each in a private folder:

```sh
./stage agent new walking           # prints a folder next to the repo; work in there
./stage agent ship "feat(walking): plant the feet on slopes"
./stage agent done walking          # refuses while anything is unshipped
```

`ship` commits, moves your work onto the newest main, runs the checks and then moves main forward. If someone else
shipped in the meantime, it checks again only what their work and yours both affect. It never pushes to GitHub. If two agents changed the
same lines, it stops and names the files.

Ship small and often. Ship a change to `engine/` on its own, before the demo that needs it.

## Everyday commands

```sh
./stage new NAME        # start a demo
./stage run NAME        # play it; saving a file updates the open window
./stage web NAME        # the same in a browser
./stage record NAME     # make a video
./stage profile NAME    # what it costs and what to make faster
./stage                 # everything else
```
