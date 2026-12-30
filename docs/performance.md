# Finding what is slow

A picture has 16.7 ms, because demos move 60 times a second. These tools show where that time goes. They work the same
on Mac and web, and none of them changes a picture unless you ask for it.

## While playing

Every window has the tools. Press the key above Tab (`` ` ``, `@` or `<`, depending on the keyboard) to go from nothing
to the frame rate, then to everything, and back. `./stage run NAME --tools` starts with everything.

Menu (Escape), then **DEVELOPER**:

- **DISPLAY**: how much is shown. While it is off, nothing is measured.
- **VIEW**: a picture that explains a cost.
  - *Overdraw*: how many surfaces lie behind each other. Blue is glass, which is shaded once for every layer.
  - *Triangles*: each triangle in its own colour. Where it looks like noise, a simpler shape would do.
  - *Lamps*: how many lamps each point has to add up.
- **MIRRORS, LAMPS, SHADOWS...**: leave something out and watch the numbers.

In the display, `tick` is `Demo.tick`, `picture` is `Demo.draw` with `Frame.encode`, and `record` is the host. A bar is
full when it uses the whole budget. A yellow pass spends more on corners than on pixels.

A **hitch** is one picture that takes much longer than those before it. The window writes each one down, with everything
that was pressed until then, so that the moment can be measured again.

## From a script or as an agent

```sh
./stage profile house                          # six moments, then a close look at the slowest
./stage profile house --from 1130              # one moment
./stage profile house --json                   # the same as data, on stdout
./stage profile house --save before            # keep it, change something, then:
./stage profile house --against before
./stage profile house --budget 16.6            # exit code 1 when a moment takes longer
./stage profile house --web                    # with WebGPU
./stage profile house --cpu                    # which functions keep the CPU busy
./stage live --json                            # what the open window measures, and its latest hitches
./stage shot house --view lamps                # any view as a picture
./stage shot house --without mirrors,glass
./stage capture house --tick 60                # for Xcode's GPU debugger; the file can take 500 MB
```

The report ends with "What to look at", the same as `advice` in the JSON. Above it:

- **Passes**: time on the GPU for each entry in `graph.json`. On the Mac, corners (vertices) and pixels are apart, and
  passes overlap a little.
- **What it saves to leave something out**: the real cost of mirrors, lamps, glass and the rest, measured by turns. If a
  quarter of the pixels saves about half the time or more, work for each pixel is the problem. If it saves little, look
  at triangles and draws.
- **Heaviest parts**: triangles over all passes, with the material and the place, so the part can be found. "Unseen" copies are
  drawn only for shadows and mirrors.

Reports are kept in `out/measured/NAME/`.

## Trusting the numbers

- Triangles, draws, copies and lamps are exact and the same on every run. Compare those first.
- Times depend on what else runs. A report says when the computer was busy, and `GPU ms` uses the quickest quarter of
  the samples, since other programs only ever make a picture slower. A quiet computer is still far better.
- "Too close to call" means that the difference is smaller than the noise. Raise `--repeat`.
- One measured picture at a time also waits for the one before it, so the frame rate in a window can be better than the
  times suggest.

## Leaving the tools out

`./stage run NAME --no-tools` builds a window without them: no clocks, no menu page, no key. On the web, add `&plain` to
the address and the page never loads them. A little drawing code stays in the demo, which nothing can reach.

## Where it lives

| File | Does |
| --- | --- |
| `engine/stage/tools.blood` | The display, the views and the switches. Pure, like the rest of a demo |
| `engine/host_mac/tools.m`, `engine/host_web/tools.js` | The clocks |
| `engine/render/shaders/tools.wgsl` | The views |
| `tools/stage/profile.ts`, `tools/stage/parts.ts` | The report |

To add a switch, append its name to `SWITCHES` and handle its bit in `Tools.leave_out`. The menu and the report pick it up.
