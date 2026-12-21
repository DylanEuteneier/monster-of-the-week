// @ts-check
/** The board art's layout (layout D, a ring of five clusters round a central lake). Art only: the clusters ("region") shape the drawing, never the rules (designer, 2026-12-20); not read by the engine. */
export const LAYOUT_SUGGESTIONS = {
 "D": {
  "hexes": [
   {
    "q": 4,
    "r": 0,
    "loc": "military-facility",
    "region": "Badlands"
   },
   {
    "q": 3,
    "r": 1,
    "loc": "junkyard",
    "region": "Badlands"
   },
   {
    "q": 4,
    "r": 1,
    "loc": "caves",
    "region": "Badlands"
   },
   {
    "q": 1,
    "r": 3,
    "loc": "graveyard",
    "region": "Old Town"
   },
   {
    "q": 2,
    "r": 3,
    "loc": "beach-city",
    "region": "Old Town"
   },
   {
    "q": 1,
    "r": 4,
    "loc": "state-park",
    "region": "Old Town"
   },
   {
    "q": 3,
    "r": 2,
    "loc": "fallout-bunker",
    "region": "Coast"
   },
   {
    "q": 4,
    "r": 2,
    "loc": "shipping-docks",
    "region": "Coast"
   },
   {
    "q": 3,
    "r": 3,
    "loc": "lighthouse",
    "region": "Coast"
   },
   {
    "q": 1,
    "r": 1,
    "loc": "occult-camp",
    "region": "Woods"
   },
   {
    "q": 0,
    "r": 2,
    "loc": "sawmill",
    "region": "Woods"
   },
   {
    "q": 1,
    "r": 2,
    "loc": "lake-house",
    "region": "Woods"
   },
   {
    "q": 2,
    "r": 0,
    "loc": "weather-station",
    "region": "Mountains"
   },
   {
    "q": 3,
    "r": 0,
    "loc": "ski-resort",
    "region": "Mountains"
   },
   {
    "q": 2,
    "r": 1,
    "loc": "mine",
    "region": "Mountains"
   }
  ],
  "neighbours": {
   "Badlands": 2,
   "Old Town": 2,
   "Coast": 2,
   "Woods": 2,
   "Mountains": 2
  }
 }
};
