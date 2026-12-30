# Maps

`engine/map` (package `maps`) draws a town as a map, finds the way through it, and leads people there. It knows nothing
about any one town. `demos/navigate` shows all of it: `./stage run navigate`.

## The town

An `Atlas` holds everything a map can show. One unit is one metre, `x` goes east and `y` goes south, so a place on the map
is `maps.flat(position)` of a place in the world.

| Part | Holds |
| --- | --- |
| `streets` | Name, class (avenue, street, lane) and width. The class sets colour, speed limit and usual speed |
| `nodes`, `links` | Crossings, and the straight pieces of road between them. A link may be one-way, a bridge or part of a roundabout |
| `ground` | Land, fields, sand, water, pavement, parks and squares, drawn in this order |
| `plots` | Blocks with a yard and houses |
| `trees`, `places`, `districts` | What they say |

Rings have no dents and go clockwise as seen on the map. Call `Atlas.finish()` after the last road. `Atlas.whole()` tells
whether every place can be reached and left again by car.

## The way

`Atlas.route(from, ahead, goal, by)` finds the quickest route by time. Cars keep to one-way streets, prefer wide roads, and
lose time at turns, most of all to the left and when turning round. People on foot go anywhere.

`Guide` leads along a route. Call `go` with a goal and `tick` once per tick. It finds a new way after 0.7 seconds more than
20 metres off the route, and notices the arrival. `next` gives the coming turn, `metres_left` and `seconds_left` the rest.

## On the screen

| Type | Draws |
| --- | --- |
| `Mini` | The small map at the bottom left with street, speed limit, next turn and time left. It leans back and shows more at speed |
| `Screen` | The large map: list of places, zoom, goal, pins, three styles |
| `Atlas.paint` | Only the map, through any `Lens`, into any window of the screen |

A demo sets `session.yields` while its large map is open. Escape then reaches the demo as `BUTTON_BACK`.
