import { api } from "./io.ts";
import { initial, type Box, type Frame, type Project } from "../core.ts";
export const defaultClasses = "擦伤,翘皮,划伤,裂纹";
export async function demo(): Promise<Project> {
  const classes = defaultClasses.split(","),
    views = ["I", "R"],
    frames: Frame[] = [];
  let seed = 423;
  const rand = () =>
    (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 8; i++) {
    const w = 640,
      h = 840,
      name = "demo_" + String(i + 1).padStart(3, "0");
    const x = 180 + Math.floor(rand() * 150),
      y = 170 + Math.floor(rand() * 200);
    const original: Box[] =
      i === 7
        ? []
        : [{ c: classes[(i + 2) % 4], bb: [x - 25, y - 16, x + 103, y + 258] }];
    if (i === 0 || i === 3)
      original.push({ c: classes[0], bb: [415, 525, 535, 615] });
    const images = [];
    for (const [j, v] of views.entries()) {
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const c = cv.getContext("2d")!,
        d = c.createImageData(w, h);
      const streak = Array.from({ length: w }, () => rand() * 17);
      for (let row = 0; row < h; row++) {
        const noise = rand() * 6;
        for (let col = 0; col < w; col++) {
          const n =
            rand() * 23 +
            noise +
            streak[col] +
            Math.sin(col / 13) * 3 +
            Math.sin(row / 40 + col / 53) * 6;
          const l = 85 + n + 54 * Math.sin((col / w) * Math.PI);
          const p = (row * w + col) * 4;
          d.data[p] = j ? n * 0.76 : l;
          d.data[p + 1] = j ? 105 + n * 1.5 : l;
          d.data[p + 2] = j ? 124 + n : l;
          d.data[p + 3] = 255;
        }
      }
      c.putImageData(d, 0, 0);
      const points = new Path2D();
      points.moveTo(x, y);
      for (let t = 1; t < 240; t++)
        points.lineTo(
          x +
            t * 0.3 +
            Math.sin(t / 22) * 6 +
            Math.sin(t / 4) * 1.5 +
            rand() * 2,
          y + t,
        );
      c.lineCap = "round";
      for (const [size, alpha] of [
        [26, 0.11],
        [12, 0.36],
        [6, 0.9],
        [2, 1],
      ]) {
        c.strokeStyle = j
          ? size > 6
            ? "#18408f"
            : size === 6
              ? "#ffe181"
              : "#ff6435"
          : size > 6
            ? "#242526"
            : "#43464a";
        c.lineWidth = size;
        c.globalAlpha = alpha;
        c.stroke(points);
      }
      c.globalAlpha = 0.8;
      c.translate(5, -2);
      c.lineWidth = 2;
      c.strokeStyle = j ? "#61f0cd" : "#fafafa";
      c.stroke(points);
      if (original.length === 2)
        for (let t = 0; t < 130; t++) {
          c.fillStyle = j ? "#ffe470" : "#707173";
          c.globalAlpha = 0.1 + rand() * 0.5;
          c.fillRect(
            465 + (rand() - 0.5) * 70,
            565 + (rand() - 0.5) * 53,
            rand() * 14,
            rand() * 5,
          );
        }
      const blob = await new Promise<Blob>((r) =>
        cv.toBlob((b) => r(b!), "image/jpeg", 0.92),
      );
      const { hash } = await api("media", blob);
      images.push({ hash, name: name + ".jpg" });
    }
    frames.push({
      name,
      w,
      h,
      images,
      original,
      state: initial(original),
      rev: 0,
      priority: i < 2 ? 1 : i < 5 ? 2 : 3,
      split: "示例",
      tags:
        i === 0
          ? ["类别复看", "边界复看"]
          : i === 1
            ? ["形态未定"]
            : i < 5
              ? ["局部复核"]
              : [],
      notes:
        "合成示例，仅用于熟悉操作。请对照两路图像检查长条信号的边界和连续性。",
    });
  }
  return {
    name: "双路缺陷 · 演示项目",
    classes,
    views,
    frames,
    rules: "I 为灰度强度，R 为残差伪彩。两路共享坐标，不重复计数。",
  };
}
