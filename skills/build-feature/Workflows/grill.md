# Grill the idea

1. Read the build request, applicable repository guidance, relevant source and existing behavior. Search for an adequate existing feature or skill before proposing new code.
2. Read and follow the installed `grilling` skill from [mattpocock/skills](https://github.com/mattpocock/skills/tree/main/skills/productivity/grilling) for the interview; its method remains upstream, not duplicated here.
   If `grilling` is unavailable, investigate accessible facts and ask the remaining material decisions with context, distinct options and recommendations until none remain open.
3. Establish the intended user, problem, outcome, scope boundaries, constraints and observable acceptance checks. Retain the confirmed decisions and reasons, unresolved questions and source references for the aligned spec. Peer answers, silence and inferred preferences are not user decisions.
4. For authorized glossary or ADR updates, follow the installed `domain-modeling` skill from [mattpocock/skills](https://github.com/mattpocock/skills/tree/main/skills/engineering/domain-modeling); if unavailable, follow the repository's record conventions. Neither skill authorizes implementation, external changes or unrequested documentation writes.
5. Do not advance while any product, scope or other material question remains open, including when the interview stops early. A fixed question count or round limit does not establish alignment.
6. When no open questions remain, record `advance grill --evidence '{"open_questions":[]}'` and run check. Move to the one [aligned-spec approval](align.md); that approval confirms shared understanding. Do not implement while the idea is unsettled or before that approval.
