# Script structures

Load at structure selection, not at skill startup. These are editorial adaptations, not validated learning prescriptions or claims that creators follow rigid formulas. Percentages are starting budgets, sum to 100 per template, and include visual holds. Preserve necessary safety and outcome coverage instead of speeding speech to fit.

## Shared opening contract

Every video, including each independently shareable episode, has a readable title at 0-3 s and spoken topic/category by about 10 s. Show the subject itself by 6 s; a title may overlay it. For task-teaching how-tos, show the real app screen by 3 s with no standalone opening title card; use the [five-part how-to default](references/howto-best-practices.md#recommended-default-structure) instead of forcing an explanation template. By 30 s state the practical reason to care and the affected people/workflows. A mystery can withhold the answer, never the subject. A roadmap is one sentence or a labeled map, not a list of unexplained mechanisms. These are house editorial requirements, not observations of every reference video.

Select structure separately from tone and depth. Default visuals are Apple Developer/WWDC clarity plus 3Blue1Brown continuity, with no kinetic typography; a concise opening can still introduce a slow system tour. Use original phrasing, graphics and synthetic narration, not copied jokes, branding or a creator's voice.

## S1. Compressed definition: 'X in 100 seconds'

- Types: one tool/concept introduction; 60-120 s orientation, not complete operational training.
- Beats: title + category + what X does (8%) -> recognizable problem + who needs it (17%) -> one causal model/contrast (30%) -> smallest concrete example or usage (30%) -> fit, boundary and recap (15%).
- Must contain: a meaningful definition before jargon; one workload; input -> operation -> result; one limitation. No history detour before relevance.
- Fit: strong for a short introduction; poor for many authority/reliability conditions. The label is not a runtime guarantee: the observed DuckDB upload lasts 2:22.
- Source: Fireship, [DuckDB in 100 Seconds](https://www.youtube.com/watch?v=uHm6FEb2Re4), 2025-08-14. Ratios are our adaptation.

## S2. Curious concept: concrete puzzle -> model -> transfer

- Types: conceptual intuition, misconception correction, 3b1b-curious explanation.
- Beats: title + concrete question + relevance (15%) -> familiar case and audience's likely prediction (15%) -> construct one visual model step by step (35%) -> change a condition and predict (20%) -> resolve the puzzle, state model limits and next use (15%).
- Must contain: a visible object before its notation, why the rule follows, and a case not identical to the demonstration. Never hide what the video is about to create suspense.
- Fit: strong for 2-8 min concept videos; compress to one puzzle for 90 s. Poor for a release announcement or urgent incident briefing.
- Source: 3Blue1Brown, [Vectors, what even are they?](https://www.3blue1brown.com/lessons/vectors/), 2016-08-06: concrete interpretations, geometric operations, then abstraction. This template is not a claimed canonical 3b1b formula.

## S3. System tour: what -> why -> scope -> map -> mechanism

- Types: how a system works; onboarding engineers who will use it.
- Beats: title (2%) -> one-sentence what (4%) -> evidenced stakes/failure (8%) -> who/what is affected and boundary (6%) -> roadmap/component-flow map (5%) -> end-to-end scenario (35%) -> changed condition, failure path and safe operation (25%) -> map recap and first action (15%).
- Must contain: real number with measurement provenance if available, concrete failure story, affected actor/workflow, input -> routing/state change -> consequence. Distinguish what happens from what is guaranteed. When numbers are unavailable, use verified qualitative stakes and say what remains unknown.
- Timing: for videos longer than 2 min, cap these first five beats at 30 s and reallocate saved time to the scenario. For short videos, title/what/why/affected remain inside 30 s. Ratios never justify a minute of preamble.
- Fit: default for technical explanations. Layering permits a standalone 60-90 s model followed by optional chapters; mechanisms must not be prerequisites for the overview's conclusion.
- Sources: Mehul Mohan, [LLM Internals Explained](https://www.youtube.com/watch?v=CwTeSDZSUxM), 2026-02-09; [Diataxis: explanation](https://diataxis.fr/explanation/), accessed 2026-11-24. Title/why/affected ordering is this skill's editorial rule, not a quotation of those sources.

## S4. Before-after-bridge: problem -> desirable result -> causal bridge

- Types: problem/solution, workflow improvement, feature demonstration.
- Beats: title + current situation/affected user (10%) -> concrete failure and measured cost (20%) -> desired after-state using the same example (15%) -> bridge demonstrated step by step (35%) -> contrast, limitations and next action (20%).
- Must contain: comparable before/after conditions; a causal account rather than two unrelated screenshots; evidence for claimed improvement. Do not invent a success metric or imply a redesign caused an unmeasured gain.
- Fit: strong for 60 s to 5 min. Poor for a neutral comparison if it presupposes the winning answer.
- Sources: [Buffer: Before-After-Bridge](https://buffer.com/resources/copywriting-formulas/), 2024-05-23, section 3; Fireship's [Postgres explainer](https://www.youtube.com/watch?v=3JW732GrMdg), 2025-03-04, is an observed problem-to-alternative opening, not proof of effectiveness.

## S5. Story spine / miniature journey

- Types: a real engineering change, discovery or failure with an actor whose understanding changes.
- Beats: Once upon a time: actor + world + subject (10%) -> Every day: normal workflow + stakes (10%) -> But one day: disruption (15%) -> Because of that: connected attempts/consequences (35%) -> Until finally: resolution and evidence (20%) -> Ever since then: changed practice + limits (10%).
- Must contain: causal links, not a chronology joined by 'and then'; facts must remain facts. Mark invented characters/scenarios. State subject/relevance in the opening even if resolution is delayed.
- Fit: good for a 3-8 min origin/incident story. A compact spine can fit 90 s; a full monomyth with ceremonial stages is a poor fit for a 2-minute tool explainer. Do not manufacture villains, trials or redemption.
- Sources: creator Kenn Adams explains the eight-starter [Story Spine in NPR](https://www.npr.org/transcripts/nx-s1-5750619), 2026-06-23. Pixar popularized it; Pixar did not originate it. The distinct Campbell monomyth has separation -> initiation -> return; [Joseph Campbell Foundation](https://www.jcf.org/learn/joseph-campbell-heros-journey), accessed 2026-11-24, explicitly warns against treating every variation as mandatory sequential steps. The two models are related storytelling options, not synonyms.

## S6. And-But-Therefore

- Types: one causal argument, research finding, short rationale for a fix.
- Beats: title + AND: two relevant observable facts and affected audience (20%) -> BUT: conflict/gap with concrete consequence (25%) -> THEREFORE: response/model and demonstration (40%) -> consequence, boundary and takeaway (15%).
- Must contain: an actual logical dependency; 'therefore' cannot merely mean 'next'. Topic and practical consequence must be explicit by 30 s; long versions introduce them in the initial AND.
- Fit: excellent for 30-120 s; use within a chapter rather than force a large architecture into three sentences.
- Source: Randy Olson's device, explained with a template by [SESYNC](https://www.sesync.org/resources/communications-toolkit-and-therefore-statement), 2024-12-06. Demonstration/ending percentages are our adaptation.

## S7. SCQA decision briefing / comparison

- Types: recommendation, A-versus-B decision, trade-off briefing.
- Beats: title + Situation: viewer's actual task (10%) -> Complication: stakes/constraint and affected workflow (15%) -> Question: explicit choice and criteria (5%) -> Answer: recommendation with scope (10%) -> evidence comparing options on the same example/criteria (40%) -> exceptions and next action (20%).
- Must contain: the real alternatives, comparable evidence, uncertainty, switching/reversal cost where relevant. Give a provisional answer early; don't hide it until a feature checklist ends.
- Fit: strong for a 2-5 min decision; use a single criterion for 60 s. Poor for a neutral concept introduction without a real choice.
- Sources: [Barbara Minto's concept](https://www.barbaraminto.com/concept) and [course](https://www.barbaraminto.com/course), accessed 2026-11-24, support question-led pyramidal recommendations; [Buffer section 6](https://buffer.com/resources/copywriting-formulas/) spells out SCQA. Comparison criteria/ratios are our adaptation, not a direct Minto prescription.

## S8. Blameless incident: impact -> causal timeline -> prevention

- Types: outage, missed message, security or reliability postmortem.
- Beats: title + what happened (5%) -> impact, affected users/workflows and time window (15%) -> normal model (10%) -> causal timeline with evidence (30%) -> contributing conditions and mitigation (20%) -> prevention, owner/action and residual risk (20%).
- Must contain: observed versus inferred causes; actual impact versus possible risk; what mitigated versus what prevents recurrence. No blame or fictional disaster escalation.
- Fit: strong for 3-8 min; a 90 s summary needs linked details, not removed safety conditions.
- Source: [Google SRE, Postmortem Culture](https://sre.google/sre-book/postmortem-culture/), 2016 book, accessed 2026-11-24: impact, mitigation, causes, follow-up and review. This is our video adaptation, not Google's timing template.

## S9. What's new: delta -> affected people -> demonstration -> action

- Types: release/change announcement; an audience that already knows the baseline.
- Beats: title + change in one sentence (10%) -> why now, evidence and who is affected (20%) -> before/after demonstration of changed behavior only (35%) -> compatibility, rollout boundaries and migration/safe use (20%) -> action or explicit 'no action needed' + recap (15%).
- Must contain: old versus new version/date; distinguish added, changed, fixed and removed behavior; unaffected audiences; source-backed rollout status. Never describe an unmerged change as shipped.
- Fit: excellent for 60-180 s. Poor for first-time users without a small baseline model; route them to S3 instead.
- Sources: [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), user-facing notable changes and change categories; [Diataxis explanation](https://diataxis.fr/explanation/), context and design reasons. This ordering is an original editorial synthesis, not a named external formula.

## S10. Research breakdown: claim -> mechanism -> evidence -> limits

- Types: paper/research explanation, benchmark interpretation, research-backed engineering technique. Choose S10 over S2 when the question is 'what evidence supports this claim?', not just 'how can I picture the concept?'; choose S7 for an actual product/architecture decision.
- Beats: title + bounded research question/claim (7%) -> why it matters and affected task (8%) -> baseline/prerequisite model (10%) -> proposed mechanism with a concrete example (25%) -> experimental setup, comparator and results (25%) -> caveats, alternative explanations and deployment gap (15%) -> calibrated conclusion and next question/use (10%).
- Must contain: producer paper/blog and date; distinguish the paper's claim, experiment and the narrator's interpretation. Every numerical result names metric/unit, baseline, model/task, sample/compute conditions and uncertainty where available. Compare like with like; explain chart axes/scales and do not use a cropped bar as proof. A relative gain without its denominator is not evidence.
- Mechanism and results can interleave in a multi-paper video, but each proposed explanation gets an evidence check. Say when a promising pattern has not yet established correctness, causality, generalization or practical payoff. Label a synthetic character/example, sponsored claim and personal opinion separately.
- Fit: strong for a 3-8 min research explainer or longer chaptered paper review. A 60-90 s research dispatch can carry one bounded claim, one result and one material caveat, linked to details; poor for compressing several papers and their benchmark conditions into a 2-minute tool introduction. Cap opening orientation at 30 s and retain the shared title/what/why/affected contract. Do not copy a long opening sponsor detour.
- Sources: bycloud, [SEAL](https://www.youtube.com/watch?v=uOO02o4J5KU), 2025-07-31, mechanism -> controlled comparisons -> plateau/forgetting/cost/human-scaffolding caveats; [RLVR + Entropy](https://www.youtube.com/watch?v=uOrJUksvIhs), 2025-08-31, hypothesis -> quantitative test -> two interventions -> sampling-budget trade-off; [Context Engineering](https://www.youtube.com/watch?v=SvIJ-BIAPNI), 2025-09-30, source-blog synthesis -> cost model -> implementation conditions -> practical advice. These are observed narration patterns, not independent validation of the scientific claims. Sequence/ratios are our adaptation.
- Recent-source cross-check: [Sleeping](https://www.youtube.com/watch?v=rAxTxqIHh9E), 2026-11-10, chains papers by exposing each solution's remaining limitation and returns to the initial knowledge-cutoff question; [Tokenization / H-Net](https://www.youtube.com/watch?v=6RYD6yZVcUY), 2026-11-22, explains the incumbent first, then tests compute/transfer claims and alternative chunkers. Their endings retain deployment/scaling unknowns rather than turning a benchmark into a universal conclusion.
- Tone option, bycloud-style: dense, paper-led explanation; dry skeptical asides and clearly labeled source/result callouts; rhetorical questions connect a surprising claim to its limits. Actual meme edits, frame layouts and caption animations were not observed. Preserve evidence and caveats rather than imitating catchphrases, persona or speaking speed.

## Routing and depth

- One thing, quick orientation -> S1; conceptual intuition -> S2; operate/understand a system -> S3; solve a workflow problem -> S4; real transformation story -> S5; one rationale -> S6; compare/decide -> S7; learn from an incident -> S8; existing users need a delta -> S9; explain a paper/research claim and its evidence -> S10.
- Teach a task on real screens -> the [how-to default](references/howto-best-practices.md#recommended-default-structure): outcome on screen, region orientation, one worked example, mistakes/recovery, checklist and next task. S3 explains a system; it is not the default procedure lesson.
- Layered: one independently useful overview, then optional mechanisms with explicit chapter starts. Single: continuous causal arc and recurring map. Series: each episode has its own title, what/why/affected, recap and one standalone outcome; state prerequisites without making viewers hunt for the point.
- Tone changes diction, joke density and visual rhythm, not factual standards. Fast orientation means dense clear transitions, not compulsory 200+ wpm speech. Plan around 130-150 spoken wpm plus holds; synthesize and measure the selected Phonon preset before the single brief/narration/storyboard approval. Measured pace is not a guarantee of audible clarity; never accelerate narration to conceal overload.
