<h1 align="center">
  <picture>
    <source media="(max-width: 500px) and (prefers-color-scheme: dark)" srcset="docs/images/hero-dark-small.png">
    <source media="(max-width: 500px)" srcset="docs/images/hero-light-small.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img alt="Slop Theft Auto, work in progress. Pixel art of a mannequin walking up a street of stone buildings and small shops, with a low sun behind it" src="docs/images/hero-light.png">
  </picture>
</h1>

<p align="center">
  <b>A slopful™ GTA-like game, built from scratch.</b><br>
  Written in <a href="https://github.com/anomalyco/blood">Blood</a>, on our own engine. Metal on Mac, WebGPU in the browser.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="docs/images/badge-mit.svg" height="30"></a>
  <a href="https://github.com/anomalyco/blood/releases/tag/v0.0.28"><img alt="Written in Blood 0.0.28" src="docs/images/badge-blood.svg" height="30"></a>
  <a href="#quickstart"><img alt="macOS 15 or newer" src="docs/images/badge-macos.svg" height="30"></a>
  <a href="https://developer.apple.com/metal/"><img alt="Metal on Mac" src="docs/images/badge-metal.svg" height="30"></a>
  <a href="https://www.w3.org/TR/webgpu/"><img alt="WebGPU in the browser" src="docs/images/badge-webgpu.svg" height="30"></a>
</p>

<p align="center">
  <a href="https://x.com/alexisbouchez"><img alt="Follow on X" src="docs/images/badge-x.svg" height="30"></a>
  <a href="https://discord.gg/Ca7rSWa3t9"><img alt="Join the Discord server" src="docs/images/badge-discord.svg" height="30"></a>
</p>

<p align="center">
  <a href="#quickstart">Quickstart</a> ·
  <a href="#whats-inside">What's inside</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#demos">Demos</a> ·
  <a href="#good-to-know">Good to know</a> ·
  <a href="#faq">FAQ</a> ·
  <a href="#docs">Docs</a>
</p>

## Quickstart

