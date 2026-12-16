# Asset dependency list

For t1 to pass to the asset agent before slice 2 (f12). Folds in the asset agent's tracker (`asset-requests.json`, release 2.0.1).

## TL;DR

**Package 2.0.1 covers slice 1. Slice 1 needs no fallback for rail stock, station pieces, boardwalk modules, telegraph poles, scenery entrances or vegetation. Four requests stay open, and none blocks slice 1: modular bridge pieces, more industry, the wagon and stagecoach as separate models, and flag pivots. One new question is about how fast the 0.5 m wheels turn. The 2.1.0 schema is still a proposal. Two new requests (items 7 and 8) are for the town structure (round 2): the Victorian head building Joshua asked for, and the terminal pieces.**

- **Pinned:** `town-models-2.0.1.zip`, SHA-256 `58d55ca1d0240ec68b40e3421ac3e8f6f573f649f5d5eea52ce2370ac3371c66`. 140 models. The manifests stay on schema 2.0.0. I checked the hash on disk on 2026-12-14.
- **Companion file:** `asset-capabilities.json` (release 2.0.1). It holds sizes in meters, sockets, truck pivots, wheel diameters, light slots, clips and triangle counts. Slice 1 reads it in place of a 2.1.0 schema.

## What I need from you

1. **Pass the open requests and the wheel question below to the asset agent before slice 2.**
   - Recommended: yes, in the order shown.
2. **Review the 2.1.0 schema proposal as its own item.** It stays separate from this list.
   - Recommended: no rush. The capability file covers slice 1 and slice 2 until then.

## Slice 1: what it uses from 2.0.1 and what is still a fallback

- **Uses from the package (226 placements, none missing, none scaled):**
  - Storefronts on Main Street at the stage each effort first appeared at, with alternate elevations.
  - Ambient businesses: general store, saloon, hotel, livery, theater, boarding house.
  - Civic square: town hall, courthouse, telegraph office. Church and school.
  - Homes and cabins on the residential edge.
  - Depot, freight shed, foundry, ore bins, woodpile, coal stage, station tank, water column.
  - Boardwalk modules (`walk-straight`, `walk-steps`).
  - Survey tripods on surveyed lots, hitch troughs at the street edge.
  - Draft horses for the two wagon teams; passenger, porter and worker on the walks.
- **Uses from the capability file:**
  - Footprints in meters (`sizeMeters`), and the manifest name for a model whose id differs (`foundry-railroad-town` is `foundry`).
  - The example consist, car lengths and truck pivots for the train sweep check.
  - Facing (`forward`) for horses and walkers.
- **Still a fallback:**
  - Wagons: code-built beds on spoked wheels (request 2, road-vehicles).
  - Rail and road bridges: code-built decks and bents (request 1, bridge).
  - Figures stand still in their rest pose. Animation is slice 2.
  - Telegraph poles and wires are not placed yet (slice 2).
  - No light slots, sway or wheel turning yet (slice 2).

## Delivered in 2.0.1 (tracker status: delivered)

| Tracker id | What arrived | Slice 1 use |
| --- | --- | --- |
| stock | Engine 6.2 m (`road-engine`), tender 2.8 m, freight car and passenger coach with 7.5 m between coupler pins. The combined 9 m `steam-locomotive` is kept for compatibility. Truck pivots and wheel diameters are in the capability file. | The 39 m consist as delivered (engine, tender, freight car, coach, freight car, coach) sizes the station straight and the train envelope check. Movement is slice 2. |
| station | Porter, passenger, conductor, clock, baggage cart, shelter, parcel scales, freight pallet, water column, coal stage, station tank and freight shed | Footprints for the station areas: passenger, freight and servicing. |
| street | Two more elevations for each of the five storefront types. The city bank's alternate has a 9 m frontage. | Varied storefronts and frontages on Main Street (12 m between walks). |
| walks | Five 1.5 m boardwalk modules (straight, corner, steps, ramp, alley), 0.30 m high, with `Deck_N/E/S/W` sockets | Walks built from modules, with steps, ramps and alley gaps. |
| telegraph | Line, repaired, corner, junction, terminal and railway poles. Wire sockets `Line_A` and `Line_B`. A service bracket and the office's `Wire_service_L/R`. | Slice 1 reserves the utility corridors (shown in the diagnostic view). Poles, wires and sag are slice 2. |
| vegetation | Pine sapling and snag, willows, deadwood, granite ledges, cattails, sagebrush, sway weights (`_SWAY`) in the trees | Vegetation by terrain, kept clear by canopy width. Sway is slice 2. |
| actors | Drink and carry-luggage clips, revised horse and cattle, continuous wing surfaces | Slice 2 (life). |

