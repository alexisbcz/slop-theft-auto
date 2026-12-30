# Contributing

Thanks for helping. Fixes, new demos, better motion, faster code, free assets and clearer docs are all welcome, made with AI
or without. The bar is the same for everyone: **you understand what you send, and you show that it works.**

This is a game, so showing beats telling. Most pull requests need a picture or a short video.

## Before you start

1. Get a demo running with the [quickstart](README.md#quickstart). You need a Mac with Apple silicon. Docs need no Mac.
2. Read [AGENTS.md](AGENTS.md): where things go, and the rules. It is short, and it is for people too.
3. If you change `engine/`, read [how the engine works](docs/architecture.md) as well.

**Open an issue first** if you want to change something shared in `engine/`, add a dependency, or spend more than a day.
Small fixes and new demos can go straight to a pull request.

## Make your change

Fork the repo, then:

```sh
git clone https://github.com/YOUR-NAME/slop-theft-auto.git
cd slop-theft-auto
git switch -c feet-on-slopes
```

- **One subject per pull request.** A change to `engine/` and the demo that uses it are easier to review as two.
- **To show something new, start a demo**: `./stage new NAME`. Keep it small, and about one thing.
- `./stage agent ship` is for people who can write to this repo. From a fork, open a pull request instead.

## Show that it works

| You changed | Show | Format |
| --- | --- | --- |
| A small fix, docs, tests | What was wrong and how you checked. A picture if anything looks different | The default one |
| Shaders, light, materials, buildings | Before and after, same demo, same moment, same size | [Look][look] |
| Walking, climbing, physics, camera, driving | A video of 5 to 20 seconds, with the awkward cases | [Motion][motion] |
| A new demo | A video, and a sheet of pictures | [New demo][demo] |
| Speed or memory | Numbers before and after, and your Mac's chip | [Speed][speed] |
| A model, texture, sound, font or recording | A picture of it in a demo, its source and its licence | [Asset][asset] |

If two fit, take the one that asks for more.

### Pictures

```sh
./stage shot house --tick 240 --size 1600x900 --out out/before.png   # before your change
./stage shot house --tick 240 --size 1600x900 --out out/after.png    # after it, same tick
./stage sheet heights --from 0 --to 300 --step 20                    # many moments in one picture
```

Show the game as it draws itself: no retouching, no filters, no generated pictures.

### Videos

To compare a movement fairly, press the keys once and replay them on both versions:

```sh
./stage run heights --save out/keys                                       # play, then quit
./stage record heights --input out/keys --seconds 10 --size 1280x720 --out out/after.mp4
```

- Start with the change, not with a walk towards it.
- Include what could go wrong: slopes, corners, turning back, stopping halfway.
- If it still looks wrong somewhere, show that too. It saves a round of review.
- GitHub takes pictures and videos up to 10 MB each. If yours is bigger, make it shorter.

Drag the files into the pull request on GitHub. Do not commit them.

## Before you open it

```sh
make test        # types and tests: run it often
./stage check     # everything, on Mac and web: run it once at the end, it is slow
```

- **If a check fails on something you did not touch**, say which one in the pull request. You do not have to fix it.
- **Saved pictures** in `demos/*/golden/` change only on purpose. Look at the new ones, run `./stage golden NAME --update`, and say why.
- **Mac and web must match.** `./stage web NAME` opens the browser version.

## Open the pull request

The default format appears by itself. To get another one, push your branch, then open this address with your own name, branch
and format (`look`, `motion`, `demo`, `speed` or `asset`):

```
https://github.com/alexisbcz/slop-theft-auto/compare/main...YOUR-NAME:YOUR-BRANCH?expand=1&template=motion.md
```

You can also copy a format from [its folder](.github/PULL_REQUEST_TEMPLATE) and paste it over the default one.

With a recent version of GitHub's own command, `gh`:

```sh
gh pr create --template motion.md --attach out/before.mp4 --attach out/after.mp4
```

Write the title like a commit: `fix(people): keep the feet still on slopes`. The start is one of `feat`, `fix`, `docs`, `style`,
`refactor`, `perf`, `test`, `build`, `ci`, `chore` or `revert`, and the word in brackets is the part you changed.

Not finished? Open it as a draft and say what you want feedback on.

## Using AI

You may use any tool. You are still the author, so:

- Read every line before you send it, and be ready to explain it.
- Look at the pictures and videos yourself.
- Never write "tests pass" or "60 fps" unless you saw it.
- Answer reviews yourself. Do not paste a machine's reply that you have not read.

Pull requests that nobody seems to have read or run will be closed.

## Assets and originality

A mistake here can hurt the whole project, so there are no exceptions.

- **Free or made by you.** We do not pay for assets, and the licence must let us share the file in a public repo.
  "Free to download" is not enough.
- **Write down where it comes from** in [the asset list](engine/assets/README.md): author, page, licence, what you changed, and any AI tool used.
- **Nothing from GTA or another game**: no files, no leaks, no decompiled code, no copied maps, characters, logos or missions.
- **No real brands**, and no real person's face or voice.

## Licence

Your code is shared under the [MIT licence](LICENSE), like the rest. Only send what you have the right to share that way.

[look]: .github/PULL_REQUEST_TEMPLATE/look.md
[motion]: .github/PULL_REQUEST_TEMPLATE/motion.md
[demo]: .github/PULL_REQUEST_TEMPLATE/demo.md
[speed]: .github/PULL_REQUEST_TEMPLATE/speed.md
[asset]: .github/PULL_REQUEST_TEMPLATE/asset.md
