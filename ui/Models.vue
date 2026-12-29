<script setup lang="ts">
import { ref, computed, onBeforeUnmount, watch } from "vue";
import {
  profile,
  copy,
  overlap,
  type Frame,
  type Profile,
  type Project,
  type AI,
} from "../core.ts";
import { api } from "./io.ts";
import { Sparkles, Square } from "@lucide/vue";
const props = defineProps<{
  p: Project & { id: string };
  index: number;
  subset: number[];
  save: (
    i: number,
    action: string,
    binding: { pid: string; frame: Frame; rev: number },
  ) => Promise<boolean>;
}>();
const emit = defineEmits<{ busy: [boolean] }>();
const key = ref(""),
  rules = ref(props.p.rules),
  mode = ref<"detect" | "review">("detect"),
  scope = ref("current"),
  running = ref(false),
  progress = ref(""),
  error = ref(""),
  selected = ref(-1);
const profiles = ref<Profile[]>([]);
try {
  profiles.value = profile
    .array()
    .parse(JSON.parse(localStorage.getItem("desk.profiles") || "[]"));
} catch {}
const cfg = ref<Profile>({ model: "", url: "", scale: "pixel" });
function select() {
  key.value = "";
  cfg.value = copy(
    profiles.value[selected.value] || { model: "", url: "", scale: "pixel" },
  );
}
function validated() {
  const value = profile.parse(cfg.value),
    u = new URL(value.url);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    !(
      u.protocol === "https:" ||
      (u.protocol === "http:" &&
        ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname))
    )
  )
    throw Error("使用不带凭据和参数的 HTTPS 或本机 HTTP 地址");
  return value;
}
function store() {
  try {
    const val = validated();
    const i = profiles.value.findIndex(
      (p) => p.url === val.url && p.model === val.model,
    );
    if (i < 0) profiles.value.push(val);
    else profiles.value[i] = val;
    selected.value = i < 0 ? profiles.value.length - 1 : i;
    localStorage.setItem("desk.profiles", JSON.stringify(profiles.value));
    progress.value = "配置已保存在当前浏览器，密钥未保存";
    error.value = "";
  } catch {
    error.value = "请填写有效地址和模型 ID，地址中不要包含凭据或参数";
  }
}
function sameHost(provider?: string) {
  try {
    return new URL(cfg.value.url).origin === provider;
  } catch {
    return false;
  }
}
const targets = computed(() => {
  if (scope.value === "current") return [props.index];
  return props.subset.filter((i) => {
    const f = props.p.frames[i];
    return (
      !f.state.whole &&
      !f.state.draft &&
      !(
        f.state.ai?.mode === mode.value &&
        sameHost(f.state.ai.provider) &&
        f.state.ai.model === cfg.value.model &&
        f.state.ai.prompt === rules.value &&
        f.state.ai.scale === cfg.value.scale
      ) &&
      !(mode.value === "detect" && f.state.ai)
    );
  });
});
function apply(f: Frame, ai: AI) {
  f.state.ai = ai;
  ai.objects.forEach((b, ref) => {
    if (f.state.items.some((v) => v.c === b.c && overlap(v.bb, b.bb) > 0.9))
      return;
    f.state.items.push({
      c: b.c,
      bb: b.bb,
      origin: "ai",
      ref,
      act: "todo",
      memo: b.reason,
    });
  });
  f.state.whole = false;
}
let abort: AbortController | undefined;
function cancelTask() {
  abort?.abort();
}
onBeforeUnmount(() => {
  cancelTask();
  window.removeEventListener("pagehide", cancelTask);
  key.value = "";
});
window.addEventListener("pagehide", cancelTask);
watch(() => props.p, cancelTask, { flush: "sync" });
async function run() {
  if (running.value) return;
  const taskProject = props.p,
    pid = taskProject.id;
  error.value = "";
  progress.value = "";
  try {
    const config = validated(),
      list = [...targets.value];
    if (!list.length) throw Error("该范围没有待运行样本");
    if (list.some((i) => props.p.frames[i].state.draft))
      throw Error("先处理当前绘制草稿");
    if (
      !confirm(
        "即将向 " +
          config.url +
          " 发送 " +
          list.length +
          " 组原图的所有通道、类别与规则" +
          (mode.value === "review" ? "及当前框" : "") +
          "。可能产生费用。新意见会保留在历史中，当前图片需要重新确认。请确认有权发送这些数据并继续。",
      )
    )
      return;
    abort = new AbortController();
    running.value = true;
    emit("busy", true);
    let count = 0;
    for (const i of list) {
      if (abort.signal.aborted) break;
      if (props.p !== taskProject || props.p.id !== pid)
        throw Error("任务项目已变化，已暂停");
      const f = taskProject.frames[i],
        binding = { pid, frame: f, rev: f.rev };
      progress.value =
        "已保存 " + count + " / " + list.length + " · 正在分析 " + f.name;
      const ai = await api<AI>(
        "projects/" + pid + "/" + i + "/infer",
        {
          ...config,
          rules: rules.value,
          key: key.value,
          mode: mode.value,
          consent: true,
          rev: f.rev,
        },
        abort.signal,
      );
      if (abort.signal.aborted) break;
      if (
        props.p !== taskProject ||
        props.p.id !== pid ||
        taskProject.frames[i] !== f ||
        f.rev !== binding.rev
      )
        throw Error("任务对象已变化，已暂停");
      apply(f, ai);
      if (
        !(await props.save(
          i,
          "AI " + (mode.value === "review" ? "复核" : "预标注"),
          binding,
        ))
      )
        throw Error("保存失败，已暂停。请先重试保存。");
      count++;
    }
    progress.value =
      (abort.signal.aborted ? "已暂停" : "已完成") +
      " · 已保存 " +
      count +
      " / " +
      list.length +
      " 组";
  } catch (e: any) {
    error.value =
      e.name === "AbortError"
        ? "已暂停，已保存的结果保留"
        : e.message?.startsWith("[")
          ? "请填写模型参数"
          : e.message;
    progress.value = "";
  } finally {
    running.value = false;
    emit("busy", false);
  }
}
</script>
<template>
  <fieldset :disabled="running" class="form">
    <label
      >模型配置<select v-model="selected" @change="select">
        <option :value="-1">＋ 新配置</option>
        <option v-for="(c, i) in profiles" :key="i" :value="i">
          {{ c.model }} · {{ c.url }}
        </option>
      </select></label
    >
    <label
      >OpenAI 兼容接口，需支持图像输入<input
        v-model.trim="cfg.url"
        placeholder="https://服务地址/v1 或 http://127.0.0.1:端口/v1"
        @input="key = ''"
    /></label>
    <div class="duo">
      <label
        >模型 ID<input
          v-model.trim="cfg.model"
          placeholder="服务商提供的模型名称"
      /></label>
      <label
        >输出坐标 · 左上右下<select v-model="cfg.scale">
          <option value="pixel">原始像素</option>
          <option value="1000">归一化到 0–1000</option>
          <option value="unit">归一化到 0–1</option>
        </select></label
      >
    </div>
    <div class="row">
      <label class="grow"
        >API Key（关闭面板即清除）<input
          type="password"
          autocomplete="off"
          v-model.trim="key"
          placeholder="本地服务可留空" /></label
      ><button style="align-self: end" @click="store">保存配置</button>
    </div>
    <label
      >本次模型判读规则<textarea v-model="rules" maxlength="8000"></textarea>
    </label>
    <div class="duo">
      <label
        >任务<select v-model="mode">
          <option value="detect">独立预标注</option>
          <option value="review">审核已有框与漏标</option>
        </select></label
      >
      <label
        >运行范围<select v-model="scope">
          <option value="current">仅当前图</option>
          <option value="batch">当前筛选中的待处理图</option>
        </select></label
      >
    </div>
    <small
      >批量任务逐图保存。跳过已确认整图、草稿和本轮已处理项，预标注跳过已有 AI
      结果的图。中断后按同一筛选和配置续跑。建议先试一张。</small
    >
    <small
      >模型新增的候选框全部等待人工判断。不会自动替换原框或人工结论。</small
    >
    <button class="primary" :disabled="!targets.length" @click="run">
      <Sparkles />运行 {{ targets.length }} 组 · 发送前确认
    </button>
  </fieldset>
  <p v-if="progress">{{ progress }}</p>
  <p v-if="error" class="bad">{{ error }}</p>
  <button v-if="running" @click="abort?.abort()"><Square />暂停任务</button>
</template>
