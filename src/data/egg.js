// Copy for the egg minigame, one entry per stage (0–5).
// {T} = goal time, {H} = when the clock hides, {r} = result label, {b} = result hint,
// {go} = how to pull the eggs out (rules card only: the keys, or "tap" on touch).
// `enter`: Enter/Space (with the egg selected) or a click advances this stage. After the
// start, `prompt` labels the hero's button under the pot.
export const eggStages = [
  {
    prompt: "start",
    enter: true,
    title: "cook me an egg",
    sub: "soft-boiled, drop it in, pull it out at exactly {T}",
  },
  {
    prompt: "bringing it to a boil…",
    title: "cook me an egg",
    sub: "waiting for a rolling boil…",
  },
  {
    prompt: "pull them out",
    enter: true,
    title: "pull it at {T}",
    sub: "the clock disappears at {H}, count the rest yourself",
  },
  {
    prompt: "",
    title: "into the ice bath",
    sub: "stopping the cooking",
  },
  { prompt: "", title: "let's see…", sub: "" },
  {
    prompt: "play again",
    enter: true,
    title: "{r}",
    sub: "{b}",
  },
];

export const eggTypes = ["runny", "jammy", "perfect", "firm", "hard-boiled"];

// Rules card shown before the first round of a visit ({T} goal, {H} when the clock hides,
// {go} "click, [↲] or [space]", or "tap" on a touch screen: Hero.jsx).
export const eggRules = [
  "the stove heats the water, the eggs go in on start!",
  "pull them out at exactly {T}: {go}",
  "the clock hides at {H}, count the rest in your head",
  "then an ice bath, and the moment of truth",
];
