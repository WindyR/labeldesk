<script setup lang="ts">
import { ref, computed, watch } from "vue";
import type { Frame, Rect } from "../core.ts";
import {
  Minus,
  Plus,
  Scan,
  Focus,
  Eye,
  EyeOff,
  MousePointer2,
  Move,
} from "@lucide/vue";
const props = defineProps<{
  f: Frame;
  touch: boolean;
  views: string[];
  k: number;
  hidden: boolean;
  blind: boolean;
  mode: string;
  view: Rect | null;
}>();
const emit = defineEmits<{
  select: [number];
  draw: [Rect];
  viewport: [Rect | null];
  hide: [];
  ready: [boolean];
  seen: [];
}>();
const temp = ref<Rect | null>(null),
  ready = ref(false),
  bad = ref(false);
const vp = computed<Rect>(() => props.view || [0, 0, props.f.w, props.f.h]);
let drag: {
  id: number;
  x: number;
  y: number;
  view: Rect;
  draw: boolean;
} | null = null;
let epoch = 0;
watch(
  () => props.f.images,
  async () => {
    const f = props.f;
    const e = ++epoch;
    temp.value = null;
    drag = null;
    ready.value = false;
    bad.value = false;
    emit("ready", false);
    try {
      await Promise.all(
        f.images.map(async (im) => {
          const img = new Image();
          img.src = "/api/media/" + im.hash;
          await img.decode();
          if (img.naturalWidth !== f.w || img.naturalHeight !== f.h)
            throw Error();
        }),
      );
      if (epoch === e) {
        ready.value = true;
        emit("ready", true);
        if (!props.view) emit("seen");
      }
    } catch {
      if (e === epoch) bad.value = true;
    }
  },
  { immediate: true },
);
function point(e: MouseEvent) {
  const el = e.currentTarget as SVGSVGElement,
    m = el.getScreenCTM()!;
  return new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
}
function show(x: number, y: number, w: number, h: number) {
  const f = props.f;
  if (w >= f.w && h >= f.h) {
    emit("viewport", null);
    if (ready.value) emit("seen");
    return;
  }
  emit("viewport", [
    Math.max(0, Math.min(f.w - w, x)),
    Math.max(0, Math.min(f.h - h, y)),
    w,
    h,
  ]);
}
function zoom(factor: number, e?: WheelEvent) {
  const [x, y, w, h] = vp.value,
    p = e ? point(e) : { x: x + w / 2, y: y + h / 2 };
  const s =
    (Math.max(1 / 80, Math.min(1, (w * factor) / props.f.w)) * props.f.w) / w;
  show(p.x - (p.x - x) * s, p.y - (p.y - y) * s, w * s, h * s);
}
function focus(bb?: Rect) {
  const b = bb || props.f.state.items[props.k]?.bb;
  if (!b) return;
  const f = props.f,
    s = Math.min(
      1,
      Math.max(0.05, (1.7 * (b[2] - b[0])) / f.w, (1.7 * (b[3] - b[1])) / f.h),
    );
  show(
    (b[0] + b[2] - f.w * s) / 2,
    (b[1] + b[3] - f.h * s) / 2,
    f.w * s,
    f.h * s,
  );
}
function full() {
  show(0, 0, props.f.w, props.f.h);
}
defineExpose({ focus, full });
function start(e: PointerEvent) {
  if (!ready.value || drag || e.button > 1) return;
  const { x, y } = point(e);
  if (
    props.mode &&
    e.button === 0 &&
    (x < 0 || y < 0 || x > props.f.w || y > props.f.h)
  )
    return;
  (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
  drag = {
    id: e.pointerId,
    x,
    y,
    view: vp.value,
    draw: !!props.mode && e.button === 0,
  };
}
const coord = ref("");
function move(e: PointerEvent) {
  const p = point(e),
    x = Math.min(props.f.w, Math.max(0, p.x)),
    y = Math.min(props.f.h, Math.max(0, p.y));
  coord.value = Math.round(x) + " , " + Math.round(y);
  if (!drag || drag.id !== e.pointerId) return;
  if (!drag.draw) {
    const [l, t, w, h] = vp.value;
    show(l + drag.x - p.x, t + drag.y - p.y, w, h);
    return;
  }
  temp.value = [
    Math.min(drag.x, x),
    Math.min(drag.y, y),
    Math.max(drag.x, x),
    Math.max(drag.y, y),
  ];
}
function end(e: PointerEvent) {
  if (drag?.id !== e.pointerId) return;
  if (temp.value && drag.draw && props.mode) {
    const [x, y, r, b] = temp.value;
    if (r - x > 0.3 && b - y > 0.3) emit("draw", temp.value);
  }
  temp.value = null;
  drag = null;
}
function shape([x, y, r, b]: Rect) {
  return { x, y, width: r - x, height: b - y };
}
const unit = computed(() => vp.value[2] / 440);
</script>
<template>
  <section class="stage">
    <div class="tools row">
      <button title="显示整图" @click="full"><Scan />整图</button>
      <button
        :disabled="!f.state.items[k] && !f.state.draft"
        @click="focus(f.state.draft?.bb)"
      >
        <Focus />当前框
      </button>
      <button @click="emit('hide')">
        <component :is="hidden ? EyeOff : Eye" />{{
          hidden ? "显示标框" : "隐藏标框"
        }}
      </button>
      <div class="grow"></div>
      <button title="缩小" @click="zoom(1.3)"><Minus /></button
      ><span class="percent">{{ Math.round((100 * f.w) / vp[2]) }}%</span
      ><button title="放大" @click="zoom(0.75)"><Plus /></button>
    </div>
    <div
      class="canvases"
      :style="{
        gridTemplateColumns:
          'repeat(' + Math.min(3, views.length) + ',minmax(0,1fr))',
      }"
    >
      <div v-for="(im, v) in f.images" :key="v" class="canvas">
        <svg
          :viewBox="vp.join(' ')"
          :class="{ drawing: mode }"
          @pointerdown="start"
          @pointermove="move"
          @pointerup="end"
          @pointercancel="
            drag = null;
            temp = null;
          "
          @wheel.prevent="zoom($event.deltaY > 0 ? 1.2 : 0.82, $event)"
        >
          <image :href="'/api/media/' + im.hash" :width="f.w" :height="f.h" />
          <g v-if="!hidden">
            <g v-if="!blind">
              <rect
                v-for="(r, i) in f.regions"
                :key="i"
                v-bind="shape(r)"
                stroke="#ff80ca"
                stroke-dasharray="6 3"
                vector-effect="non-scaling-stroke"
                stroke-width="2"
                fill="none"
              />
            </g>
            <g v-for="(b, i) in f.state.items" :key="i">
              <g
                v-if="
                  (b.act !== 'remove' || k === i) &&
                  (!blind || b.origin !== 'ai' || b.act !== 'todo')
                "
                :opacity="b.act === 'remove' ? 0.4 : 1"
                :style="{
                  color:
                    i === k
                      ? '#ffd246'
                      : b.origin === 'ai'
                        ? '#ff98da'
                        : b.act === 'change'
                          ? '#42edd6'
                          : 'white',
                }"
                :class="{ pick: !mode }"
                @pointerdown="!mode && $event.stopPropagation()"
                @click="!mode && emit('select', i)"
              >
                <rect
                  v-bind="shape(b.bb)"
                  fill="transparent"
                  stroke="currentColor"
                  :stroke-dasharray="k === i ? '' : '5 3'"
                  :stroke-width="k === i ? 2 : 1.5"
                  vector-effect="non-scaling-stroke"
                />
                <g
                  :transform="
                    'translate(' +
                    b.bb[0] +
                    ',' +
                    Math.max(b.bb[1] - unit * 21, 0) +
                    ') scale(' +
                    unit +
                    ')'
                  "
                >
                  <rect width="28" height="21" rx="3" fill="currentColor" />
                  <text
                    x="14"
                    y="15"
                    text-anchor="middle"
                    font-size="13"
                    font-weight="700"
                    fill="#142132"
                  >
                    {{ i + 1 }}
                  </text>
                </g>
              </g>
            </g>
          </g>
          <rect
            v-if="f.state.draft || temp"
            v-bind="shape(temp || f.state.draft!.bb)"
            fill="#ff943322"
            stroke="#ff8932"
            stroke-width="2"
            vector-effect="non-scaling-stroke"
            pointer-events="none"
          />
        </svg>
        <span class="paneTag"
          >{{ views[v] }}
          {{
            views[v] === "I"
              ? " · 反射强度"
              : views[v] === "R"
                ? " · 残差伪彩"
                : ""
          }}</span
        >
        <span v-if="bad || !ready" class="paneError">{{
          bad ? "图像读取失败，禁止确认" : "正在载入…"
        }}</span>
      </div>
    </div>
    <div class="canvasFoot row">
      <template v-if="touch"
        ><Move />{{
          mode ? "从一个角拖到对角画框" : "拖动平移 · 点 − / + 缩放"
        }}</template
      >
      <template v-else-if="mode"
        ><MousePointer2 /> 从一个角拖到对角 · Esc 取消</template
      ><template v-else><Move /> 拖动平移 · 滚轮缩放 · 空格显隐</template>
      <div class="grow"></div>
      {{ coord }}　{{ f.w }} × {{ f.h }}
    </div>
  </section>
</template>
