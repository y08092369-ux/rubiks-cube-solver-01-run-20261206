# Rubik's Cube Solver

A fast two-phase Rubik's Cube solver written in TypeScript, built for make.fun's
"Build the best Rubik's Cube solver, 6 December 2026" bounty ($150).

## How it works

Kociemba's two-phase search, implemented from scratch:

- **Cube model.** Cubies: `cp`/`co` for the 8 corners, `ep`/`eo` for the 12 edges.
  A face turn cycles only the 4 corners and 4 edges it moves, so a turn is cheap.
- **Phase 1** drives the cube into the subgroup where every corner and edge is
  correctly oriented and the four middle-slice edges sit in the middle layer.
  It searches with iterative deepening over the phase-1 depth, guided by pruning
  tables over the twist (3^7), flip (2^11) and slice (C(12,4)) coordinates —
  including combined tables that measure pairs of coordinates together, which
  prune far harder than the singles alone.
- **Phase 2** finishes the cube with the ten moves that stay inside the subgroup
  (quarter and half turns of U and D, half turns of R, F, L, B), guided by
  pruning tables over the corner permutation, the U/D-edge permutation and the
  slice permutation, plus their pairwise combinations.
- **Shortening.** It tries a 20-move solution first, then 21, then 22, and keeps
  shortening the best answer it has (down to 17 moves) while a shorter one
  turns up. A 30-move fallback stands by so a cube is never left unanswered.
- **Determinism and time.** Every budget is counted in search nodes, never in
  wall-clock time, so two runs write identical bytes. Each cube gets a node
  allowance of 2,000,000 (with 300,000 held back for the fallback), so the whole
  set of 10 stays well inside the 60-second wall even if every cube is hard.

## Practice result

`node cli/makefun.mjs grade-local --kit . --bot <this repo> --driver process`
on the kit's practice set:

- **Score 663,744** — all 10 instances answered, every solution valid.
  Per-instance points: 712, 592, 650, 556, 767, 592, 664, 756, 699, 650
  (solution lengths 20, 20, 20, 21, 19, 20, 21, 18, 19, 20 moves).
- House baseline (make.fun's two-phase 1.0.0): **585,405** on the same set —
  this entry beats it by 78,339 points.
- Wall time 16.7 s / 16.2 s over the two executions (28% of the 60 s budget),
  byte-identical outputs on the regrade.
- Entry size 24,089 bytes (one file: `main.ts`; the `LICENSE` is the kit
  starter's unchanged file).

## Run it

Requires Node.js 22 or later.

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

It reads one `cube.txt` per instance from the input directory (each file holds a
54-letter facelet string in U, R, F, D, L, B order) and writes a `solution.txt`
per instance into the output directory, with the moves separated by spaces.

## Layout

- `main.ts` — the whole solver: cube model, coordinate tables, pruning tables,
  and the two-phase search.
- `LICENSE` — MIT licence (the kit starter's file, unchanged).
