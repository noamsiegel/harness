# Design it twice

Use when alternative interfaces for the chosen deepening candidate would help resolve a real decision. Inspired by John Ousterhout's design-it-twice principle: the first design need not be the best.

## Frame the problem

Write a self-contained brief naming the relevant paths and callers, observed coupling, dependency categories, domain vocabulary, constraints, and acceptance checks. Include a small sketch of existing behavior without embedding a preferred new interface in every brief.

## Explore independent alternatives

Use fresh isolated read-only subagents when the host supports them. Give each a distinct design constraint and the same evidence. Without subagents, explore the same alternatives inline in separate passes, then compare them; state that they were not independent workers.

Choose constraints that differ materially, for example:

- Minimize the learning burden and number of entry points.
- Make actual extension needs easy without hypothetical configuration.
- Optimize the most common caller's path.
- Place the seam around an owned remote dependency when relevant.

Each alternative must provide:

1. Interface: types, parameters, invariants, ordering, errors, and performance constraints.
2. A real caller's usage example.
3. What the implementation hides and what remains the caller's responsibility.
4. Dependency and adapter strategy.
5. Tradeoffs, migration cost, and a behavioral acceptance check.

## Compare and recommend

Compare depth, locality, seam placement, and compatibility with actual callers. Verify decisive claims against source rather than treating agreement among workers as proof.

Recommend the strongest design with reasons. Propose a hybrid only when its parts fit a coherent interface. Resolve consequential tradeoffs through the host's approval prompt or an explicit chat reply before implementing.
