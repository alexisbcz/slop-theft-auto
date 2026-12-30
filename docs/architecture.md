# How the engine fits together

```
 demo (Blood)            packet (bytes)            host
 tick(input)   ------>   camera, light,   ------>  Metal, or WebGPU
 draw(frame)             shapes, people, text      follows graph.json
```

Blood decides everything that appears. For each picture a demo fills a `stage.Frame`, which becomes one block of
bytes, the packet. A host uploads the packet and runs the passes listed in `engine/render/graph.json`. Hosts hold no
look and no behaviour, which is what keeps the two pictures equal.

## The demo library

Each demo is built twice from the same code: a `.dylib` for the Mac and a `.wasm` for the web. Both offer the same
functions, written in the demo's `exports.blood`:

| Function | Meaning |
| --- | --- |
| `stage_abi()` | Version of this table |
| `stage_mesh(out)` | The one mesh that every shape is made from |
| `stage_open(seed, motion)` | Starts a demo, gives back a handle. `motion` is `engine/assets/people.motion` |
| `stage_tell(handle, kind, bytes)` | Key names (1), saved settings (2), the state of the developer tools (3), what a host measured (4), how many characters there are and maybe which one the player is (5), and for saves: all files (6), one to begin from (7), a file was stored or not (8), the window closes (9). Gives 0 when a save was refused |
| `stage_tick(handle, input)` | One step of 1/60 s. Input is the 64 bytes of `engine/stage/input.blood` |
| `stage_wish(handle, out)` | What the host should do: hold the pointer, quit, measure, change the drawing size, save the settings |
| `stage_frame(handle, width, height, out)` | Writes a packet. A negative result is the size it needs |
| `stage_close(handle)` | Ends the demo |
| `stage_fresh(handle, out)` | Optional: the next save to store, see `docs/saves.md` |
| `stage_light(out)` | Optional: what `tools/light` needs to work out indoor light |

A saved input file is those 64-byte records in a row, one per tick.

## Menu, settings and keys

`engine/stage/session.blood` stands between the host and every demo. It opens the menu on Escape, stops the demo while
the menu is open, and turns keys into actions. A demo only sees the actions, so it gets all of this for free.

A demo with a screen of its own, such as the large map, sets `session.yields` while that is open. Escape then goes to the
demo as `BUTTON_BACK`. The mouse wheel arrives as `Input.wheel`, in notches since the last tick, positive away from the player.

Hosts send keys by their place on the keyboard, numbered in `engine/stage/keys.json`, and tell the session what is
printed on them. WASD is therefore ZQSD on a French keyboard, and the menu shows it that way.

## Saves

The menu has SAVE and LOAD for demos that implement `stage.Keeps`. `docs/saves.md` explains how, and describes the file.

## People

`engine/people` holds the mannequin. `Walker.move_on` decides where the body goes, from the wish and the solid
ground; `Walker.animate` then finds a body that fits. The movements are recordings of real people:

- **Walking and running** (`roam.blood`): ten times a second the engine searches 12 minutes of recordings for the moment
  that best matches what the body does now and where it should be within the next second, and plays on from there.
- **Getting onto things** (`onto.blood`): a jump near an edge picks the recorded climb closest in height, speed and pose.
  The recording moves the body. Only between push-off and grip is it shifted so that its edge meets the real one.
  Something thin is vaulted instead when there is speed and room behind it.
- **Jumping and falling** (`hop.blood`): push-off and landing play at their own speed, the time in the air stretches to
  the real height, and a hard landing from standing takes deeper knees.
- **Crouching** (`gait.blood`): nobody recorded a slow crouched walk, so the upright one is lowered, feet unchanged.
- **Joins** (`gait.blood`): a new recording starts where the body is, as fast as it moves, and the difference fades. Feet
  that are down stay still and hands stay on the edge.

`tools/assets/bake_people.ts` lists the recordings in use, with the moments of push-off, grip and landing. Without
recordings a walker still moves and climbs, only without a body, so tests need none.

`people.Crowd` (`stroll.blood`) makes the wishes of people who walk about on their own. A demo gives it flat rectangles
to keep to and spots worth a stop, and calls `Crowd.think` before `Place.tick`. Ten times a second each person compares
some thirty ways to go on and takes the one that is nearest to what they want and meets nobody and no wall soon.

## Characters

A person is a mannequin unless their `stage.Person.look` says otherwise: 0 is the mannequin, 1 and up is a character from
`engine/assets/private/looks.pack`. The same 52 bones bend both. A look that is not in the file, or no file at all, gives the
mannequin, so everything works without it.

