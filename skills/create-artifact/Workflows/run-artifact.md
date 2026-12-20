# Run a local review

Read [Policy](../Policy.md), especially Identity, Privacy and Answers.

1. Agree on the question, answer units, source evidence, audience and design. Start with the fabricated [dummy definition](../Tools/examples/dummy/artifact.json).
2. Prepare `artifact.json`, `items.jsonl` and `files/` in a private directory. Use a local script to transform real inputs without returning their content to a model. Validate one decision unit per key, exact recorded votes, citations and typed form fields. Do not generate votes to fill missing panels.
3. Start the [local stack](../Tools/README.md#local-stack). Load the bundle with `bun Tools/artifacts.ts load PRIVATE_BUNDLE --config Tools/app/dev/app.json`. The CLI refuses remote targets and estimates the row-write budget before uploading. Group answer units rather than raising a budget blindly.
4. Inspect the local page, save a synthetic answer, reload and confirm persistence. Run the [checks](../Tools/README.md#checks) and review light/dark screenshots across desktop sizes and zoom. Show the screenshots to the user; obtain explicit design approval before any production data load.
5. Export locally with `bun Tools/artifacts.ts export ID --config Tools/app/dev/app.json --map MAP.json --out PRIVATE/answers.jsonl --raw PRIVATE/raw.json`. Verify the reported digest, current round, latest answer/comment coverage and saved file permissions.
6. For another local round, export first, then use `new-round ID` with the same config. Use `teardown ID --retire-id ID` only for intentional deletion of local test data after export, not refresh. `load PRIVATE_BUNDLE --revive` restores a retired local ID, not its former data.
7. If remote operation is requested, stop at the [publisher interface](publisher-interface.md). Return the approved bundle and evidence, not a remote action.
