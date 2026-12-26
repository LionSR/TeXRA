"""Finite illustration, not a proof or a measurement of agent performance.
Run with Python 3 (standard library). Labels distinguish graphs.
"""

from collections import Counter
from fractions import Fraction as F
from itertools import combinations


def connected_graphs(n):
    pairs = list(combinations(range(n), 2))
    for mask in range(1 << len(pairs)):
        adj = [set() for _ in range(n)]
        for bit, (i, j) in enumerate(pairs):
            if mask & (1 << bit):
                adj[i].add(j)
                adj[j].add(i)
        seen = {0}
        todo = [0]
        while todo:
            for i in adj[todo.pop()] - seen:
                seen.add(i)
                todo.append(i)
        if len(seen) == n:
            yield adj


def step(adj, x, rule):
    y = []
    for i, neighbors in enumerate(adj):
        scale = {'plain': len(neighbors), 'lazy': 2 * len(neighbors),
                 'uniform': len(adj)}[rule]
        y.append(x[i] + sum(x[j] - x[i] for j in neighbors) / scale)
    return y


path = [{1}, {0, 2}, {1}]
x = [F(0), F(1), F(0)]
assert step(path, step(path, x, 'plain'), 'plain') == x
assert step(path, x, 'plain') != x
assert step(path, x, 'lazy') == [F(1, 2)] * 3
assert step(path, x, 'uniform') == [F(1, 3)] * 3

# Check conservation on every basis vector. For these connected graphs,
# convergence from every start is equivalent to primitivity. Test the latter
# by exact reachability at the Wielandt bound, not a floating-point cutoff.
for n in range(2, 6):
    counts = Counter()
    for graph in connected_graphs(n):
        degrees = list(map(len, graph))
        for name in ('plain', 'lazy', 'uniform'):
            weights = [1] * n if name == 'uniform' else degrees
            mean = True
            for i in range(n):
                y = step(graph, [F(int(i == j)) for j in range(n)], name)
                assert min(y) >= 0 and max(y) <= 1
                assert sum(w * v for w, v in zip(weights, y)) == weights[i]
                mean &= sum(y) == 1
            support = [s if name == 'plain' else s | {i} for i, s in enumerate(graph)]
            reach = [{i} for i in range(n)]
            for _ in range((n - 1) ** 2 + 1):
                reach = [set().union(*(support[j] for j in row)) for row in reach]
            converges = all(len(row) == n for row in reach)
            result = ('mean' if mean else 'weighted') if converges else 'periodic'
            counts[name, result] += 1
    print(n, 'vertices; counts (mean, weighted only, periodic):')
    for name in ('plain', 'lazy', 'uniform'):
        print(name, tuple(counts[name, k] for k in ('mean', 'weighted', 'periodic')))
