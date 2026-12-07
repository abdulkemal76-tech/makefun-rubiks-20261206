[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/abdulkemal76-tech/makefun-rubiks-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/abdulkemal76-tech/makefun-rubiks-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A two-phase (Kociemba-style) 3x3x3 solver written from scratch in plain
Node 22 JavaScript — no dependencies, nothing to install. One program
answers a whole set of 10 scrambled cubes in a single run, well inside the
60-second wall budget.

## How it works

- **Phase 1** drives the cube into the subgroup G1 (corners and edges
  oriented, the four UD-slice edges back in the slice) using twist, flip and
  slice coordinates, pruned by breadth-first tables — including the combined
  flip×slice and twist×slice tables.
- **Phase 2** finishes the cube inside G1 using corner-permutation,
  UD-edge-permutation and slice-permutation coordinates, pruned by combined
  perm×slice tables, using only U/D quarter turns and half turns.
- Instead of stopping at the first solution, it tries hundreds to thousands
  of phase-1 routes (ranked by their phase-2 lower bound) and keeps the
  shortest total, so solutions come out well under the 22-move first
  solution a plain two-phase search returns.
- Every search budget is a node count, never the wall clock, so two runs
  produce byte-identical outputs.

## Run it

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `/input/<id>/cube.txt` (54 facelets, Kociemba order, faces
U R F D L B) and writes `/output/<id>/solution.txt` with a short move
string in the half-turn metric.

## Practice-set score

On the kit's practice set: **640,600** (10/10 answered, average 20.3 moves,
~7 s for the whole set), against the house baseline's 585,405.

Entry for the make.fun bounty
[Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206).
