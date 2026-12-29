import { zipSync, strToU8 } from "fflate";
import {
  initial,
  copy,
  done,
  verify,
  project,
  type Box,
  type Project,
  type Frame,
  type Rect,
} from "../core.ts";
export async function api<T = any>(
  path: string,
  data?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const raw = data instanceof Blob;
  const r = await fetch("/api/" + path, {
    method: data === undefined ? "GET" : "POST",
    headers: {
      "x-desk": "1",
      ...(data !== undefined
        ? {
            "content-type": raw
              ? "application/octet-stream"
              : "application/json",
          }
        : {}),
    },
    body: raw ? data : data === undefined ? undefined : JSON.stringify(data),
    signal,
  });
  const v = await r.json();
  if (!r.ok) throw Error(v.error || "后台请求失败");
  return v;
}
export function download(name: string, data: any) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    data instanceof Blob
      ? data
      : new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
export function exportLabels(p: Project, format: string) {
  if (!p.frames.every(done)) throw Error("尚有待审核项目");
  const files: Record<string, Uint8Array> = {};
  const coco = {
    images: [] as any[],
    annotations: [] as any[],
    categories: p.classes.map((name, i) => ({ name, id: i + 1 })),
  };
  p.frames.forEach((f, i) => {
    const file_name = f.images[0].name;
    const boxes = f.state.items.filter((b) => b.act !== "remove");
    const lines: string[] = [],
      shapes: any[] = [];
    coco.images.push({ file_name, id: i + 1, width: f.w, height: f.h });
    boxes.forEach(({ c, bb: [x, y, r, b] }) => {
      const w = r - x,
        h = b - y,
        id = p.classes.indexOf(c);
      shapes.push({
        label: c,
        shape_type: "rectangle",
        points: [
          [x, y],
          [r, b],
        ],
        flags: {},
        group_id: null,
      });
      lines.push(
        [id, (x + w / 2) / f.w, (y + h / 2) / f.h, w / f.w, h / f.h].join(" "),
      );
      coco.annotations.push({
        id: coco.annotations.length + 1,
        image_id: i + 1,
        category_id: id + 1,
        bbox: [x, y, w, h],
        area: w * h,
        iscrowd: 0,
      });
    });
    if (format === "labelme")
      files["labels/" + f.name + ".json"] = strToU8(
        JSON.stringify({
          version: "5.5.0",
          flags: {},
          imagePath: file_name,
          imageData: null,
          imageWidth: f.w,
          imageHeight: f.h,
          shapes,
        }),
      );
    if (format === "yolo")
      files["labels/" + f.name + ".txt"] = strToU8(lines.join("\n"));
  });
  if (format === "yolo") files["classes.txt"] = strToU8(p.classes.join("\n"));
  if (format === "coco")
    files["annotations.json"] = strToU8(JSON.stringify(coco));
  download(
    p.name + "-" + format + ".zip",
    new Blob([new Uint8Array(zipSync(files))]),
  );
}
export const splitList = (s: string) =>
  s
    .split(/[,，\n]/)
    .map((t) => t.trim())
    .filter(Boolean);