That folder is for artwork that we may use but not pass on. Git ignores it, `./stage check` fails if Git holds anything in it,
and the web page gets the file only from the server on this computer. `./stage build` copies no assets. Anything that will one
day publish a demo must leave `paths.privateAssets` out.

- **Who the player is**: the picture page of the menu has a row for it once the file exists and somebody is in the picture. It
  changes the first of `Frame.people`, so a demo adds its player first. Everybody else keeps the look the demo gave them.
- **Pictures**: `./stage shot`, `sheet`, `record` and `compare` use the file if it is there, and take `--look 1` for the player
  and `--looks FILE` for another file. Saved pictures and `check` never use it. `check` compares Mac and web with a file that
  `tools/assets/test_looks.ts` makes from the mannequin.
- **Drawing**: `looks` in `graph.json` is the solid part, `looks_cut` has holes (lashes). Neighbours
  in `Frame.people` with the same look share a draw, so put them next to each other.

The file, little endian, every block on a multiple of 16 bytes:

| Part | Size | Holds |
| --- | --- | --- |
| Header | 64 | `0x4b4f4f4c`, version 1, looks, parts, materials, vertices, indices, images, image size, mips, then where looks, parts, vertices, indices and images start, one unused |
| Looks | 16 each | First part, parts, two unused |
| Parts | 16 each | First index, indices, material, kind: 0 solid, 1 with holes, 2 an eye: solid, under a wet film |
| Vertices | 48 each | Position, 4 bones, normal, 4 weights, tangent and side, texture place, one unused. In the mannequin's rest pose |
| Indices | 4 each | Counted from the first vertex of the file |
| Images | RGBA8 | Three for each material, each with all its mips: colour (sRGB, alpha is what is not a hole), normal (green is up), occlusion with roughness and metal |

A vertex belongs to one material and kind, which the hosts write into its unused word. That way one draw holds a whole look.

## Things that move, and falling over

`engine/physics` moves loose boxes and balls: weight, friction, bounce, stacks that go to sleep, and joints that tie two
things together (`joint.blood`). It knows nothing about people except as upright shapes that push.

`people.Place` (`place.blood`) puts the solid ground, the loose things and the walkers together. A demo that wants
them calls `Place.tick` once per tick with one `Wish` per walker, instead of `Walker.move_on`:

- Loose boxes count as ground, so they can be climbed and stood on. They hold still while someone climbs them.
- Pushing slows a walker down by what the thing weighs, and the hands go onto it. `Wish.shove` pushes with both hands.
- **Taking and carrying** (`carry.blood`): `Wish.take` walks up to what is in front, squats as deep as the hands have to go,
  and lifts it; again puts it down on whatever is there. What is carried stays in the world: the arms only pull it, with
  limited strength, so walls stop it and knocks move it, and the hands follow it. Big things go between two hands, small ones in one
  fist, and things listed in `Place.handles` hang from their handle. Weight slows the walk. `toss` throws, `drop` lets go.
- A knock leans the body and, above a certain change of speed, takes it off its feet.
- **Falling** (`fall.blood`): the body becomes 16 jointed parts, starting from the pose and speed it had. The joints
  keep some strength: arms reach for the ground, the head is kept up, the legs hold and then give way. Once it lies still,
  a recording of someone getting up from the front or the back takes over.

## Cars

`engine/vehicles` drives a car through `engine/physics` from outside. Each tick call `Car.before(world, controls)`, tick the
world (or the `people.Place` that holds it), then call `Car.after(world)`.

- All numbers of a car are in `spec.blood`, in car space: metres, x left, y up, z ahead, origin on the ground between the axles.
- `Car.part(name)` carries a part of the model from the closed car in car space to the world. Drawing needs nothing else.
- Wheels look down at the ground in nine places, so kerbs are climbed in an arc. Tyres share one grip limit for both ways.
- The car is two solid boxes in the world. A door, the bonnet or the boot becomes a third one only while it is unlatched.
- **Sitting** (`engine/people/sit.blood`): `Walker.sit` takes hips, back, feet and hands from the caller each tick, after the
  world moved. `demos/drive/ride.blood` uses it to get in and out. `Wish.hands` gives the hands of someone who stands
  something to hold, and they bend down for it.
- **Lights and plates** (`engine/car_signs`): switches in, brightness of each bulb and lamps out. Plates are put together
  from parts, so any number costs only copies. `car_shape.Pose.glow` lights the lenses of the model.
- A lamp lights models only. With `on_shapes` plain shapes and people get its light too.

## The packet, version 6

