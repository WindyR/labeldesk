<script setup lang="ts">
import { computed, ref } from "vue";
import { Sparkles, ChevronRight, X, LocateFixed } from "@lucide/vue";
import type { Frame, Rect } from "../core.ts";
import Archive from "./Archive.vue";

const props = defineProps<{ frame: Frame; k: number; scene: boolean }>();
const emit = defineEmits<{ locate: [r: Rect] }>();
const panel = ref<HTMLDialogElement>();
const archive = computed(() => props.frame.archive!);
const cell = computed(() => archive.value.cells[props.k]);
const whole = computed(() => props.scene || !cell.value);
const outside = computed(
  () => archive.value.observations.length || archive.value.extras.length,
);
const train = computed(() => props.frame.split === "train");
// Pick one original field. Do not synthesize a verdict or turn a past note into a prediction.
const lead = computed(() => {
  const a = archive.value,
    b = cell.value;
  const trainScene = train.value;
  const candidates = whole.value
    ? [
        ["整图待核", a.context[trainScene ? 4 : 5]],
        ["框外线索", a.observations[0] || a.extras[0]],
        [trainScene ? "其他" : "疑似漏标", a.context[3]],
        ["疑似重复", trainScene ? "" : a.context[4]],
        ["配准", a.context[2]],
        ["I 图", a.context[0]],
        ["R 图", a.context[1]],
      ]
    : [
        ["补充复看", b.fresh],
        ["待核", b.detail[3]],
        [train.value ? "类别依据" : "框界", b.detail[train.value ? 1 : 2]],
        [train.value ? "框界" : "I 图", b.detail[train.value ? 2 : 0]],
        [train.value ? "局部所见" : "R 图", b.detail[train.value ? 0 : 1]],
      ];
  return (
    candidates.find(([, text]) => text?.trim()) || [
      "初筛",
      "没有单独的待核提示，请按图像核验。",
    ]
  );
});
function locate(r: Rect) {
  if (!r) return;
  panel.value?.close();
  emit("locate", r);
}
</script>
<template>
  <div class="brief">
    <button
      class="briefOpen"
      aria-haspopup="dialog"
      aria-label="查看全部初筛意见"
      @click="panel?.showModal()"
    >
      <span class="briefTop"
        ><Sparkles />GPT 初筛 · {{ whole ? "整图" : "原框 " + (k + 1)
        }}<span class="grow"></span
        ><span class="briefMore">看全部<ChevronRight /></span
      ></span>
      <span class="briefText"
        ><b>{{ lead[0] }}</b
        >{{ lead[1] }}</span
      >
      <span class="briefFoot" v-if="outside || (!whole && cell.notes.length)">
        <span v-if="outside"><LocateFixed />有框外线索</span>
        <span v-if="!whole && cell.notes.length"
          >另有 {{ cell.notes.length }} 条记录</span
        >
      </span>
    </button>
    <dialog
      ref="panel"
      class="reading"
      aria-label="完整初筛意见"
      @keydown.stop
      @click.self="panel?.close()"
    >
      <div class="readingTitle">
        <Sparkles />GPT 历史初筛 <small>仅供参考</small
        ><button aria-label="关闭初筛意见" @click="panel?.close()">
          <X />关闭
        </button>
      </div>
      <Archive
        :frame="frame"
        :k="k"
        :scene="whole"
        :reading="true"
        @locate="locate"
      />
    </dialog>
  </div>
</template>
