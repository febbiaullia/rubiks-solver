# Rubik's Cube Solver

![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)
![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/febbiaullia/rubiks-solver/rank.svg)
![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/febbiaullia/rubiks-solver/reward.svg)

A Kociemba two-phase Rubik's Cube solver in TypeScript (Node 22), built for
make.fun's "Build the best Rubik's Cube solver" bounty.

## How it works

- Cubie model (corner/edge permutation + orientation) parsed from the
  54-letter facelet string in Kociemba order (U R F D L B).
- Coordinates: twist, flip and slice for phase 1; corner permutation, UD-edge
  permutation and slice permutation for phase 2.
- Move tables and BFS pruning tables (twist×slice, flip×slice,
  corner×slice-perm, edge×slice-perm) are generated at startup.
- IDA* search: phase 1 reaches the G1 subgroup, phase 2 finishes with the
  ten G1 moves. The solver keeps the best complete solution found and uses
  its remaining per-cube time budget to search for shorter ones.
- Every solution is verified against the cubie model before being written.

## Run

```
MAKEFUN_INPUT_DIR=<input> MAKEFUN_OUTPUT_DIR=<output> node main.ts
```

Reads `<input>/<id>/cube.txt` for every instance and writes
`<output>/<id>/solution.txt` (moves separated by spaces, half-turn metric).

On the kit's practice set it solves all 10 cubes in 16–22 moves and scores
641,301 against the house baseline's 564,967.
