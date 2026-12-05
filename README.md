# EDEN — The God Experiment

A god game and artificial-life sandbox that runs in the browser. A few dozen people are placed in a generated world and left alone. Each one weighs hunger, thirst, tiredness, company and danger against their inherited nature and decides what to do next. Huts, settlements, families, tools, farming, belief, theft and war come from those decisions; none of it is scripted.

**Play it:** https://abhishek-hash01.github.io/eden/

You are the god of that world. You can watch, change the land, send rain or a meteor, speak to one person and make them your prophet, give a commandment, let a hundred years pass and read what happened, or walk the earth as one of the people.

- Nothing is sent anywhere. Worlds are saved in your own browser, and the game works offline after the first visit.
- Works with mouse and keyboard, and with touch on a phone or tablet.
- What people make is not picked from a list. They combine materials with a few operations and keep what works better than what they had.
- Farming, crafts, and settlements build toward scientific discoveries during ordinary play. Seed selection helps crops grow, ceramics increase food storage, irrigation helps crops during drought, and germ theory slows the spread of sickness.
- Era Jump advances the calendar by 1,000 to 10 million years. It estimates discoveries over the skipped interval and carries the current people and map forward. New discoveries appear in the Chronicle and apply when play resumes.

## What it does not do

- Detailed time skips run up to 1,000 years at a time. The browser steps about one simulated year per second at 500 people.
- A following fades within about fifteen years of its last prophet dying unless the god keeps tending it.
- No run so far shows natural selection separating harsh worlds from lush ones, and metal was smelted in one test world of three.

## Run it yourself

```
npm install
npm run dev        # the game at http://localhost:5173
npm test           # the rules of the simulation
npm run build      # static files in dist/, for any static host
```

Headless experiments: `npx tsx experiments/run.ts viability --seeds 10 --years 200` (see `CLAUDE.md` for the others).

## How it was made

Built in one sitting of about three hours with Claude Code (Claude Fable 5.2), from one prompt and four follow-ups. `docs/PLAN.md` is the plan it started from; `CLAUDE.md` is the running record of what was built and what was measured. `scripts/record/` holds the scripts that filmed the finished game and cut the video of the session.

## License

MIT. See `LICENSE`. The two typefaces shipped with the game, Inter and Spectral, are under the SIL Open Font License; their licence texts are in `public/licenses/`.
