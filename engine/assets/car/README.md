# The car

One five-door car in 31 named parts, as the Blood package `car_shape`.

| File | What it is |
| --- | --- |
| `mesh.blood` | The shape, as text. Written by `tools/assets/bake_car.ts` |
| `numbers.blood`, `car.json` | Hinges, wheels, windows, plates and lamps. The same numbers twice, for Blood and for everything else. `car.json` also has the plates and lamps |
| `car.blood`, `reader.blood` | Loading the shape and posing it |

```blood
let car = car_shape.Car.load(mut model)
car.place(car_shape.Spot { position, rotation }, car_shape.Pose { boot: 1.0, ..car_shape.Pose {} }, paint, mut copies)
```

Car space: metres, x to the left, y up, z ahead, origin on the ground halfway between the axles.

## Where it comes from

Made from **Saab 9000 CSE Anniversary, version 1.05**, model and textures by Sergejs (SDX-LV),
https://github.com/SDX-LV/model_of_Saab_9000, commit `9cfb5b09b692ea4814368717dbf0d236d79e9bf2`, under the
**Apache License 2.0** (`LICENSE-APACHE-2.0.txt`). Anything we release must keep that licence text and this notice.

What we changed: brought to the real car's size, sorted into named parts, textures replaced by small triangles of plain
colour, and the maker's badges, lettering and number plates removed. The shape is still that of a real car, whose name
and design belong to others: the licence does not cover trademarks, so do not use the maker's name for it in a game.

To make it again, download `3D_mesh/Saab9000Anniv_OpenSource (Blender export).obj` and `3D_mesh/Textures/*.png` into one
folder, then:

```sh
deno run -A --no-config --no-lock tools/assets/bake_car.ts THAT_FOLDER
```