You need a Mac with Apple silicon, macOS 15 or newer, and [Homebrew](https://brew.sh).

```sh
git clone https://github.com/alexisbcz/slop-theft-auto.git
cd slop-theft-auto
make setup
make run
```

`make setup` installs the tools and names any that are still missing. `make run` builds the main demo and opens it.
The first start takes a few minutes, because it packs the textures and works out the indoor light. Later starts reuse both.

<details>
<summary><b>Blood or clang is missing?</b></summary>

<br>

Clang comes with Apple's command line tools:

```sh
xcode-select --install
```

[Blood](https://github.com/anomalyco/blood) has its own installer. Download it, read it, then run it:

```sh
curl -fsSLO https://raw.githubusercontent.com/anomalyco/blood/HEAD/tools/install/install.sh
sh install.sh
```

Then run `make doctor` to check everything again.

</details>

## What's inside

![A street of stone buildings at dusk, with lit windows and shops](docs/images/dusk.jpg)

| | |
| :---: | :---: |
| ![The street front by day](docs/images/street.jpg)<br><sub>The street front, by day</sub> | ![A carved fireplace under a gilt mirror](docs/images/mirror.jpg)<br><sub>A fireplace and a working mirror</sub> |
| ![A salon with tall windows and red curtains](docs/images/salon.jpg)<br><sub>The salon, lit through its windows</sub> | ![A staircase with a red carpet, seen from above](docs/images/staircase.jpg)<br><sub>The main stairs, from above</sub> |

<sub>All drawn by the engine, with no retouching. The banner at the top is pixel art made from other renders.</sub>

- **Buildings made by code.** Stone, windows, ironwork, roofs, stairs and rooms are Blood functions, not downloaded models.
- **Rooms with real light.** Daylight and lamps bounce from wall to floor, at any hour.
- **Mirrors that reflect.** Two at a time, people included.
- **One picture everywhere.** Mac and browser are compared pixel by pixel.
- **Edits show up live.** Save a Blood file or a shader and the open window updates.

## Commands

| Goal | Command |
| --- | --- |
| Play a demo | `make run DEMO=stairs` |
| Play it in the browser | `make web DEMO=stairs` |
| Draw one picture | `make shot DEMO=stairs TICK=60` |
| Record a video | `make video DEMO=stairs SECONDS=10` |
| Build for Mac and web | `make build DEMO=stairs` |
| Find out what is slow | `make profile DEMO=stairs` |
| Read what an open window measures | `make live` |
| Check types and run the tests | `make test` |
| Check what you changed, before main | `make check` |
| Delete what was built | `make clean` |

`make` lists them all. Without `DEMO`, they use `house`. For more options, run `./stage`.

## Demos

| Demo | What it shows |
| --- | --- |
| `house` | A whole apartment building, from the street to the salon |
| `street` | Road, kerbs, signs and street furniture |
| `heights` | A mannequin that walks and climbs |
| `drive` | A car to get into, drive, damage and load |
| `navigate` | A town with a map, a minimap and directions, on foot or by car |

<details>
<summary><b>Every other demo</b></summary>

<br>

| Demo | What it shows |
| --- | --- |
| `stonework` | Street fronts, balconies and carved ornament |
| `windows` | Windows, shutters, street doors and shops |
| `ironwork` | Balcony railings and window guards |
| `roof` | Slate, zinc, dormers and chimneys |
| `stairs` | Staircase, carpet, entrance hall and lift |
| `rooms` | Flats, with parquet, panelling and doors |
| `hearth` | Fireplaces, mirrors and lamps |
| `textiles` | Rugs, stair runners and damask |
| `light_room` | Test room for indoor light |
| `material_room` | Test room for surfaces |
| `car_model` | The car from all sides, with everything that opens |
| `plates` | Number plates and car lights |
| `empty_room` | The smallest demo, a good place to start |

</details>

## Good to know

It's early, and it's moving fast.

- **It isn't a game yet.** These are separate demos: no missions, no city, no stealing cars.
- **Building needs a Mac.** The web version runs in a browser with WebGPU, but there is no Linux or Windows build.
- **The clone is large.** Expect about 120 MB, mostly textures.

## FAQ

<details>
<summary><b>Are you using an existing game engine, like Unity, Unreal or Godot?</b></summary>

<br>

No. The engine is our own and lives in this repo, in [`engine/`](engine): drawing, physics, movement, buildings and indoor light.

</details>

<details>
<summary><b>So what is it built on?</b></summary>

<br>

[Blood](https://github.com/anomalyco/blood) for nearly everything, with shaders in WGSL. Two thin programs show the result: one for Mac, on Metal, and one for the browser, on WebGPU. [How the engine works](docs/architecture.md) has the details.

</details>

<details>
<summary><b>Can I play it?</b></summary>

<br>

You can play the demos. `make run DEMO=heights` lets you walk, climb, push and carry things. There is no full game yet.

</details>

<details>
<summary><b>Does it run on Windows or Linux?</b></summary>

<br>

Not as a program of its own. The web version needs a browser with WebGPU, but for now you need a Mac to build it.

</details>

<details>
<summary><b>Where do the models and animations come from?</b></summary>

<br>

Buildings are made by code. The mannequin, the recorded movements and most textures come from free projects, listed under [License](#license).

</details>

<details>
<summary><b>Is this connected to Rockstar Games or Grand Theft Auto?</b></summary>

<br>

No. It's an independent project, with no code or assets from their games.

</details>

## Docs

[Working in this repo](AGENTS.md) · [How the engine works](docs/architecture.md) · [Making buildings](docs/buildings.md) · [Maps and directions](docs/maps.md) · [Indoor light](docs/lighting.md) · [Saves](docs/saves.md) · [Finding what is slow](docs/performance.md) · [Assets and their licences](engine/assets/README.md)

## License

[MIT](LICENSE) for our code. These projects made parts we use, under their own licences:

| Project | What we use | Licence |
| --- | --- | --- |
| [HOLD](https://github.com/rai-opensource/hold), by the RAI Institute and Boston Dynamics | Walking, running and jumping, fitted to our mannequin and cut | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |
| [PARC](https://github.com/mshoe/PARC), by Michael Xu and others | Climbs, vaults and leaps, fitted to our mannequin and cut | [MIT, on a BSD 3-Clause base](engine/assets/LICENSE-PARC.txt) |
| [Universal Animation Library](https://quaternius.com/packs/universalanimationlibrary.html), by Quaternius | The mannequin | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [Poly Haven](https://polyhaven.com) and [ambientCG](https://ambientcg.com) | Textures for buildings | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [Model of a car](https://github.com/SDX-LV/model_of_Saab_9000), by Sergejs (SDX-LV) | The car, cut into parts and without badges | [Apache 2.0](engine/assets/car/LICENSE-APACHE-2.0.txt) |
| [Geist and Geist Mono](https://github.com/vercel/geist-font), by the Geist Project Authors | Letters on the screen | [SIL OFL 1.1](https://openfontlicense.org) |

[More about each asset](engine/assets/README.md)
