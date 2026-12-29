<script setup lang="ts">
import { ref, computed, watch, onMounted, nextTick } from "vue";
import {
  Check,
  CircleAlert,
  X,
  LoaderCircle,
  ChevronRight,
  Clock3,
  RotateCcw,
  Layers,
  RefreshCw,
} from "@lucide/vue";
import { api, download, exportLabels } from "./io.ts";
import { type Project, done } from "../core.ts";
import FlowFinal from "./FlowFinal.vue";
import type { Verdict } from "../flow-final.ts";
import {
  completion,
  metrics,
  type Batch,
  members,
  isStale,
  timeline,
  type Ledger,
} from "../flow.ts";
import FlowAudit from "./FlowAudit.vue";
import "./flow.css";
const props = defineProps<{
  project: Project & { id: string };
  split: string;
  round?: string;
  disabled: boolean;
  touch: boolean;
}>();
const emit = defineEmits<{
  scope: [value: string];
  passes: [scope: string];
  models: [];
}>();
const splits = computed(() => [
  ...new Set(props.project.frames.map((f) => f.split)),
]);
const scope = computed(() =>
  splits.value.includes(props.split) ? props.split : splits.value[0],
);
const scopeName = computed(
  () => scope.value || (splits.value.length === 1 ? "全部图像" : "未划分"),
);
const ledger = ref<Ledger>({ runs: [], passes: [] }),
  failure = ref(""),
  loading = ref(false),
  busy = ref(false);
const path = () => "flow/" + props.project.id;
const runs = computed(() =>
  ledger.value.runs.filter((r) => r.scope === scope.value),
);
const batch = computed(() => runs.value.find((r) => !r.closed));
const passes = computed(() =>
  ledger.value.passes.filter((r) => r.scope === scope.value),
);
const ids = computed(() => members(props.project.frames, scope.value));
const archived = computed(() => props.project.frames.some((f) => f.archive));
const stale = computed(
  () =>
    !!batch.value && isStale(batch.value, props.project.frames, passes.value),
);
const steps = computed(() => {
  const list = timeline(
    props.project.frames,
    scope.value,
    batch.value,
    passes.value,
    !!props.round,
  );
  if (busy.value && tab.value === 3) list[3].flag = "active";
  return list;
});
const ready = computed(
  () =>
    steps.value[1].flag === "done" &&
    !passes.value.some((p) => p.open) &&
    !props.round &&
    !batch.value,
);
const dialog = ref<HTMLDialogElement>(),
  tab = ref(0);
