# Deepening safely

Classify dependencies before choosing the new seam or testing strategy.

## Dependency categories

1. **In-process:** pure computation or in-memory state. Consider consolidating behavior and test it directly through the new interface. Preserve ordering, state lifetime, and concurrency semantics.
2. **Local-substitutable:** a dependency with a realistic local stand-in, such as an embedded database or isolated filesystem. Test through the module's interface with that stand-in. Check fidelity for the behavior at issue; a substitute does not establish production equivalence by itself.
3. **Remote but owned:** another deployed module under the project's control. Keep domain logic in the deep module, with transport supplied through an adapter. An in-memory test adapter and a production HTTP, RPC, or queue adapter can justify the seam. Include transport-contract checks where those semantics matter.
4. **True external:** a third-party system outside the project's control. Inject an adapter at the seam and use controlled test responses. Keep contract or integration checks distinct from offline behavioral tests; a fake cannot prove live reachability or authority.

## Seam discipline

A single-adapter port can be needless indirection. Justify the seam through actual variation or locality gain, commonly production and realistic test adapters. Do not expose private seams only because tests use them.

## Replace tests without losing coverage

- Test observable behavior at the deepened module's interface.
- Map existing assertions to the guarantees they protect before removing tests.
- Replace tests tied to deleted shallow modules only after the new tests cover their valuable behavior, including error paths, ordering, authorization, and data-loss prevention.
- Retain valuable checks that exercise a distinct contract. Do not delete a failing test merely because consolidation changed its setup.
- Run focused checks against the changed interface and its callers. Separate observed results from proposed or unavailable integration checks.
