<script setup lang="ts">
import { ref } from "vue";
import { api, importSet, splitList } from "./io.ts";
import { defaultClasses, demo } from "./demo.ts";
import { FolderOpen, FolderPlus } from "@lucide/vue";
const emit = defineEmits<{ created: [string]; busy: [boolean] }>();
const name = ref(""),
  views = ref("RGB"),
  classes = ref("缺陷"),
  format = ref("labelme"),
  rules = ref(""),
  numeric = ref(false),
  progress = ref(""),
  error = ref("");
const files = ref<File[]>([]),
  legacy = ref<File>(),
  answers = ref<File>(),
  backup = ref<File>();
function pick(e: Event, kind: string) {
  const list = Array.from((e.target as HTMLInputElement).files || []);
  if (kind === "dir") {
    files.value = list;
    if (!name.value)
      name.value = list[0]?.webkitRelativePath.split("/")[0] || "";
  } else if (kind === "legacy") legacy.value = list[0];
  else if (kind === "backup") backup.value = list[0];
  else answers.value = list[0];
}
function ir() {
  views.value = "I,R";
  classes.value = defaultClasses;
  format.value = "labelme";
  numeric.value = true;
  rules.value =
    "I 为反射强度，R 为几何残差伪彩。同一缺陷只计一次，检查跨边、漏标、类别和范围。";
}
async function create(sample: boolean) {
  error.value = "";
  progress.value = "正在准备…";
  emit("busy", true);
  try {
    const p = sample
      ? await demo()
      : await importSet(
          {
            name: name.value,
            views: splitList(views.value),
            classes: splitList(classes.value),
            rules: rules.value,
            format: format.value,
            files: files.value,
            legacy: legacy.value,
            answers: answers.value,
            backup: backup.value,
            numeric: numeric.value,
          },
          (s) => (progress.value = s),
        );
    const n = p.frames.filter((f) => !f.original.length).length;
    if (
      !sample &&
      !confirm(
        "将创建独立项目，共 " +
          p.frames.length +
          " 组图像、" +
          p.frames.reduce((s, f) => s + f.original.length, 0) +
          " 个原框，含 " +
          n +
          " 组无原框样本。请确认类别和数量符合预期。",
      )
    )
      return;
    emit("created", (await api("projects", p)).id);
  } catch (e: any) {
    error.value = e.message;
  } finally {
    progress.value = "";
    emit("busy", false);
  }
}
</script>
<template>
  <fieldset :disabled="!!progress" class="form">
    <div class="row">
      <button @click="ir">套用 I/R 四类配置</button
      ><button @click="create(true)">创建合成演示项目</button>
    </div>
    <label
      >项目名称<input v-model="name" placeholder="例如 · 钢管表面缺陷"
    /></label>
    <label class="folder"
      ><FolderOpen />{{
        files.length
          ? "已选择 " + files.length + " 个文件 · 重新选择"
          : "选择图片所在目录"
      }}<input
        hidden
        webkitdirectory
        multiple
        type="file"
        @change="pick($event, 'dir')"
    /></label>
    <small
      >图片会复制到本机项目缓存。单通道可选平铺目录，多通道按同名子目录配对，首通道提供标注。请只选目标数据目录。</small
    >
    <div class="duo">
      <label>通道名称，逗号分隔<input v-model="views" /></label>
      <label
        >原标注<select v-model="format">
          <option value="none">无标注</option>
          <option value="labelme">Labelme 矩形</option>
          <option value="yolo">YOLO 检测（从 0 起）</option>
        </select></label
      >
    </div>
    <label>类别，按顺序用逗号分隔<input v-model="classes" /></label>
    <label v-if="format === 'labelme'" class="check"
      ><input type="checkbox" v-model="numeric" />Labelme 使用从 1
      起算的数字标签</label
    >
    <label
      >项目判读规则<textarea
        v-model="rules"
        placeholder="可选，说明模态含义、类别边界和反例"
      ></textarea>
    </label>
    <details>
      <summary>迁移原审核台 / 恢复本工具备份</summary>
      <div class="form">
        <small
          >旧版请先套用 I/R
          配置，选择原始数据目录及对应页面。仅提取内嵌数据，不执行脚本。旧版未提供逐图内容哈希，请确认来源一致。</small
        >
        <label
          >旧 REVIEW.html<input
            type="file"
            accept=".html"
            @change="pick($event, 'legacy')"
        /></label>
        <label
          >旧版决定 JSON（可选）<input
            type="file"
            accept=".json"
            @change="pick($event, 'answers')"
        /></label>
        <label
          >或从 LabelDesk 备份新建，仍需原图目录<input
            type="file"
            accept=".json"
            @change="pick($event, 'backup')"
        /></label>
      </div>
    </details>
    <p v-if="error" class="bad">{{ error }}</p>
    <button class="primary" @click="create(false)">
      <FolderPlus />{{ progress || "创建并打开" }}
    </button>
  </fieldset>
</template>
