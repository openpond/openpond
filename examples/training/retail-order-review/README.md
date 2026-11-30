# Retail order review skill

Build a versioned harness for an assistant that can change a retail order. The skill asks the assistant to authenticate the customer, obtain confirmation, reuse an unchanged order lookup, and verify the field after a write. The retail environment supplies the store tools and grades the final database state. You can build and inspect the harness on a laptop with no GPU.

## Reproduce a release

From the OpenPond repository root with workspace dependencies installed, run the Desktop source compiler through this example.

```sh
pnpm exec tsx examples/training/retail-order-review/build.ts retail-profile.json
```

The command writes a new policy source package and prints the immutable harness reference, package hash and five paths visible to the model. For the supplied example, the package hash is `7099e48b639d094790f13c9e719336e60d5ef89d66f4ad2ec0f8ab7b07128937`.

Edit [the checklist](source/skills/retail-order-review/reference.md) and run the command with a new output filename. Compare the two package hashes. Restoring the original file bytes and rebuilding reproduces the first package. [The skill entry point](source/skills/retail-order-review/SKILL.md) tells the model how to read the checklist during a turn.

## Publish to your workspace

With an authenticated training client for your OpenPond workspace, publish the package and read it back by the release reference returned by the service.

```ts
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { createTrainingClient } from "openpond-sdk/training";

const client = createTrainingClient({ baseUrl, headers });
const source = JSON.parse(await readFile("retail-profile.json", "utf8"));
const published = await client.publishHarnessSource(source);
const reopened = await client.getHarnessSource(published.harnessRelease);
assert.equal(reopened.contentHash, source.contentHash);
```

Supply the API base URL and authenticated workspace headers where the client runs. Keep the returned harness reference with the experiment. Publishing stores the selected instructions. A benchmark runs the model with them. Changing weights requires a separate training run.

## Measure the skill

Use an address-change case from the executable τ Retail environment. Run the same model with a baseline Profile and the skill-enabled Profile, resetting the store between attempts. Pin the case, seed, customer simulator and turn limits. Record the final database grade, whether the customer confirmed the change, whether the assistant verified the address after the write, and identical lookups before any relevant write. A correct final address alone cannot tell you which of those steps occurred. [Upstream retail environment](https://github.com/openpond/openpond-tau-bench-profile/tree/76af13598f11220719f2b27d7ad673795accf780)
