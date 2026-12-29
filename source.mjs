import { resolve, join } from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
export const sha = (b) => createHash("sha256").update(b).digest("hex");
export const root = resolve("../../../../2D+3D AD");
const manifest = readFileSync(
  join(root, "code/tmp/dataset_sync_20261125_v1/manifest.csv"),
);
export const digest = sha(manifest);
assert.equal(
  digest,
  "bb1f91e61fcd145798f664cf1fbb161f38047a9a8936a376989c0aae7f81e930",
);
export const entries = manifest
  .toString()
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((line) => {
    const [name, split, parent, exposure, count, Ijpg, Ijson, Rjpg, Rjson] =
      line.split(",");
    assert.match(name, /^[a-zA-Z0-9_-]+$/);
    return {
      name,
      split,
      parent,
      exposure,
      count: +count,
      Ijpg,
      Ijson,
      Rjpg,
      Rjson,
    };
  });
assert.equal(new Set(entries.map((e) => e.name)).size, 742);
export const pathOf = (e, ch, ext) =>
  join(root, "20261125_dataset/dataset", ch, e.name + "." + ext);
export const lookup = new Map(
  entries.flatMap((e) =>
    ["I", "R"].map((ch) => [e[ch + "jpg"], pathOf(e, ch, "jpg")]),
  ),
);
