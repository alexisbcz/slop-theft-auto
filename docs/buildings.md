# Making buildings

Buildings are made by Blood code from a few numbers. Nothing is modelled by hand, so every size can change and every
part stays in step with the others.

```
 engine/building/kit      shapes: blocks, sweeps, plates, lathes      -> stage.Mesh
 engine/building/PART     windows, balconies, stairs, ...             -> meshes around the origin
 demo                     puts meshes in a stage.Model, places copies -> frame.place(model, copies)
```

## Measurements
Metres in code; `mm(x)` converts from drawings. Y is up. A street front faces +Z with its surface at Z = 0, X runs along
the street to the right as seen from the street, and the pavement at the wall is Y = 0. Inside is -Z.

## Shapes
| Call | Makes |
| --- | --- |
| `Maker.new(material)` | An empty mesh in progress. `paint` changes the material, `next_piece` starts a new stone or plank |
| `block(low, high, bevel)` | A box with cut edges. Real edges are never sharp: 2 to 8 mm on stone, 1 to 3 mm on wood |
| `sweep(Sweep { section, path, up, .. })` | A moulding, frame, rail, bar or carpet, with mitred corners |
| `lathe(frame, outline, sides)` | Balusters, knobs, chimney pots |
| `plate`, `plate_with_holes` | Flat shapes with thickness |
| `polygon`, `polygon_with_holes`, `quad` | Flat faces |
| `append(mesh, frame)` | Another mesh, moved, turned or mirrored |

`uv` is always in metres. Wood grain follows u, so run u along the plank. All stones or planks that should differ in tone
need different `piece` numbers. `open` (0 to 1) darkens and dirties places the sky cannot reach.

## A part file
- `engine/building/NAME.blood`, a plain struct of sizes with sensible defaults (`Window { width: 1.25, .. }`), and
  functions that return meshes. No state, no globals, nothing about where the part will stand.
- Split what moves (a door leaf) and what is another layer (glass, mirror) into separate meshes.
- `NAME_tests.blood`: closed where it should be, right outer size, normals that face out, triangle count within budget.
- `demos/NAME/`: the part alone, seen from far, near and very near. The camera depends on the tick, so `./stage sheet`
  shows every view.

## Budget
A part near the player: up to about 30,000 triangles. Repeated parts are copies of one mesh, never new geometry.
Offer `detail: Detail` (`Near`, `Far`): `Far` is about a tenth, with the same outline and the same average colour.

## Layers
`.Solid` for nearly everything. `.Glass` lets the view through and reflects. `.Mirror` shows a true reflection.
Offer every mirror to `frame.reflect(plane, weight)`: the two that fill most of the view are drawn for real, with people
and glass in them. All others, and mirrors seen inside a mirror, show the worked-out picture of their room, so give each
room with a mirror to `lighting.rooms`. Place the glass of every mirror, always.

## Materials
`engine/building/materials.blood` lists them; `materials.wgsl` says what they are. Rows 0 to 31 belong to buildings and 32
to 63 to streets. Textures are CC0, listed in `tools/assets/materials.json`, and packed by `./stage` into `out/`.