let serial = 0;
async function refresh() {
  const id = ++serial;
  loading.value = true;
  failure.value = "";
  try {
    const v = await api<Ledger>(path(), undefined, AbortSignal.timeout(15000));
    if (serial === id) ledger.value = v;
  } catch {
    if (serial === id) failure.value = "流程状态未能读取，请重试";
  } finally {
    if (serial === id) loading.value = false;
  }
}
onMounted(refresh);
watch(
  () => props.round,
  () => void refresh(),
);
function open(k: number) {
  tab.value = k;
  dialog.value?.showModal();
  void refresh();
}
function close() {
  if (!busy.value && (!dirty.value || confirm("放弃本次尚未确认的终审修改？")))
    dialog.value?.close();
}
async function update(data: unknown) {
  busy.value = true;
  failure.value = "";
  try {
    ledger.value = await api<Ledger>(path(), data, AbortSignal.timeout(20000));
    return true;
  } catch (e: any) {
    failure.value = e.message;
    return false;
  } finally {
    busy.value = false;
  }
}
async function finishPass() {
  if (
    !ready.value ||
    !confirm(
      "结束 " +
        scopeName.value +
        " 的专项复核？将保存本轮标注快照。不会自动调用模型。",
    )
  )
    return;
  if (
    await update({
      op: "close",
      scope: scope.value,
      prior: null,
      revs: ids.value.map((i) => props.project.frames[i].rev),
    })
  )
    tab.value = 3;
}
async function reopen() {
  const b = batch.value;
  if (
    !b ||
    !confirm(
      "重新开启专项复核后，需要重新执行后续阶段。已有快照及历史结果继续保留。",
    )
  )
    return;
  if (await update({ op: "reopen", id: b.id, sequence: b.sequence }))
    tab.value = 2;
}
function showPasses() {
  close();
  emit("passes", scope.value);
}
function models() {
  close();
  emit("models");
}
function blocks(split: string) {
  return (
    loading.value ||
    !!failure.value ||
    ledger.value.runs.some((b) => !b.closed && (!split || split === b.scope))
  );
}
const dirty = ref(false);
const result = computed(() => batch.value && completion(batch.value));
const archivedRuns = computed(() => runs.value.filter((r) => !!r.final));
function recordVerdict(i: number, k: number, v: Verdict, seq: number) {
  const b = batch.value!,
    row = b.rows.find((t) => t.i === i)!;
  b.sequence = seq;
  (row.judgments ??= {})[k] = v;
  (row.trail ??= []).push({ k, ...v });
}
async function complete() {
  const b = batch.value;
  if (
    !b ||
    b.final ||
    !confirm(
      "保存 " +
        scopeName.value +
        " 的只读最终版本？后续修订需重新开启复核流程。",
    )
  )
    return;
  await update({
    op: "archive",
    id: b.id,
    sequence: b.sequence,
    confirm: true,
  });
}
function exportVersion(b: Batch, fmt: string) {
  if (!b.final) return;
  const name =
    props.project.name + "-" + (b.scope || "all") + "-" + b.id.slice(0, 8);
  if (fmt === "json") {
    download(name + ".json", {
      schema: "LabelDesk/final-1",
      project: props.project.id,
      name,
      classes: props.project.classes,
      views: props.project.views,
      batch: b,
    });
    return;
  }
  const frames = b.final.rows.map((row) => {
    const f = props.project.frames[row.i];
    return {
      ...f,
      state: { ...f.state, items: row.items, whole: true, draft: null },
    };
  });
  exportLabels({ ...props.project, name, frames }, fmt);
}
defineExpose({ blocks, refresh, open });
</script>
<template>
  <div class="pipeline" aria-label="标注流水线">
    <label v-if="splits.length > 1" class="laneScope"
      ><Layers /><select
        aria-label="流水线数据范围"
        :value="scope"
        :disabled="!!round || disabled"
        @change="emit('scope', ($event.target as HTMLSelectElement).value)"
      >
        <option v-for="s in splits" :key="s" :value="s">
          {{ s || "未划分" }}
        </option>
      </select></label
    >
    <button
      v-for="(s, k) in steps"
      :key="k"
      class="laneStep"
      :class="failure ? 'error' : s.flag"
      :disabled="disabled"
      :title="s.label + ' · ' + s.note"
      :aria-label="s.label + ' · ' + s.note"
      @click="open(k)"
    >
      <span class="laneIcon"
        ><CircleAlert v-if="failure || s.flag === 'error'" /><Check
          v-else-if="s.flag === 'done'"
        /><LoaderCircle
          v-else-if="s.flag === 'active'"
          class="spinning"
        /><Clock3 v-else-if="s.flag === 'waiting'" /><span v-else>{{
          k + 1
        }}</span></span
      >
      <span
        ><b>{{ s.label }}</b
        ><small>{{ failure ? "重试" : s.note }}</small></span
      >
    </button>
  </div>
  <dialog
    :class="{
      wideFinal:
        tab === 4 &&
        batch &&
        !stale &&
        !metrics(batch).left &&
        !round &&
        !loading,
    }"
    @close="
      tab = 0;
      dirty = false;
    "
    ref="dialog"
    class="flowDialog"
    @keydown.stop
    @cancel.prevent="close"
    @click.self="close"
  >
    <div class="flowHeading">
      <strong>{{ steps[tab].label }}</strong><span
        >{{ scopeName }} · {{ ids.length }} 组</span
      ><span class="grow"></span
      ><button
        class="icon"
        title="刷新流程"
        @click="refresh"
        :disabled="busy || loading || dirty"
      >
        <RefreshCw /></button
      ><button class="icon" title="关闭流程" @click="close" :disabled="busy">
        <X />
      </button>
    </div>
    <div class="flowBody">
      <p v-if="failure" class="flowWarning" role="alert">
        {{ failure }} <button @click="refresh">刷新状态</button>
      </p>
      <p v-else-if="loading">正在读取流程…</p>
      <template v-else-if="tab === 0">
        <h3>
          {{ archived ? "已导入原标注与历史初筛" : "数据准备与 AI 初标" }}
        </h3>
        <p>已准备 {{ steps[0].note }} 组。已有标注可直接进入人工审核。</p>
        <button v-if="!archived && !round" @click="models">
          打开 AI 工作台
        </button>
      </template>
      <template v-else-if="tab === 1">
        <h3>已审核 {{ steps[1].note }} 组</h3>
        <p>逐框核验后确认整图才计入完成。点击主界面的“历史”可查看各图版本。</p>
        <button @click="close">返回审核台</button>
      </template>
      <template v-else-if="tab === 2">
        <p v-if="stale" class="flowWarning">
          快照之后标注发生了变化。请重新开启专项复核后再继续。
        </p>
        <p v-else-if="batch">
          专项复核于
          {{ new Date(batch.created).toLocaleString() }} 结束，当前快照已保存。
        </p>
        <p v-else>
          只需复核易混淆的类别。结束本阶段前，请完成该范围内已开始的轮次。
        </p>
        <div v-for="r in passes" :key="r.id" class="passStatus">
          <strong>{{ r.name }}</strong><span class="grow"></span
          >{{ r.checked }} / {{ r.total }} 组
          <b>{{ r.open ? "进行中" : "已完成" }}</b>
        </div>
        <p v-if="!passes.length">尚无专项轮次，可以直接结束本阶段。</p>
        <p v-if="round">请先返回审核台并退出当前轮次。</p>
        <template v-else>
          <button @click="showPasses" :disabled="busy">
            {{ batch ? "查看专项记录" : "新建或继续专项复核" }}<ChevronRight />
          </button>
          <button v-if="batch" @click="reopen" :disabled="busy">
            <RotateCcw />重新开启专项复核
          </button>
          <button
            v-else
            class="primary"
            @click="finishPass"
            :disabled="!ready || busy"
          >
            结束专项复核并保存快照
          </button>
          <small v-if="!batch && steps[1].flag !== 'done'"
            >先完成本范围内的人工审核。</small
          >
        </template>
        <details v-if="runs.length">
          <summary>标注快照 · {{ runs.length }} 版</summary>
          <button
            v-for="r in runs"
            :key="r.id"
            @click="
              download('review-' + r.id + '.json', {
                ...r,
                rows: r.rows.map((a) => ({
                  ...a,
                  name: project.frames[a.i].name,
                })),
              })
            "
          >
            {{ new Date(r.created).toLocaleString() }} · 下载快照
          </button>
        </details>
      </template>
      <template v-else-if="tab === 3">
        <p v-if="!batch">请先在“专项复核”中结束本阶段并保存快照。</p>
        <p v-else-if="stale" class="flowWarning">
          标注或专项清单有变化。请重新开启专项复核。
        </p>
        <p v-else-if="round">请先退出专项复核。</p>
        <FlowAudit
          v-else
          :key="batch.id"
          :batch="batch"
          :project="project"
          :private-only="archived"
          @saved="
            (i, v) => {
              if (batch) {
                batch.sequence = v.sequence;
                batch.config = v.config;
                batch.rows.find((r) => r.i === i)!.audit = v.audit;
              }
            }
          "
          @busy="busy = $event"
          @next="tab = 4"
        />
      </template>
      <template v-else-if="tab === 4">
        <p v-if="round">请先退出专项复核。</p>
        <p v-else-if="stale" class="flowWarning">
          上游结果已变化，请重新进行专项复核。旧的最终版本仍可下载。
        </p>
        <p v-else-if="!batch || metrics(batch).left">
          AI 全面复核完成后，才可终审。失败项需要先重试。
        </p>
        <FlowFinal
          v-else
          :key="batch.id"
          :batch="batch"
          :project="project"
          :touch="touch"
          @busy="busy = $event"
          @dirty="dirty = $event"
          @finish="tab = 5"
          @saved="recordVerdict"
        />
      </template>
      <template v-else>
        <template v-if="batch && !stale && !metrics(batch).left && result">
          <h3>
            {{
              batch.final
                ? "最终版本已保存"
                : result.remaining
                  ? "仍有疑问待处理"
                  : "可以确认最终版本"
            }}
          </h3>
          <div class="archiveStats">
            <span
              >本轮图组<b>{{ batch.rows.length }}</b></span
            >
            <span
              >已终审疑问<b
                >{{ result.done }} / {{ metrics(batch).issues }}</b
              ></span
            >
            <span
              >已抽查图组<b>{{ result.sampled }}</b></span
            >
            <span
              >维持人工<b>{{ result.kept }}</b></span
            >
            <span
              >采纳建议<b>{{ result.accepted }}</b></span
            >
            <span
              >手动修改<b>{{ result.manual }}</b></span
            >
          </div>
          <p v-if="!batch.final">
            仅发布到本机版本记录，原人工标注和各轮决定均保留。无疑问图组可选抽查。
          </p>
          <button v-if="!round" @click="tab = 4" :disabled="busy">
            {{ batch.final ? "回看终审" : "查看疑问与抽查" }}
          </button>
          <button
            v-if="!batch.final && !round"
            class="primary"
            @click="complete"
            :disabled="busy || result.remaining > 0"
          >
            确认完成并保存最终版本
          </button>
        </template>
        <p v-else-if="!archivedRuns.length">
          本范围尚未完成全流程，请先完成上游阶段。
        </p>
        <p v-else>以下是已保存的历史版本，和当前工作进度分开保管。</p>
        <div class="downloadVersion" v-for="b in archivedRuns" :key="b.id">
          <strong
            >{{ new Date(b.final!.at).toLocaleString() }} ·
            {{ b.id.slice(0, 8) }}</strong
          >
          <p>
            {{ scopeName }} · {{ b.final!.rows.length }} 组 ·
            {{
              b.final!.rows.reduce(
                (n, row) =>
                  n + row.items.filter((item) => item.act !== "remove").length,
                0,
              )
            }}
            个有效框
          </p>
          <div>
            <button
              v-for="fmt in ['labelme', 'yolo', 'coco']"
              :key="fmt"
              @click="exportVersion(b, fmt)"
            >
              {{ fmt.toUpperCase() }}
            </button>
          </div>
          <button @click="exportVersion(b, 'json')">
            下载完整终审记录 JSON
          </button>
        </div>
      </template>
    </div>
  </dialog>
</template>
