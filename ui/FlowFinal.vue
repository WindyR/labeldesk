<script setup lang="ts">
import { computed, nextTick, ref, watch, onBeforeUnmount } from "vue";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  PenLine,
  Scan,
  Eye,
  ArrowRight,
  RotateCcw,
} from "@lucide/vue";
import Stage from "./Stage.vue";
import { type Frame, type Project, type Rect } from "../core.ts";
import { type Batch, type Concern, metrics, completion } from "../flow.ts";
import {
  suggested,
  resolveItems,
  type Amendment,
  type Verdict,
} from "../flow-final.ts";
import { api } from "./io.ts";

const props = defineProps<{
  batch: Batch;
  project: Project & { id: string };
  touch: boolean;
}>();
const emit = defineEmits<{
  busy: [busy: boolean];
  saved: [i: number, k: number, v: Verdict, sequence: number];
  finish: [];
  dirty: [v: boolean];
}>();
type Ticket = { i: number; k: number; q?: Concern };
const issues = computed(() =>
  props.batch.rows.flatMap((row) =>
    row.audit!.concerns!.map((q, k) => ({ i: row.i, k, q })),
  ),
);
const clean = computed(() =>
  props.batch.rows
    .filter((r) => !r.audit!.concerns!.length)
    .map((r) => ({ i: r.i, k: -1 })),
);
const stats = computed(() => completion(props.batch));
const sampled = ref(!issues.value.length);
const tickets = computed<Ticket[]>(() =>
  sampled.value ? clean.value : issues.value,
);
const idx = ref(0);
const selected = computed(() => tickets.value[idx.value]);
const current = computed(() =>
  props.batch.rows.find((r) => r.i === selected.value.i)!,
);
const question = computed(() => selected.value.q);
const previous = computed(() => current.value.judgments?.[selected.value.k]);
const readonly = computed(() => !!props.batch.final);
const stage = ref<InstanceType<typeof Stage>>(),
  view = ref<Rect | null>(null);
const loading = ref(true),
  hidden = ref(false),
  busy = ref(false),
  error = ref(""),
  drawing = ref(false);
const manual = ref(false),
  preview = ref(false),
  type = ref<Amendment["action"]>("change");
const target = ref(0),
  cat = ref(""),
  bounds = ref<Rect>(),
  locked = ref(false);