Also in the package: scenery buildings with `attach:entrance` sockets (houses, cabins, general store, saloon, hotel, livery, church, school, boarding house, theater), the town hall and courthouse for the civic square, light slots per pane, porch lantern and wall lamp.

## Still open (to pass on)

| # | Tracker id | Status | Request | Until it arrives |
| --- | --- | --- | --- | --- |
| 1 | bridge | pending | Modular rail and road decks, bank bearings, piers and bents up to 4 m, checked against t1's bridge brief. The delivered `timber-road-bridge` (7.5 x 3.75 m) fits one site only. | Code-built rail trestle and road decks, as today. |
| 2 | road-vehicles | pending | Freight wagon and stagecoach as separate GLBs with wheel nodes and a roll clip. The wagon in the asset sample is scene geometry. | Code-built wagon and coach, as today. Not needed in slice 1. |
| 3 | industry | pending | A mine head, a sawmill and an industrial warehouse. | The foundry, ore bin, freight shed and woodpile make up the industrial yard. |
| 4 | wind | partial | Separate pivots on flags. Tree weights and the saloon's hanging sign pivot are in. | Flags stay still. |
| 5 | schema | proposal | 2.1.0 as an additive extension: truck pivots, wheel data, sockets, light slots and wind pivots written into the schema. My draft for review: `manifest-2.1.0-draft.md`. | Read from the capability file. Keep 2.0.0 import working. |
| 6 | (new) | not tracked | The wheel roll question under "Notes" below. | Turn wheels from the wheel data. |
| 7 | (new) | not tracked; for the town structure (round 2), not slice 1 or 2 | The terminal's head building, from Joshua (2026-12-15): a Victorian main-street station like `~/notes/sessions/2026-12-15/town/refs/station-building-victorian.png`. Mansard roof with a clock tower and a flag, brick ground floor, green iron and glass canopies. Footprint about 36 x 15 m, facing Main Street, with the concourse and buffer stops on its track side. | The delivered `depot` (12 x 6 m). Nothing is built until Joshua approves the town structure. |
| 8 | (new) | not tracked; for the town structure (round 2) | Terminal pieces: buffer stops, platform canopies in the same iron and glass as item 7 (for 45 m platforms), a one-road loco shed (about 8 x 26 m, first build), and a carriage shed (about 8 x 26 m, first build; was 8 x 22 m, later, until Addendum 12 answer 5). The goods shed can be the delivered `freight-shed` at first. | Code-built buffer stops; `platform-shelter` for canopies; no sheds. |
| 9 | (new) | not tracked; for the town structure (round 4, Addendum 13 answer 2), first build | A 12 m engine turntable behind the loco shed, at the end of the loco siding: a hand-pushed deck turntable for one engine and tender (the package's `road-engine` 6.2 m and `coal-tender` 2.8 m, 9 m together). Stone-lined pit 12 m across with a rail ring, a deck girder with one track and push bars at both ends. One `rotate` pivot node at the pit center, the deck track along +z at 0 degrees, rail gauge and head height matching the package's track. Used to turn the engine so it always runs engine first; without it the engine runs tender first on alternate trips. | A code-built pit and deck from the track pieces. Nothing is built until Joshua approves the town structure. |

## Notes for the asset agent

- **Truck pivots: none needed.** Every car, the tender and the engine list their pivots in the capability file (cars at ±2.665 m, tender at 0.78 and -0.84 m, engine leading truck at 2.225 m).
- **Wheel rolls: one question.** Every roll clip advances π m per cycle. That matches a 1 m wheel turning once, which fits the engine's drivers. The cars, the tender and the leading truck have 0.5 m wheels, which travel π/2 m per turn. Either their clip turns the wheels twice per cycle, or they turn at half their true rate. The planner can turn wheels from the wheel data instead of the clip. Please say which you intended.
- **Frame rate.** By t1's relay, the asset preview averaged 59.9 fps with several 33.4 ms frames. That misses f11. Triangle counts are high on a few models: the draft horse at 23.0 k, the engine at 20.3 k, general stores at 13 to 14 k, the town hall at 14.1 k. If the sample misses f11, the first request is lighter versions of these models.
