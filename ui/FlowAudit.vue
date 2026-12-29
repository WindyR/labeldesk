<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { Check, RotateCcw, LoaderCircle, Pause, Play } from "@lucide/vue";
import type { Project } from "../core.ts";
import {
  metrics,
  type ModelSpec,
  type Batch,
  type AuditResult,
} from "../flow.ts";
import { api, download } from "./io.ts";
const props = defineProps<{
  batch: Batch;
  project: Project & { id: string };
  privateOnly: boolean;
}>();
const emit = defineEmits<{
  busy: [v: boolean];
  next: [];
  saved: [i: number, v: ResponseBody];
}>();
type ResponseBody = {
  id: string;
  sequence: number;
  config?: ModelSpec;
  audit: AuditResult;
};
const cfg = ref<ModelSpec>({
  ...(props.batch.config ?? { model: "", url: "", scale: "pixel", rules: "" }),
});
const secret = ref(""),
  consent = ref(false),
  running = ref(false),
  pausing = ref(false),
  status = ref(""),
  error = ref("");
const progress = computed(() => metrics(props.batch));
const findings = computed(() =>
  props.batch.rows.filter((r) => r.audit?.error || r.audit?.concerns?.length),
);
const ready = computed(
  () => !!cfg.value.url.trim() && !!cfg.value.model.trim() && consent.value,
);
function pause() {
  pausing.value = true;
}
function hide() {
  if (document.hidden) pause();
}
document.addEventListener("visibilitychange", hide);
onBeforeUnmount(() => {
  pause();
  document.removeEventListener("visibilitychange", hide);
  secret.value = "";
});
async function run(mode: "one" | "all" | "retry") {
  if (running.value || !ready.value) return;
  const b = props.batch,
    q = b.rows.filter(
      (t) => !t.audit?.concerns && (mode !== "retry" || t.audit?.error),
    );
  if (!q.length) return;
  const work = mode === "one" ? q.slice(0, 1) : q;
  const calls = work.reduce((s, t) => s + (t.audit?.blind ? 1 : 2), 0);
  error.value = "";
  let url: URL;
  try {
    url = new URL(cfg.value.url);
  } catch {
    error.value = "请填写完整的模型服务地址";
    return;
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !["https:", "http:"].includes(url.protocol)
  ) {
    error.value = "地址不能包含凭据、参数或片段";
    return;
  }
  if (props.privateOnly && !["127.0.0.1", "[::1]"].includes(url.hostname)) {
    error.value = "历史项目请使用 127.0.0.1 或 [::1] 上的本机模型";
    return;
  }
  if (
    !confirm(
      "将向 " +
        url.origin +
        " 发送 " +
        work.length +
        " 组多通道图像及标注，预计最多 " +
        calls +
        " 次模型请求，可能产生费用。现在开始吗？",
    )
  )
    return;
  pausing.value = false;
  running.value = true;
  emit("busy", true);
  let failed = 0;
  try {
    for (const row of work) {
      for (let n = 0; n < 2 && !row.audit?.concerns && !pausing.value; n++) {
        status.value =
          (row.audit?.blind ? "对照人工标注" : "独立看图") +
          " · " +
          props.project.frames[row.i].name;
        const v = await api<ResponseBody>(
          "flow/" + props.project.id,
          {
            op: "audit",
            id: b.id,
            sequence: b.sequence,
            i: row.i,
            config: cfg.value,
            key: secret.value,
            consent: true,
          },
          AbortSignal.timeout(210000),
        );
        if (v.id !== b.id || v.sequence !== b.sequence + 1)
          throw Error("进度发生变化，请刷新流程");
        emit("saved", row.i, v);
        if (v.audit.error) {
          failed++;
          if (
            failed >= 3 ||
            /HTTP (401|403|429)|连接失败/.test(v.audit.error)
          ) {
            pausing.value = true;
            error.value = "检测到服务异常，已暂停。请检查失败明细。";
          }
          break;
        }
        if (v.audit.concerns) failed = 0;
      }
      if (pausing.value) break;
    }
    status.value =
      metrics(b).left === 0
        ? "已完成所有图组"
        : pausing.value
          ? "已暂停，进度已保存"
          : "本次处理结束";
  } catch (e: any) {
    error.value = e.message + "。如请求中断，请先刷新流程核对已保存的进度。";
    status.value = "";
  } finally {
    running.value = false;
    emit("busy", false);
    consent.value = false;
  }
}
</script>
<template>
  <div class="auditGrid">
    <div class="auditSummary">
      <b>已复核 {{ progress.ok }} / {{ progress.total }} 组</b
      ><span class="grow"></span><strong>剩余 {{ progress.left }}</strong>
    </div>
    <progress :value="progress.ok" :max="progress.total"></progress>
    <div class="auditCounts">
      <span
        >无疑问 <b>{{ progress.clear }}</b></span
      ><span
        >有疑问 <b>{{ progress.flagged }}</b></span
      ><span
        >失败 <b>{{ progress.failed }}</b></span
      >
    </div>
    <div v-if="status" role="status" class="auditSummary">
      <LoaderCircle v-if="running" class="spinning" /><Check v-else />{{
        status
      }}
    </div>
    <div v-if="error" role="alert" class="flowWarning">{{ error }}</div>
    <template v-if="running">
      <button class="primary" :disabled="pausing" @click="pause">
        <Pause />{{ pausing ? "等待本次请求结束…" : "暂停复核" }}
      </button>
      <small
        >每次返回后保存进度。请保持当前页面打开，切到后台将暂停后续请求。</small
      >
    </template>
    <template v-else-if="progress.left">
      <p>先独立看图，再对照有效标注。仅保存建议，原标注保持不变。</p>
      <small v-if="privateOnly"
        >历史项目限本机模型服务，请确认服务不会向外转发数据。</small
      >
      <label
        >兼容 Chat Completions 的服务地址<input
          v-model.trim="cfg.url"
          type="url"
          autocomplete="off"
          placeholder="http://127.0.0.1:8000/v1"
          :disabled="!!batch.config"
      /></label>
      <div class="duo">
        <label
          >视觉模型<input
            v-model.trim="cfg.model"
            placeholder="模型 ID"
            :disabled="!!batch.config"
        /></label>
        <label
          >输出坐标<select v-model="cfg.scale" :disabled="!!batch.config">
            <option value="pixel">原图像素</option>
            <option value="1000">0 到 1000</option>
            <option value="unit">0 到 1</option>
          </select></label
        >
      </div>
      <label
        >密钥（按需填写）<input
          type="password"
          v-model="secret"
          autocomplete="off"
          placeholder="关闭窗口后清除"
      /></label>
      <details>
        <summary>补充判读规则</summary>
        <textarea
          v-model="cfg.rules"
          maxlength="3800"
          placeholder="可填写类别边界及判定标准"
          :disabled="!!batch.config"
        />
      </details>
      <small v-if="batch.config"
        >本轮沿用已确认的服务和规则。如需更换，请重新开启专项复核。</small
      >
      <label class="auditConsent"
        ><input
          v-model="consent"
          type="checkbox"
        />允许向上述服务发送当前范围的图像、类别、规则和标注。剩余最多
        {{ progress.calls }} 次请求，可能收费。</label
      >
      <div class="duo">
        <button @click="run('one')" :disabled="!ready">先复核一组</button>
        <button class="primary" @click="run('all')" :disabled="!ready">
          <Play />{{ batch.config ? "继续复核" : "全面复核" }}
        </button>
      </div>
      <button v-if="progress.failed" :disabled="!ready" @click="run('retry')">
        <RotateCcw />仅重试失败组
      </button>
    </template>
    <button v-else class="primary" @click="emit('next')">
      查看人工终审 · {{ progress.issues }} 条疑问
    </button>
    <details v-if="findings.length">
      <summary>疑问和失败明细 · {{ findings.length }} 组</summary>
      <div v-for="r in findings" :key="r.i" class="auditIssue">
        <b>{{ project.frames[r.i].name }}</b>
        <p v-if="r.audit?.error">{{ r.audit.error }}</p>
        <p v-for="(q, n) in r.audit?.concerns" :key="n">
          {{ q.index ? "框 " + q.index : "整图" }} · {{ q.type }}　{{
            q.reason
          }}
        </p>
      </div>
    </details>
    <button
      v-if="!running && batch.config"
      @click="
        download('audit-' + batch.id + '.json', {
          ...batch,
          rows: batch.rows.map((r) => ({
            ...r,
            name: project.frames[r.i].name,
          })),
        })
      "
    >
      下载本轮复核记录
    </button>
  </div>
</template>
