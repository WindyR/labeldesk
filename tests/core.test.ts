import test from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  done,
  risk,
  verify,
  copy,
  project,
  type Frame,
  type Box,
} from "../core.ts";
import { endpoint, infer } from "../model.ts";
import { importSet } from "../ui/io.ts";
const original: Box[] = [{ bb: [10, 20, 30, 40], c: "裂纹" }];
function sample(): Frame {
  return {
    w: 120,
    h: 100,
    name: "s",
    tags: [],
    priority: null,
    notes: "",
    split: "",
    original: copy(original),
    images: [{ name: "s.jpg", hash: "0".repeat(64) }],
    state: initial(copy(original)),
    rev: 0,
  };
}
test("全图、确定判定、无待确认绘制同时满足才允许完成", () => {
  const f = sample();
  f.state.whole = true;
  assert(!done(f));
  f.state.items[0].act = "unsure";
  assert(!done(f));
  assert.equal(risk(f).level, 1);
  f.state.items[0].act = "keep";
  assert(done(f));
  f.state.draft = { target: 0, ...original[0] };
  assert(!done(f));
  f.state.draft = null;
  f.state.items[0].bb[0] = 1;
  assert.throws(() => verify(f, ["裂纹"]));
});
test("空图支持明确负样本；重复框和模型类别/漏标冲突升优先级", () => {
  const f = sample();
  f.state = initial([]);
  f.original = [];
  f.state.whole = true;
  assert(done(f));
  const t = sample();
  t.original.push(t.original[0]);
  assert.equal(risk(t).level, 1);
  const v = sample();
  v.state.ai = {
    mode: "review",
    model: "local",
    scale: "pixel",
    at: "now",
    prompt: "",
    issues: [],
    objects: [
      { ...original[0], c: "擦伤", reason: "不同", risk: "low" },
      { bb: [50, 50, 80, 80], c: "裂纹", reason: "新增", risk: "low" },
    ],
  };
  assert.deepEqual(risk(v).tags, ["类别冲突", "疑似漏标"]);
});
test("外网必须 HTTPS，禁止 URL 内嵌凭据、本机以外明文和非 HTTP 协议", () => {
  for (const u of [
    "file:///tmp",
    "https://a:b@host/",
    "http://example.org",
    "https://host/v1?key=abc",
  ])
    assert.throws(() => endpoint(u));
  assert.equal(
    endpoint("http://127.0.0.1:1111/v1/").pathname,
    "/v1/chat/completions",
  );
});
test("空模型答复、越界、未知类别均拒绝", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const obj of [
      {},
      {
        objects: [{ bb: [9, 1, 800, 9], c: "裂纹", reason: "a", risk: "low" }],
        issues: [],
      },
      {
        objects: [
          { bb: [9, 1, 80, 9], c: "unknown", reason: "a", risk: "low" },
        ],
        issues: [],
      },
    ]) {
      globalThis.fetch = async () =>
        Response.json({
          choices: [{ message: { content: JSON.stringify(obj) } }],
        });
      await assert.rejects(
        infer(
          {
            model: "mock",
            url: "http://localhost",
            scale: "pixel",
            key: "",
            rules: "",
            mode: "detect",
            consent: true,
            rev: 0,
          },
          { classes: ["裂纹"], views: ["I"] },
          sample(),
          [],
          new AbortController().signal,
        ),
      );
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});
test("合成旧版双路导入、决定绑定、篡改来源拒绝、备份复原及 YOLO", async () => {
  const originalFetch = globalThis.fetch;
  try {
    const im = (folder: string, name: string, data: any) => {
      const f = new File([JSON.stringify(data)], name);
      Object.defineProperty(f, "webkitRelativePath", {
        value: "root/" + folder + "/" + name,
      });
      return f;
    };
    const hash = "f".repeat(64);
    globalThis.fetch = async () => Response.json({ w: 120, h: 100, hash });
    const cell = {
      key: "s#0",
      bb: [10, 20, 30, 40],
      obj: 11,
      c: 4,
      detail: ["历史"],
      notes: [],
    };
    const old = {
      manifest: "abc",
      pairs: [
        {
          id: "s",
          w: 120,
          h: 100,
          tags: ["类别反差"],
          level: 1,
          split: "train",
          cells: [cell],
          context: [],
          extras: [],
          roi: [["r", [2, 2, 10, 12]]],
        },
      ],
    };
    const legacy = new File(
      [
        '<script type="application/json" id="payload">' +
          JSON.stringify(old) +
          "</script>",
      ],
      "REVIEW.html",
    );
    const answers = {
      schema: "IR742-human-v1.1",
      manifest: "abc",
      data: {
        s: {
          boxes: {
            "s#0": {
              source: JSON.stringify([4, cell.bb, 11]),
              act: "keep",
              bb: cell.bb,
              c: 4,
              memo: "ok",
            },
          },
          extra: [],
          whole: true,
          memo: "",
        },
      },
    };
    const files = [
      im("I", "s.jpg", ""),
      im("R", "s.jpg", ""),
      im("I", "s.json", {
        imageWidth: 120,
        imageHeight: 100,
        shapes: [
          {
            shape_type: "rectangle",
            points: [
              [10, 20],
              [30, 40],
            ],
            source_object_id: 11,
            label: "4",
          },
        ],
      }),
    ];
    const base = {
      files,
      name: "fixture",
      rules: "",
      legacy,
      answers: im("", "ans.json", answers),
      classes: ["擦伤", "翘皮", "划伤", "裂纹"],
      views: ["I", "R"],
      numeric: true,
      format: "labelme",
    };
    const p = await importSet(base, () => {});
    assert(done(p.frames[0]));
    assert.equal(p.frames[0].state.items[0].memo, "ok");
    answers.data.s.boxes["s#0"].source = "unknown";
    await assert.rejects(
      importSet({ ...base, answers: im("", "ans.json", answers) }, () => {}),
    );
    const stored = await importSet(
      {
        ...base,
        legacy: undefined,
        answers: undefined,
        backup: im("", "backup.json", {
          schema: "CXR-LabelDesk/1",
          project: p,
        }),
      },
      () => {},
    );
    assert.deepEqual(stored, p);
    const labelFile = new File(["3 0.5 0.5 0.5 0.4"], "s.txt");
    const q = await importSet(
      {
        ...base,
        files: [files[0], labelFile],
        views: ["I"],
        legacy: undefined,
        answers: undefined,
        format: "yolo",
      },
      () => {},
    );
    assert.deepEqual(q.frames[0].original, [
      { c: "裂纹", bb: [30, 30, 90, 70] },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
