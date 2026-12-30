# Light

A demo that shows models can have its indoor light worked out beforehand. `tools/light` does it, with no code outside
this repo, and `./stage` runs it when the scene, the materials or the tool changed. The result is kept in `out/light/`.

## What is worked out

- **Probes**: points on a grid. For each, the light that arrives from every side, after up to nine bounces, as an average
  direction and a brightness for red, green and blue. Each also knows how far it sees in every direction, so a wall keeps
  light on its own side.
- **Room pictures**: what a room looks like all around from its middle, at five degrees of blur. Floors, marble and brass
  reflect them. The reflected ray is first followed to the wall, so reflections stay in place as the camera moves.
- **Lamp distances**: how far each lamp shines in every direction, which gives lamp shadows at almost no cost.

Every source is kept apart: two halves of the sky, each sun direction, each group of lamps. The shaders add them up for the
moment shown, so the hour can change and lamps can be dimmed without working anything out again. Moving a wall needs a new run.

## Why this way

Tracing rays in every picture would need two very different versions for Metal and WebGPU, and would be noisy. A lightmap
needs a second, unfolded set of texture coordinates for every part. Probes need neither, light people as well as walls,
and give the same picture on both hosts.

## Using it

1. Fill a `stage.Lighting`: the copies that block light, the sun directions, the lamps, one `ProbeBox` for each room and a
   coarse one for the street, and one `Room` for each room that is a plain box.
2. Offer it to `./stage` as `stage_light`, next to `stage_model` (see `demos/light_room/exports.blood`).
3. In `draw`, call `f.light(lighting, power)` with the strength of each lamp group. `Mood.adapt = 1` lets the picture
   brighten indoors and in the evening, as a camera would.

Keep probe boxes about 0.1 m away from walls, 0.4 m apart in rooms and 2 m apart in streets.

## Units

Sun strength 1.12 and sky strength 0.45 make a clear noon. Lamps use the same scale, so a real bulb is near 0.001.

Light is counted by what a white wall sends back: 1 lux is 0.000019. `engine/stage/units.blood` turns real values into it:
`sun_lux`, `sky_lux`, `candela` for lamps, `nits` for things that glow, and `exposure_value` for the camera. From noon to night
the camera moves by 11 to 12 steps; lamps and signals keep their strength and only look brighter.

A glowing part (`building.GLOW`) sends out three times its row's colour times its tint. `streets.glow` finds the tint for a
colour and a brightness in candela per square metre: 6400 for a traffic light, 24 000 for the tube of a street lamp.

## The open sky

With `Mood.open_sky`, the direction of the sun decides every colour: the sky, the sun, distance haze, clouds, and the light
that all of them throw on the scene. `air.wgsl` holds the numbers of the air, `atmosphere.wgsl` works out four small pictures
from them, and `sky.wgsl` reads those. The method is Hillaire's of 2020. Three colours stand for the whole spectrum; the
numbers were fitted so that they give the sky that 23 wavelengths give.

The sun and sky strengths of a `Mood` stay what they were: the light that reaches the ground. `stage.daylight(sun)` gives
the real strengths of a clear day for any height of the sun, from noon to night. For dusk, lower the sun: a high sun with a
small strength gives a dim noon.

Clouds move with the tick, so every host shows the same ones. They dim the sun where their shadow falls. A cloud needs some
minutes to reach the sun, so short tours stay in full light. At night the lamps of a city light the clear air (0.03 lux on
the ground), and clouds ten times as much. Below the horizon, where nothing is built, plain ground goes on into the haze.

Light worked out beforehand knows two skies, one bright at the horizon and one bright straight up. `sky_low` and `sky_deep`
are the amounts of each that come closest to the real sky and give the same light on open ground. No new run is needed when
the sky changes.

## Limits

- Light changes smoothly between probes, so shade smaller than about 0.4 m comes only from contact darkening.
- Doors and curtains that move do not change bounced light.
- Room pictures do not show people. The flat mirror does.
