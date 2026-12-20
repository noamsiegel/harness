# Run an artifact review

Read [Policy](../Policy.md), especially Identity, Privacy and Answers.

1. Agree on the question, answer units, source evidence, audience and design. Start with the fabricated [dummy definition](../Tools/examples/dummy/artifact.json).
2. Prepare `artifact.json`, `items.jsonl` and `files/` in a private directory. Use a local script to transform real inputs without returning their content to a model. Validate one decision unit per key, exact recorded votes, citations and typed form fields. Do not generate votes to fill missing panels.
3. Start the [local stack](../Tools/README.md#local-stack). Load with `bun Tools/artifacts.ts load PRIVATE_BUNDLE --config Tools/app/dev/app.json`. Local is always the default; remote targets must be selected explicitly. Group answer units rather than raising the printed row-write budget blindly.
4. Inspect the local page, save a synthetic answer, reload and confirm persistence. Run the [checks](../Tools/README.md#checks) and review light/dark screenshots across desktop sizes and zoom. Show the screenshots to the user; obtain explicit design approval before any production data load.
5. Export locally with `bun Tools/artifacts.ts export ID --config Tools/app/dev/app.json --map MAP.json --out PRIVATE/answers.jsonl --raw PRIVATE/raw.json`. Verify the reported digest, current round, latest answer/comment coverage and saved file permissions.
6. For another local round, export first, then use `new-round ID` with the same config. Use `teardown ID --retire-id ID` only for intentional deletion of local test data after export, not refresh. `load PRIVATE_BUNDLE --revive` restores a retired local ID, not its former data.
7. Use the deployed operations below only after local design review. A [publisher](publisher-interface.md) deploys or changes infrastructure, not page data.

## Deployed operations

Keep the target config and state outside Git in private durable storage. Follow [target configuration](../Tools/README.md#deployed-targets); never copy tokens into a bundle, command line, conversation or file.

```sh
bun Tools/artifacts.ts digest PRIVATE_BUNDLE --config PRIVATE_CONFIG --target review
```

Show the returned artifact ID, named target, exact digest and reviewed local screenshots to the user. Obtain approval through the host's approval prompt or an explicit chat reply, and retain that decision in the host's record. Only then:

```sh
bun Tools/artifacts.ts load PRIVATE_BUNDLE --config PRIVATE_CONFIG --target review --approve APPROVED_DIGEST
```

For unchanged-design data updates use the same command without `--approve`; the saved digest, fresh verified raw backup and exact post-load history comparison gate this exemption. Changed definition/manifest or entry bytes need fresh approval. A failed or concurrent post-load comparison leaves a persistent block; inspect the private backups, resolve the discrepancy and obtain fresh approval before retrying.

```sh
bun Tools/artifacts.ts export ID --config PRIVATE_CONFIG --target review --map MAP.json --out PRIVATE/answers.jsonl --raw PRIVATE/raw.json
```

Mapped output defaults to latest answers in the current round; `--all` keeps history. Raw output always includes every answer/comment and prior round. Validate mapped records with the consumer's validator. The CLI also writes comment JSONL for documents.

After explicit approval naming target and operation, use `new-round ID --confirm-round ID` for fresh answers or `teardown ID --retire-id ID` for intentional deletion, always adding the same `--config PRIVATE_CONFIG --target review`. Both first create and verify a fresh durable raw backup and require matching Worker export coverage. Never teardown to refresh.

To restore a retired link, use `load PRIVATE_BUNDLE --revive --approve APPROVED_DIGEST` with that same config/target after fresh design approval. Retain the private state from before teardown: revival cannot silently widen its old audience. Without that state, recovery is blocked rather than guessing who could previously view the page. Deleted answers are not restored. Keep the original source bundle separately from answer exports.