const pending = computed(() => manual.value || preview.value);
watch(pending, (v) => emit("dirty", v));
onBeforeUnmount(() => emit("dirty", false));
const labels = {
  keep: "维持人工标注",
  accept: "采纳 AI 建议",
  manual: "手动修改",
};
const options = computed(() =>
  current.value.items.flatMap((b, k) =>
    b.act === "remove" ? [] : [{ k: k + 1, c: b.c }],
  ),
);
const candidate = computed(() => question.value && suggested(question.value));
const info = computed(() => props.project.frames[selected.value.i]);
const patch = computed<Amendment | undefined>(() => {
  if (preview.value) return candidate.value;
  if (!manual.value) return;
  if (type.value === "remove") return { action: "remove", index: target.value };
  return {
    action: type.value,
    index: type.value === "add" ? 0 : target.value,
    c: cat.value,
    bb: bounds.value,
  };
});
const selectedBox = computed(() => current.value.items[target.value - 1]);
const canApply = computed(() => {
  if (drawing.value || !patch.value) return false;
  if (preview.value) return true;
  if (type.value === "add") return !!cat.value && !!bounds.value;
  if (!selectedBox.value || selectedBox.value.act === "remove") return false;
  return (
    type.value === "remove" ||
    (!!cat.value && (cat.value !== selectedBox.value.c || !!bounds.value))
  );
});
const display = computed<Frame>(() => {
  const row = current.value,
    base = info.value;
  const items = resolveItems(row, pending.value ? selected.value.k : undefined);
  const draft = patch.value?.bb
    ? {
        bb: patch.value.bb,
        c: patch.value.c || "",
        target: patch.value.index - 1,
      }
    : null;
  return { ...base, state: { ...base.state, items, draft, whole: true } };
});
function description(a?: Amendment) {
  if (!a) return "请根据图像核查";
  if (a.action === "add") return "新增 " + a.c + " 框";
  if (a.action === "remove") return "撤销第 " + a.index + " 框";
  return (
    "框 " +
    a.index +
    " · " +
    [a.c, a.bb ? "调整位置" : ""].filter(Boolean).join(" / ")
  );
}
function setTarget(n: number) {
  target.value = n;
  bounds.value = undefined;
  cat.value = current.value.items[n - 1]?.c || props.project.classes[0];
}
function cancel() {
  drawing.value = false;
  manual.value = false;
  preview.value = false;
  error.value = "";
  setTarget(question.value?.index || 0);
}
function switchAction(a: Amendment["action"]) {
  type.value = a;
  drawing.value = false;
  setTarget(a === "add" ? 0 : target.value || options.value[0]?.k || 0);
  if (a === "add") stage.value?.full();
}
function edit() {
  manual.value = true;
  switchAction(
    question.value?.action === "add" || !options.value.length
      ? "add"
      : "change",
  );
}
function beginPreview() {
  preview.value = true;
  hidden.value = false;
  if (candidate.value?.bb) stage.value?.focus(candidate.value.bb);
}
function selectBox(k: number) {
  if (
    manual.value &&
    !drawing.value &&
    options.value.some((o) => o.k === k + 1)
  ) {
    type.value = "change";
    setTarget(k + 1);
  }
}
function firstPending(offset = 0) {
  const list = tickets.value;
  for (let j = 0; j < list.length; j++) {
    const n = (offset + j) % list.length,
      t = list[n];
    if (!props.batch.rows.find((r) => r.i === t.i)?.judgments?.[t.k]) return n;
  }
  return -1;
}
function locate(n: number) {
  if (!tickets.value.length || busy.value) return;
  const old = selected.value?.i;
  idx.value = (n + tickets.value.length) % tickets.value.length;
  if (old !== selected.value.i) loading.value = true;
  hidden.value = false;
  view.value = null;
  cancel();
  nextTick(() => {
    const box = selectedBox.value?.bb ?? question.value?.bb;
    if (box) stage.value?.focus(box);
  });
}
function switchList(value: boolean) {
  if (busy.value || pending.value) return;
  sampled.value = value;
  locate(Math.max(0, firstPending()));
}
locate(Math.max(0, firstPending()));
async function save(choice: Verdict["choice"]) {
  if (busy.value || loading.value || locked.value || readonly.value) return;
  const { i, k } = selected.value;
  if (previous.value && !confirm("替换该项的终审决定？")) return;
  busy.value = true;
  emit("busy", true);
  error.value = "";
  try {
    const r = await api<{ v: Verdict; sequence: number }>(
      "flow/" + props.project.id,
      {
        op: "judge",
        id: props.batch.id,
        sequence: props.batch.sequence,
        i,
        k,
        choice,
        patch: choice === "manual" ? patch.value : undefined,
      },
      AbortSignal.timeout(18000),
    );
    emit("saved", i, k, r.v, r.sequence);
    await nextTick();
    cancel();
    busy.value = false;
    const n = firstPending(idx.value + 1);
    if (n >= 0) locate(n);
    locked.value = true;
    window.setTimeout(() => (locked.value = false), 420);
  } catch (e: any) {
    error.value = e.message;
  } finally {
    busy.value = false;
    emit("busy", false);
  }
}
</script>
<template>
  <div class="finalDesk">
    <div class="judgeStage">
      <div class="judgeTitle">
        <strong>{{ info.name }}</strong><small
          >{{ sampled ? "抽查" : "疑问" }} {{ idx + 1 }} /
          {{ tickets.length }}</small
        >
        <div class="grow"></div>
        <button
          v-if="issues.length && clean.length"
          :disabled="busy || pending"
          @click="switchList(!sampled)"
        >
          {{ sampled ? "返回疑问" : "抽查无疑问图" }}
        </button>
      </div>
      <Stage
        ref="stage"
        :touch="touch"
        :f="display"
        :views="project.views"
        :k="target - 1"
        :blind="false"
        :mode="drawing ? 'edit' : ''"
        :view="view"
        :hidden="hidden"
        @viewport="view = $event"
        @hide="hidden = !hidden"
        @ready="loading = !$event"
        @select="selectBox"
        @draw="
          bounds = $event;
          drawing = false;
        "
      />
    </div>
    <div class="judgeSide">
      <div class="judgeText">
        <div class="auditSummary">
          <b>已终审 {{ stats.done }} / {{ issues.length }} 条</b
          ><span class="grow"></span>已抽查 {{ stats.sampled }} 组
        </div>
        <progress
          :max="issues.length || 1"
          :value="issues.length ? stats.done : 1"
        ></progress>
        <div v-if="question" class="judgeInfo">
          <h3>
            {{
              question.index
                ? "框 #" +
                  question.index +
                  " · " +
                  current.items[question.index - 1].c
                : "整图"
            }}<span
              >{{ question.type }} ·
              {{
                { high: "高", medium: "中", low: "低" }[question.risk]
              }}优先级</span
            >
          </h3>
          <b>AI 建议 · {{ description(candidate) }}</b>
          <p>{{ question.reason }}</p>
        </div>
        <p v-else>AI 未提出疑问。可抽查本组，若需更正请手动修改。</p>
        <p v-if="previous" class="lastVerdict">
          <Check />已记录 · {{ labels[previous.choice] }}
          {{ previous.patch ? description(previous.patch) : "" }}
        </p>
        <p v-if="error" role="alert" class="flowWarning">{{ error }}</p>
      </div>
      <fieldset :disabled="busy || loading || locked" class="judgeOps">
        <template v-if="!readonly">
          <template v-if="!pending">
            <button class="greenBtn" @click="save('keep')">
              <Check />维持人工标注
            </button>
            <button v-if="candidate" @click="beginPreview">采纳 AI 建议</button>
            <button @click="edit"><PenLine />手动修改</button>
          </template>
          <template v-else>
            <div class="judgeEdit" v-if="manual">
              <select
                aria-label="终审修改方式"
                :value="type"
                @change="
                  switchAction(
                    ($event.target as HTMLSelectElement)
                      .value as Amendment['action'],
                  )
                "
              >
                <option v-if="options.length" value="change">修订框</option>
                <option value="add">新增框</option>
                <option v-if="options.length" value="remove">撤销框</option>
              </select>
              <select
                v-if="type !== 'add'"
                aria-label="终审所选框"
                :value="target"
                @change="setTarget(+($event.target as HTMLSelectElement).value)"
              >
                <option v-for="o in options" :value="o.k" :key="o.k">
                  #{{ o.k }} {{ o.c }}
                </option>
              </select>
              <select
                v-if="type !== 'remove'"
                aria-label="终审类别"
                v-model="cat"
              >
                <option v-for="c in project.classes" :key="c">{{ c }}</option>
              </select>
              <button
                v-if="type !== 'remove'"
                @click="
                  drawing = !drawing;
                  hidden = false;
                "
              >
                {{ drawing ? "停止绘制" : bounds ? "重新绘制" : "在图上画框" }}
              </button>
            </div>
            <b v-if="preview">确认{{ description(patch) }}？</b>
            <small v-if="drawing">在任一通道拖动绘制。</small>
            <small v-else-if="patch?.bb">橙色框为待确认位置。</small>
            <div class="duo">
              <button @click="cancel">取消</button
              ><button
                class="primary"
                :disabled="!canApply"
                @click="save(preview ? 'accept' : 'manual')"
              >
                {{ preview ? "确认采纳" : "确认修改" }}
              </button>
            </div>
          </template>
        </template>
        <button
          v-if="!pending && !stats.remaining"
          class="primary"
          @click="emit('finish')"
        >
          {{ readonly ? "查看最终版本" : "确认完成与导出" }}<ArrowRight />
        </button>
      </fieldset>
      <div class="judgeNav">
        <button
          :disabled="pending || busy || tickets.length < 2"
          @click="locate(idx - 1)"
        >
          <ChevronLeft />上一项
        </button>
        <button
          v-if="!sampled && stats.remaining"
          :disabled="pending || busy"
          @click="locate(firstPending(idx + 1))"
        >
          待终审
        </button>
        <button
          :disabled="pending || busy || tickets.length < 2"
          @click="locate(idx + 1)"
        >
          下一项<ChevronRight />
        </button>
      </div>
    </div>
  </div>
</template>