const stem = (s: string) => s.replace(/\.[^.]+$/, "");
function rect(points: number[][]): Rect {
  if (
    points.length !== 2 ||
    points.some((p) => p.length !== 2 || !p.every(Number.isFinite))
  )
    throw Error("仅支持双点矩形");
  const [[x, y], [r, b]] = points;
  return [Math.min(x, r), Math.min(y, b), Math.max(x, r), Math.max(y, b)];
}
export type ImportSpec = {
  name: string;
  classes: string[];
  views: string[];
  rules: string;
  files: File[];
  format: string;
  legacy?: File;
  answers?: File;
  backup?: File;
  numeric: boolean;
};
export async function importSet(
  spec: ImportSpec,
  progress: (s: string) => void,
  resolveMedia: (
    file: File,
  ) => Promise<{ hash: string; w: number; h: number }> = (file) =>
    api("media", file),
): Promise<Project> {
  const snapshot = spec.backup ? JSON.parse(await spec.backup.text()) : null;
  if (snapshot && snapshot.schema !== "CXR-LabelDesk/1")
    throw Error("备份版本不符");
  const restored = snapshot ? project.parse(snapshot.project) : null;
  const { name, files, format } = spec;
  if (spec.legacy && spec.backup) throw Error("请选择一种迁移来源");
  const { views, classes, rules } = restored || spec;
  if (!name.trim() || !classes.length || !views.length || views.length > 6)
    throw Error("填写项目名、类别和 1 到 6 个通道");
  const maps = views.map(() => new Map<string, File>()),
    labels = new Map<string, File>();
  const put = (m: Map<string, File>, k: string, file: File) => {
    if (m.has(k)) throw Error("存在同名文件 " + k + "，请按项目分批导入");
    m.set(k, file);
  };
  for (const file of files) {
    const parent =
      (file.webkitRelativePath || file.name).split("/").at(-2) || "";
    const key = stem(file.name);
    const v = views.length === 1 ? 0 : views.indexOf(parent);
    if (v >= 0 && /\.(jpe?g|png|webp)$/i.test(file.name))
      put(maps[v], key, file);
    if (restored || views.slice(1).includes(parent)) continue;
    if (
      (format === "labelme" && /\.json$/i.test(file.name)) ||
      (format === "yolo" && /\.txt$/i.test(file.name))
    )
      put(labels, key, file);
  }
  const ids = [...maps[0].keys()].sort((a, b) =>
    a.localeCompare(b, "zh", { numeric: true }),
  );
  if (
    !restored &&
    format !== "none" &&
    [...labels.keys()].some((k) => !maps[0].has(k) && k !== "classes")
  )
    throw Error("存在未匹配图像的标注文件，请仅选择对应数据目录");
  if (
    !ids.length ||
    maps.some((m) => m.size !== ids.length || ids.some((id) => !m.has(id)))
  )
    throw Error("未发现可用图像或各通道文件不一一对应。请检查目录名和文件名");
  let old: any = null,
    answers: any = null;
  if (spec.legacy && !restored) {
    const text = await spec.legacy.text();
    const content = text.match(
      /<script type="application\/json" id="payload">([\s\S]*?)<\/script>/,
    )?.[1];
    if (!content) throw Error("旧审核页面格式错误");
    old = JSON.parse(content);
    if (
      format !== "labelme" ||
      views.join(",") !== "I,R" ||
      classes.join(",") !== "擦伤,翘皮,划伤,裂纹" ||
      !spec.numeric ||
      old.pairs.length !== ids.length ||
      !old.manifest
    )
      throw Error("旧版迁移需要完整的 I,R 和 1 起算的原始四类 Labelme");
    if (spec.answers) {
      answers = JSON.parse(await spec.answers.text());
      if (
        answers.schema !== "IR742-human-v1.1" ||
        answers.manifest !== old.manifest ||
        Object.keys(answers.data).some((id) => !maps[0].has(id))
      )
        throw Error("旧版审核决定与原清单不匹配");
    }
  } else if (spec.answers) throw Error("请同时选择对应的 REVIEW.html");
  const cached = new Map(restored?.frames.map((f) => [f.name, f]));
  if (restored && cached.size !== ids.length) throw Error("备份与图片数量不符");
  const frames: Frame[] = [];
  for (const id of ids) {
    progress(
      "正在导入 " + (frames.length + 1) + " / " + ids.length + " · " + id,
    );
    const imgs = await Promise.all(
      maps.map(async (m) => {
        const file = m.get(id)!;
        const im = await resolveMedia(file);
        return { ...im, name: file.name };
      }),
    );
    const { w, h } = imgs[0];
    if (imgs.some((im) => im.w !== w || im.h !== h))
      throw Error(id + " 各通道尺寸不一");
    if (restored) {
      const f = cached.get(id);
      if (!f || f.images.some((im, i) => im.hash !== imgs[i].hash))
        throw Error(id + " 原图与备份不一致");
      frames.push(f);
      continue;
    }
    const original: Box[] = [];
    const ann = labels.get(id);
    let shapes: any[] = [];
    if (ann && format === "labelme") {
      const t = JSON.parse(await ann.text());
      if (
        t.imageWidth !== w ||
        t.imageHeight !== h ||
        !Array.isArray(t.shapes) ||
        (t.imagePath && stem(String(t.imagePath).split(/[\\/]/).pop()!) !== id)
      )
        throw Error(id + " Labelme 图名或尺寸不符");
      shapes = t.shapes;
      for (const s of shapes) {
        if (s.shape_type !== "rectangle") throw Error(id + " 暂不支持非矩形框");
        const c = spec.numeric ? classes[Number(s.label) - 1] : String(s.label);
        original.push({ c, bb: rect(s.points) });
      }
    } else if (ann && format === "yolo") {
      for (const line of (await ann.text())
        .split(/\r?\n/)
        .filter((s) => s.trim())) {
        const vs = line.trim().split(/\s+/).map(Number);
        if (
          vs.length !== 5 ||
          !vs.every(Number.isFinite) ||
          !Number.isInteger(vs[0])
        )
          throw Error(id + " YOLO 每行需 5 列");
        const [c, x, y, a, b] = vs;
        const round = (v: number, m: number) =>
          Math.abs(v) < 0.00001 ? 0 : Math.abs(v - m) < 0.00001 ? m : v;
        original.push({
          c: classes[c],
          bb: [
            round((x - a / 2) * w, w),
            round((y - b / 2) * h, h),
            round((x + a / 2) * w, w),
            round((y + b / 2) * h, h),
          ],
        });
      }
    }
    const state = initial(original);
    const f: Frame = {
      name: id,
      w,
      h,
      images: imgs,
      original,
      state,
      rev: 0,
      priority: null,
      split: "",
      tags: [],
      notes: "",
    };
    if (old) {
      const p = old.pairs.find((x: any) => x.id === id);
      if (
        !p ||
        p.w !== w ||
        p.h !== h ||
        p.cells.length !== original.length ||
        !ann
      )
        throw Error(id + " 样本与旧页面不符");
      f.regions = p.roi.map((z: any) => z[1]);
      f.tags = p.tags;
      f.priority = p.level;
      f.split = p.split;
      f.archive = {
        manifest: old.manifest,
        cells: p.cells.map((b: any) => ({
          key: b.key,
          detail: b.detail,
          notes: b.notes,
          tags: b.tags ?? [],
          fresh: old.fresh?.[b.key] ?? "",
        })),
        context: p.context,
        extras: p.extras,
        observations: p.roi.map((r: any) => r.slice(2).join(" · ")),
      };
      const row =
        answers && Object.hasOwn(answers.data, id) ? answers.data[id] : null;
      if (
        row &&
        Object.keys(row.boxes).some(
          (k) => !p.cells.some((b: any) => b.key === k),
        )
      )
        throw Error(id + " 存在未知原框");
      const notes: string[] = [];
      p.cells.forEach((b: any, i: number) => {
        const v = original[i],
          a = row?.boxes[b.key];
        if (
          b.key !== id + "#" + i ||
          v.c !== classes[b.c - 1] ||
          JSON.stringify(v.bb) !== JSON.stringify(b.bb) ||
          (shapes[i].source_object_id ?? null) !== b.obj
        )
          throw Error(id + " 原框身份不一致");
        notes.push(
          "#" +
            (i + 1) +
            " " +
            [old.fresh?.[b.key], ...b.notes, ...b.detail]
              .filter(Boolean)
              .join(" · "),
        );
        if (a) {
          if (a.source !== JSON.stringify([b.c, b.bb, b.obj]))
            throw Error(id + " 旧决定来源冲突");
          Object.assign(state.items[i], {
            c: classes[a.c - 1],
            bb: a.bb,
            memo: a.memo,
            act: a.act === "draft" ? "todo" : a.act,
          });
        }
      });
      f.notes = [
        ...notes,
        ...p.extras,
        ...p.roi.map(
          (r: any) =>
            "观察区 " + JSON.stringify(r[1]) + " " + r.slice(2).join(" "),
        ),
        ...p.context,
      ].join("\n");
      if (row) {
        state.memo = row.memo;
        state.whole = row.whole;
        for (const a of row.extra)
          state.items.push({
            c: classes[a.c - 1],
            bb: a.bb,
            memo: "",
            act: "change",
            origin: "new",
            ref: -1,
          });
      }
    }
    verify(f, classes);
    frames.push(f);
  }
  return project.parse({ frames, name, views, classes, rules });
}