Little endian, in this order:

| Part | Size | Holds |
| --- | --- | --- |
| Header | 128 | `0x46415453`, version, shape count, glyph count, tick, total size, people count, sign count, placement count, eleven draw counts, lamp count, whether worked-out light is on, the rectangles of two mirrors on the screen, whether the sky is open, the developer view (0 for the normal picture) |
| Globals | 656 | Matrices, eye, light, sky, fog, tick. Same order as `Globals` in `common.wgsl` |
| Shapes | 64 each | Centre and radius, rotation, half size, colour and flags |
| Glyphs | 48 each | Position and size, colour, character, two more numbers. The low ten bits say what it is: 0 a filled panel, 1 a line, 2 a triangle, from 32 a letter, from 128 a letter of the second typeface. The bits above, if any, are one more than the number of the panel that everything outside of is hidden. See `engine/stage/ink.blood` |
| People | 32 each | Two colours. The fourth number of the first one is the look |
| Bones | 48 each, 52 per person | Three rows of a matrix |
| Signs | 64 each | Characters painted in the world |
| Placements | 48 each | Copies of model parts: position, rotation, tint, seed |
| Draws | 16 each | First index, index count, first copy, copies. One list for each view: solid parts for the camera, the sun and the far sun, glass, mirrors, then solid parts, mirrors and glass inside each of the two reflections. Copies outside a view are left out of its list |
| Lamps | 48 each | Position and reach, colour and size, shadow, group, beam, aim |

Detailed models travel separately, once: a demo may offer `stage_model(out)`, which holds every vertex and index that its
placements refer to. `docs/buildings.md` shows how to make them.

Text positions use a screen that is always 1080 units tall.

## The passes

1. `air_through`, `air_bounce`, `sky`, `grain`, `day`: the open sky and the light it gives, from the direction of the sun, and
   the plan of the clouds. Small, and black in demos without an open sky.
2. `light_mix`, `light_meter`: add up the light worked out beforehand and measure how bright it is here. Only for demos
   that show it, see `docs/lighting.md`.
3. `shadow`: depth from the sun. `far_shadow` does it again for models, coarser, over a whole building.
4. `prepass`: depth and direction of what the camera sees.
5. `ao`, `ao_blur`: soft darkening where surfaces meet.
6. `clouds`, `dome`: clouds, at less than half size for the camera and small and round for mirrors and glass. After the
   prepass, so that sky behind walls costs nothing.
7. `mirror` and `second_mirror`: what the two most important flat mirrors see, only where they are on the screen. Skipped
   when they are not in view. Like `scene`, they write the depth of all models first, so that hidden surfaces cost little.
8. `studio` or `scene`: the lit picture, with 4 samples per pixel. A demo without an open sky gets `studio`, which writes
   display colours at once. `scene` keeps linear light in 16-bit floats, with the camera's exposure already in it: these
   numbers could not hold a night without that.
9. `glow_1` to `glow_7`, `rise_6` to `rise_1`, `tone`: under an open sky only. The picture is halved seven times and added
   up again, which spreads a small share of all light as a lens does. There is no threshold: a lamp glows by how bright it is.
   `tone` puts each of the 4 samples through the film and only then averages them, so edges of lamps stay smooth.
10. `view_overdraw`, `view_triangles`, `view_lamps`: pictures for developers, only when asked for. See `docs/performance.md`.
11. `enlarge`: only when the scene is drawn smaller than the window. The Mac uses MetalFX in its place.
12. `overlay`: text and panels, at full size.

## Changing the shared parts

- **A shader or a pass**: edit `engine/render/`. WGSL is the only source. `naga` turns it into Metal, and the tools
  fill in the slot numbers from `graph.json`. Take `dpdx`, `dpdy` and `fwidth` before the first branch: Chrome refuses
  them later, and `./stage check` looks for it.
- **The packet**: change `engine/stage/frame.blood`, `common.wgsl`, `graph.json` and this page together, and raise the
  version in `frame.blood` and `graph.json`. Hosts refuse a version they do not know.
- **The library functions**: also raise `ABI_VERSION` in `host.blood`, `demo.m` and `demo.js`.
- **The look**: every saved picture will change. Look at them, then run `./stage golden NAME --update`.

## Equal pictures

Packets must be equal byte for byte. Pictures may differ on a few edge pixels, because the two compilers round
differently: `tools/stage/compare.ts` holds the limits. Metal compiles with exact maths for the same reason.

The automatic comparison runs WebGPU outside a browser. `./stage compare NAME --browser` prints a link to compare a
real browser instead.
