# Codebase design

Design deep modules: useful behavior behind a small interface, placed at a clean seam and testable through that interface. Seek leverage for callers and locality for maintainers.

## Vocabulary

Use these terms consistently for architecture. Keep existing identifiers and domain terms when quoting source.

- **Module:** something with an interface and an implementation. It can be a function, class, package, or cross-tier slice; the word does not prescribe size.
- **Interface:** everything a caller must know to use the module correctly: types, invariants, ordering, errors, configuration, and performance. A type signature alone is not the whole interface.
- **Implementation:** what the module hides. Distinguish it from an adapter: an adapter describes a role at a seam, not how much code it contains.
- **Depth:** leverage at the interface, the useful behavior a caller can exercise relative to what it must learn. Do not measure it by implementation line count.
- **Seam:** a place where behavior can vary without editing the calling logic, following Michael Feathers' terminology. Seam placement and adapter design are separate decisions.
- **Adapter:** a concrete realization of an interface at a seam, such as a network client or an in-memory test implementation.
- **Leverage:** the capability callers gain per unit of interface knowledge. One implementation pays back across many callers and tests.
- **Locality:** change, knowledge, bugs, and verification concentrate in one place rather than spreading across callers.

A shallow module exposes nearly as much complexity as its implementation handles. A deep module hides meaningful complexity without hiding necessary guarantees or errors.

## Principles

- **Apply the deletion test.** If deleting the module makes complexity disappear, it was pass-through. If that complexity reappears across callers, the module earns its keep. Distinguish removing needless work from merely relocating it.
- **Use the interface as the test surface.** Tests should exercise the guarantees callers rely on. If tests must reach past it, reconsider the module shape before exporting internals solely for tests.
- **Require actual variation or locality gain.** One adapter is a hypothetical seam; two justified adapters make the variation concrete. Do not invent an unused adapter to satisfy a counting rule.
- **Keep internal seams internal.** A deep module may contain small functions or private seams. It need not expose those seams to callers.
- **Prefer a smaller learning burden.** Reduce entry points, simplify parameters, and centralize repeated knowledge. Do not hide meaningful authorization, errors, or performance constraints behind vague convenience methods.

## Testability

Accept dependencies rather than constructing hidden clients in core logic. Prefer explicit inputs and returned results where practical; keep necessary effects behind a clear interface. Test public outcomes with production-faithful adapters, not implementation details.

Depth is not a ratio of code lines. Longer code, fewer files, or more interfaces alone proves nothing. Show which knowledge stops leaking and which caller behavior becomes easier to change and test.
