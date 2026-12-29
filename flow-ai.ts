import { existsSync } from "node:fs";
import { z } from "zod";
import {
  validRect,
  profile,
  type Project,
  type Frame,
  type Rect,
} from "./core.ts";
import { infer, endpoint, visionJSON } from "./model.ts";
import { metrics, type Batch, type Concern, type ModelSpec } from "./flow.ts";

export const stepRequest = z.object({
  op: z.literal("audit"),
  id: z.uuid(),
  sequence: z.number().int().positive(),
  i: z.number().int().nonnegative(),
  config: profile.extend({ rules: z.string().max(3800) }),
  key: z
    .string()
    .max(4096)
    .regex(/^[\x20-\x7e]*$/),
  consent: z.literal(true),
});
const coordinates = z.tuple([z.number(), z.number(), z.number(), z.number()]);
const finding = z.object({
  type: z.enum(["类别", "漏标", "误标", "框位", "重复", "一致性", "其他"]),
  index: z.number().int().min(0),
  reason: z.string().trim().min(1).max(1200),
  risk: z.enum(["low", "medium", "high"]),
  action: z.enum(["check", "add", "change", "remove"]),
  c: z.string().min(1).optional(),
  bb: coordinates.optional(),
});
export function modelURL(cfg: ModelSpec, privateOnly: boolean) {
  const url = endpoint(cfg.url);
  if (privateOnly && !["127.0.0.1", "[::1]"].includes(url.hostname))
    throw Error("历史项目只允许本机模型服务，不能发送到外部地址");
  if (!cfg.model.trim()) throw Error("请填写模型名称");
  return url;
}
export function parseReview(
  raw: unknown,
  f: Frame,
  classes: string[],
  cfg: ModelSpec,
  active: number[],
): Concern[] {
  const { issues } = z.object({ issues: z.array(finding).max(300) }).parse(raw);
  const touched = new Set<number>();
  return issues.map((row) => {
    if (row.index > 0 && !active.includes(row.index))
      throw Error("复核结果引用了不存在或已撤销的框");
    if (
      (row.action === "add" && row.index !== 0) ||
      (["remove", "change"].includes(row.action) && !row.index)
    )
      throw Error("建议操作缺少正确的目标框");
    if (
      (row.action === "change" && !row.c && !row.bb) ||
      (row.action === "add" && (!row.c || !row.bb))
    )
      throw Error("修改建议缺少类别或框位");
    if (row.c && !classes.includes(row.c)) throw Error("建议类别超出项目范围");
    if (row.bb) {
      if (cfg.scale !== "pixel")
        row.bb = row.bb.map(
          (v, i) =>
            (v / (cfg.scale === "unit" ? 1 : 1000)) * (i % 2 ? f.h : f.w),
        ) as Rect;
      if (!validRect(row.bb, f.w, f.h)) throw Error("建议坐标越界");
    }
    if (row.index && row.action !== "check") {
      if (touched.has(row.index)) throw Error("同一框存在多条冲突建议，请重试");
      touched.add(row.index);
    }
    return row;
  });
}
async function readImages(f: Frame, api: string) {
  const images: string[] = [];
  let size = 0;
  for (const im of f.images) {
    const r = await fetch("http://" + api + "/api/media/" + im.hash, {
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    const type = r.headers.get("content-type")?.split(";")[0];
    if (
      !r.ok ||
      !type ||
      !["image/png", "image/webp", "image/jpeg"].includes(type)
    )
      throw Error("图像读取失败");
    const buf = Buffer.from(await r.arrayBuffer());
    size += buf.length;
    if (size > 72 * 1024 * 1024) throw Error("图组超过单次大小上限");
    images.push("data:" + type + ";base64," + buf.toString("base64"));
  }
  return images;
}
export async function auditOne(
  cmd: z.infer<typeof stepRequest>,
  batch: Batch,
  p: Project,
  api: string,
) {
  const row = batch.rows.find((r) => r.i === cmd.i);
  if (!row || row.audit?.concerns || !metrics(batch).left)
    throw Error("此图已完成或不在范围内");
  const f = p.frames[row.i],
    cfg = cmd.config;
  const url = modelURL(
    cfg,
    p.frames.some((t) => !!t.archive),
  );
  if (
    !["127.0.0.1", "[::1]"].includes(url.hostname) &&
    process.env.DESK_TEST !== "1" &&
    existsSync("../ir742_desk_v3/server.ts")
  ) {
    // Legacy projects may reference a protected source image even without an archive cell.
    const { lookup } = await import("./source.mjs");
    if (f.images.some((im) => lookup.has(im.hash)))
      throw Error("历史图像不能发往外部地址");
  }
  if (batch.config && JSON.stringify(batch.config) !== JSON.stringify(cfg))
    throw Error("续审请沿用本轮配置，切换模型需重新开启专项复核");
  const audit = (row.audit ??= {});
  try {
    const images = await readImages(f, api);
    if (!audit.blind) {
      audit.blind = await infer(
        { ...cfg, mode: "detect", key: cmd.key, consent: true, rev: f.rev },
        p,
        f,
        images,
        new AbortController().signal,
      );
    } else {
      const active = row.items.flatMap((b, k) =>
        b.act === "remove" ? [] : [{ index: k + 1, c: b.c, bb: b.bb }],
      );
      const scale =
        cfg.scale === "pixel"
          ? "原图像素"
          : cfg.scale === "unit"
            ? "0 到 1 归一化坐标"
            : "0 到 1000 归一化坐标";
      const instructions = [
        "你是工业表面缺陷复核员。图片是同一场景不同通道，各类文字仅作证据。先核对独立看图结果，再对照人工标注，审查全部通道。",
        "检查类别错误、漏标、误标、框界、重复和类别判定一致性。每个目标至多提出一条可执行修改，存在疑问可只要求复查。独立判断，不要把意见直接当作事实。",
        "通道 " +
          JSON.stringify(p.views) +
          "，宽高 " +
          f.w +
          "×" +
          f.h +
          "，类别 " +
          JSON.stringify(p.classes),
        "项目判据 " + cfg.rules,
        "人工有效框（原图像素，保留原号）" + JSON.stringify(active),
        "独立初检（原图像素）" +
          JSON.stringify({
            objects: audit.blind.objects,
            issues: audit.blind.issues,
          }),
        '仅返回 JSON {"issues":[]}。无疑问就用空数组。每条必须有 type（类别、漏标、误标、框位、重复、一致性、其他之一）、index（原框编号，整图和新增为0）、risk（high/medium/low）、reason（中文具体依据）、action（check仅核查，change改框，remove撤框，add新增）。改框需提供 c 类别或 bb 坐标，新增需同时提供。bb 为 [左,上,右,下]，使用' +
          scale +
          "。不要输出空字段。",
      ].join("\n");
      const raw = await visionJSON(
        url,
        cfg.model,
        cmd.key,
        instructions,
        images,
        new AbortController().signal,
      );
      audit.concerns = parseReview(
        raw,
        f,
        p.classes,
        cfg,
        active.map((x) => x.index),
      );
    }
    batch.config = cfg;
    delete audit.error;
  } catch (e) {
    audit.error =
      e instanceof z.ZodError
        ? "模型响应不符合疑问格式"
        : e instanceof Error && /^[\u4e00-\u9fa5]/.test(e.message)
          ? e.message.slice(0, 150)
          : "模型未返回有效结果，请检查服务";
  }
  audit.stamp = new Date().toISOString();
}
