import { z } from "zod";
import {
  profile,
  output,
  validRect,
  type Frame,
  type Project,
  type AI,
  type Rect,
} from "./core.ts";
export const request = profile.extend({
  key: z
    .string()
    .max(4096)
    .regex(/^[\x20-\x7e]*$/),
  mode: z.enum(["detect", "review"]),
  rules: z.string().max(8000),
  consent: z.literal(true),
  rev: z.number().int().nonnegative(),
});
export function endpoint(s: string) {
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw Error("模型 URL 无效");
  }
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname))
    )
  )
    throw Error("请使用 HTTPS 或本机 HTTP 地址，禁止在地址中携带凭据或参数");
  if (!u.pathname.endsWith("/chat/completions"))
    u.pathname = u.pathname.replace(/\/$/, "") + "/chat/completions";
  return u;
}
export async function infer(
  cfg: z.infer<typeof request>,
  p: Pick<Project, "classes" | "views">,
  f: Frame,
  images: string[],
  signal: AbortSignal,
): Promise<AI> {
  const url = endpoint(cfg.url);
  const scale =
    cfg.scale === "pixel"
      ? "原图像素"
      : "归一化到 0–" + (cfg.scale === "unit" ? "1" : "1000");
  const context =
    cfg.mode === "review"
      ? "逐框复核下面的已有框，并独立检查整图的漏标、重复、错类和范围问题。index 为从 1 开始的输入框序号，整图为 0。已有框坐标是原图像素。已有框：" +
        JSON.stringify(f.state.items.map(({ c, bb }) => ({ c, bb })))
      : "独立对整图预标注，找出全部可见目标。issues 只使用 index 0。";
  const instructions = [
    context,
    "所附图像是同一视野的不同通道，同一物体只报一次。依次为 " +
      JSON.stringify(p.views),
    "宽高 " + f.w + " × " + f.h + "，类别只能取 " + JSON.stringify(p.classes),
    "项目说明：" + cfg.rules,
    "仅返回 JSON，objects 是建议目标，issues 是疑点；两者均可为空数组。输出 bb 为 [左,上,右,下]，" +
      scale +
      '。risk 表示人工复核优先程度 high / medium / low。reason 用中文写具体视觉依据和不确定性。禁止捏造。格式示例：{"objects":[{"c":"类别","bb":[0,0,1,1],"reason":"依据","risk":"medium"}],"issues":[{"index":0,"reason":"疑点","risk":"high"}]}',
  ].join("\n");
  const parsed = output.parse(
    await visionJSON(url, cfg.model, cfg.key, instructions, images, signal),
  );
  for (const obj of parsed.objects) {
    if (cfg.scale !== "pixel") {
      const base = cfg.scale === "unit" ? 1 : 1000;
      obj.bb = obj.bb.map((v, i) => (v / base) * (i % 2 ? f.h : f.w)) as Rect;
    }
    if (!validRect(obj.bb, f.w, f.h) || !p.classes.includes(obj.c))
      throw Error("模型坐标越界或类别超出定义，未写入");
  }
  if (
    parsed.issues.some(
      (x) => x.index > (cfg.mode === "detect" ? 0 : f.state.items.length),
    )
  )
    throw Error("模型引用不存在的框");
  return {
    ...parsed,
    mode: cfg.mode,
    model: cfg.model,
    provider: url.origin,
    scale: cfg.scale,
    prompt: cfg.rules,
    at: new Date().toISOString(),
  };
}

export async function visionJSON(
  url: URL,
  model: string,
  key: string,
  instructions: string,
  images: string[],
  signal: AbortSignal,
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]),
      headers: {
        "content-type": "application/json",
        ...(key ? { Authorization: "Bearer " + key } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: instructions },
              ...images.map((url) => ({
                type: "image_url",
                image_url: { url },
              })),
            ],
          },
        ],
      }),
    });
  } catch {
    throw Error("模型连接失败、中断或超过 90 秒，检查服务地址");
  }
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw Error("模型请求失败 HTTP " + res.status);
  }
  let raw = "";
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    raw += decoder.decode(chunk, { stream: true });
    if (raw.length > 2000000) throw Error("模型返回过大");
  }

  try {
    const content = JSON.parse(raw + decoder.decode()).choices[0].message
      .content;
    return JSON.parse(
      content
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, "")
        .replace(/\s*\x60{3}$/, ""),
    );
  } catch {
    throw Error("模型未返回约定的 JSON 对象或字段，未写入");
  }
}
