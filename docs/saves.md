# Saves

A demo says what has to be kept. `engine/save` turns that into a `.slop` file, `engine/stage/saves.blood` handles the
menu, the slots and autosave, and the hosts put the files on the disk.

```
 demo                     session                      host
 save() -> save.File -->  slots, menu, autosave  -->   1.slop ... 7.slop, or localStorage
 load(file)          <--  checks, backups        <--   all files, once, at the start
```

## Making a demo savable

`./stage new` makes demos that can already be saved. For an older one:

1. Add `Dep { name: "save", caps: [] }` to its `package.blood`.
2. Copy `exports.blood` from `demos/empty_room` and put the demo's own name in it, twice. If the demo exports more than
   `empty_room` does, such as `stage_model`, keep those functions.
3. Implement `stage.Keeps`. `demos/empty_room/demo.blood` is the smallest example, `demos/heights/saves.blood` a real one.

Rules for `Keeps`:

- **Save facts, not machinery.** Where someone stands, not how far a recording of a step has played.
- **Give things names**, not positions in a list. A level that was edited since then still finds them.
- **`load` reads everything that can fail first**, and only then changes the demo. A refused save changes nothing.
- **Leave out what the code knows**, such as the weight of a crate. Then tuning also reaches old saves.

## Changing what is saved

| Change | What to do |
| --- | --- |
| A new field | Write it, and read it with a value for old saves: `g.number("health") ?? 100.0` |
| A field that is no longer needed | Stop writing it |
| Another name, unit or meaning | Raise the version of its block and write an upgrade |
| A new block that old saves lack | Read it only if it is there: `f.open(...)` fails with `Incomplete` |

An upgrade gets the data and the version it has to leave behind. It runs once for each version in between:

```blood
const PLAYER_VERSION: u64 = 3

priv fn upgrade_player(mut g: save.Group, from: u64) {
    if from == 1 { g.rename("cash", "money") }
    if from == 2 { g.set_whole("health", 100) }
}

let player = f.open("player", PLAYER_VERSION, upgrade_player)?
```

Before raising a version, copy a save of the old one to `demos/NAME/saves/`. `./stage check` loads all of them on Mac and web.

## Playing

- SAVE and LOAD are in the menu, with five slots. Replacing a save and loading one ask for a second press.
- Play saves itself every two minutes, and on leaving after at least ten seconds. There are two autosaves: a session
  only writes to the older one, so the last session's stays.
- In `heights` everyone stands with empty hands after loading. Whoever was climbing is on top already
  (`Walker.lands_at`), and what they carried drops from where it was.

## Commands

```sh
./stage saves heights            # list them
./stage saves heights 2          # everything in slot 2, as text
./stage run heights --load 2     # begin there; also for shot, sheet, record and compare
./stage shot heights --load demos/heights/saves/1.slop
```

## Where the files are

| Host | Place |
| --- | --- |
| Mac | `~/Library/Application Support/Slop Theft Auto/saves/DEMO/` |
| Mac, in an agent's folder | `out/saves/DEMO/` in that folder, so that tests leave the real saves alone |
| Web | `localStorage`, as `stage/DEMO/saves/SLOT` |

Slots 1 to 5 are the player's, 6 and 7 the autosaves. The Mac writes a new file completely before it takes the old one's
place, and keeps the one before as `N.slop.old`. If `N.slop` is missing or damaged, that one is used. The web has no such copy.

## Why saves fit with replays

Everything about a demo has to follow from its seed and its input. So the host hands over all files before the first
tick, and saving and loading then happen inside a tick, from memory. Live reload runs the same input again and gets the
same saves and loads. A video made from `--input` starts without saves; add `--load` if the recording did.

## The format, version 1

Little endian. A varint has 7 bits in each byte, lowest first, and the top bit says that more follow.

| Part | Holds |
| --- | --- |
| Header, 20 bytes | `SLOP\r\n\x1a\n`, format version, size of the file, CRC-32 of everything except this last word |
| Names | Varint count, then each name: varint size, UTF-8. Everything below refers to names by number |
| About | A group: `demo`, `title`, `played` in ticks, `order`, which goes up with each save |
| Blocks | Varint count, then for each: name, version, group |

A group is a varint count of fields, each a name, a kind and a value:

| Kind | Value |
| --- | --- |
| 0 flag | One byte |
| 1 whole number | Varint with the sign in the lowest bit |
| 2 number | 32-bit float |
| 3 text | Varint size, UTF-8 |
| 4 numbers | Varint count, 32-bit floats |
| 5 list | Varint count, then kind and value of each |
| 6 group | A group |

Reading never traps, whatever the bytes are. It refuses files with a wrong size or checksum, floats that are not a number,
and more than 16 groups inside each other. New fields and blocks need no new format version; a new kind does.
