#!/usr/bin/env python3
"""Writes rounds.js: how many rounds each loop of each scenario runs.

The rounds are fixed work. They are the same in every engine and on every machine, so that a faster engine gets
smaller times and finishes the suite sooner. They were chosen once, from results of the suite that gave the time of
one round, so that each loop took about TARGET_MILLISECONDS in Ladybird at the time.

Do not write the table again to follow an engine that got faster: that would hand the time it saved back. Run this
for a new scenario, and keep the rounds of the scenarios that are in the table.

    tools/rounds.py RESULTS.json [RESULTS.json ...] > rounds.js

RESULTS.json is an output file of run.py from a suite that reports milliseconds for 1000 rounds of each loop.
"""

import json
import sys

TARGET_MILLISECONDS = 4
FEWEST_ROUNDS = 5
MOST_ROUNDS = 20000


def nice(rounds):
    """The nearest of 1, 2 and 5 times a power of ten."""
    best = FEWEST_ROUNDS
    power = 1
    while power <= MOST_ROUNDS:
        for step in (1, 2, 5):
            candidate = step * power
            if FEWEST_ROUNDS <= candidate <= MOST_ROUNDS and abs(candidate - rounds) < abs(best - rounds):
                best = candidate
        power *= 10
    return best


def main():
    microseconds = {}
    for path in sys.argv[1:]:
        with open(path) as file:
            for key, entry in json.load(file)["ReflowBench"].items():
                if key != "_total":
                    microseconds.setdefault(key, []).append(entry["time"]["mean"] * 1000)
    table = {}
    for key, values in microseconds.items():
        one_round = max(sum(values) / len(values), 0.5)
        is_flush = key.endswith("+flush")
        entry = table.setdefault(key.removesuffix("+flush"), [None, None])
        entry[1 if is_flush else 0] = nice(TARGET_MILLISECONDS * 1000 / one_round)
    print('"use strict";')
    print()
    print("// How many rounds the read loop and the flush loop of each scenario run, by category and id. See")
    print("// tools/rounds.py: the rounds are fixed work, and are not to be written again to follow an engine that got")
    print("// faster.")
    print("ReflowBench.rounds = {")
    for scenario in sorted(table):
        read, flush = table[scenario]
        print(f'    "{scenario}": [{read}, {flush}],')
    print("};")


if __name__ == "__main__":
    main()
