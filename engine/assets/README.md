# Assets

`font.r8` is a 768 x 1024 picture of two typefaces, one byte per pixel: the printable ASCII characters of Geist Mono
Medium, then those of Geist Medium with the letters of French. It was drawn by `bake_font.swift`. Both are Copyright 2024 The Geist Project Authors and are used under
the SIL Open Font License 1.1 (https://openfontlicense.org).

`people.body` is the mannequin and `people.motion` its movements. `tools/assets/bake_people.ts` makes both from:

- The free Universal Animation Library 1 (Standard) by Quaternius: the mannequin and its relaxed hands. CC0 1.0, no credit required. https://quaternius.com/packs/universalanimationlibrary.html
- HOLD by the RAI Institute and Boston Dynamics, performed by Jonathan Foster: most of the walking and running,
  jumps from standing and landings. CC BY 4.0
  (https://creativecommons.org/licenses/by/4.0/), so **anything we release must credit it**. We fitted the recordings to
  our skeleton and cut them. https://github.com/rai-opensource/hold
- The original recordings of PARC by Michael Xu and others, captured at Beyond Capture Studios: climbs, vaults,
  leaps, running off edges and some running. Copyright 2025 Michael Xu, MIT; the code
  they came with is partly Copyright 2023 Xue Bin Peng, BSD 3-Clause. `LICENSE-PARC.txt` is their licence file and must
  stay with the recordings. We fitted them to our skeleton and cut them. The dataset page is tagged MIT but does not say
  outright that this covers the recordings: **ask the author before selling anything with them**.
  https://github.com/mshoe/PARC and https://huggingface.co/datasets/mxucg/PARC

`materials/` holds the surfaces of buildings, each with an `asset.json` that names its author, page and changes. They come
from Poly Haven (https://polyhaven.com) and ambientCG (https://ambientcg.com), all CC0 1.0, no credit required. The rugs,
stair runners, damask and doormat are our own designs, drawn by `tools/assets/textiles.ts`.

`car/` is the car, made by `tools/assets/bake_car.ts` from a free model by Sergejs (SDX-LV), Apache License 2.0. Its
licence text and the notice in `car/README.md` must stay with it. https://github.com/SDX-LV/model_of_Saab_9000

`private/looks.pack` is a dressed person that can stand in for the mannequin. It is **never committed**: git ignores `private/`,
and without the file everyone is a mannequin. It is made from the "Quantum Modular Character Free Sample" by Quantum Assets,
free on Fab: https://www.fab.com/listings/8e200050-3158-4762-b297-f785b5b1533d. Its licence allows any engine and private
sharing, but not passing the character on by itself, so do not put the downloads, the pack or anything made from them in this
public repo. To make it, download `fbx_all_assets.zip` and `pbr_textures.zip` from that page, install Blender and ffmpeg, and run

```sh
deno run -A --no-config --no-lock tools/assets/bake_character.ts fbx_all_assets.zip pbr_textures.zip WORK_FOLDER
```

`WORK_FOLDER` is any folder outside the repo with 2 GB free. `fit_character.py` bends the character into the mannequin's rest
pose and gives it the mannequin's bones. Run it again whenever the mannequin in `people.motion` changes.

We never pay for assets. Anything added here is either free to use or made by us, and its origin is written in
this file.
