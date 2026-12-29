<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted } from "vue";
import { Sparkles, LocateFixed } from "@lucide/vue";
import type { Frame, Rect } from "../core.ts";
const props = defineProps<{
  frame: Frame;
  k: number;
  scene: boolean;
  reading?: boolean;
}>();
const emit = defineEmits<{ locate: [r: Rect] }>();
const a = computed(() => props.frame.archive!);
const b = computed(() => a.value.cells[props.k]);
const train = computed(() => props.frame.split === "train");
const tab = ref(b.value && !props.scene ? "box" : "scene");
const page = ref(0),
  total = ref(1),
  sheet = ref<HTMLElement>();
function measure() {
  const el = sheet.value;
  if (props.reading || !el || !el.clientWidth) return;
  total.value = Math.max(
    1,
    Math.round((el.scrollWidth + 16) / (el.clientWidth + 16)),
  );
  page.value = Math.min(page.value, total.value - 1);
}
function reveal(event: FocusEvent) {
  const el = sheet.value;
  if (props.reading || !el) return;
  const x =
    (event.currentTarget as HTMLElement).getBoundingClientRect().left -
    el.getBoundingClientRect().left;
  page.value = Math.min(
    total.value - 1,
    Math.max(0, Math.floor(x / (el.clientWidth + 16))),
  );
}
const observer = new ResizeObserver(measure);
onMounted(() => {
  if (sheet.value) observer.observe(sheet.value);
  measure();
});
onUnmounted(() => observer.disconnect());
watch(
  tab,
  () => {
    page.value = 0;
    if (props.reading && sheet.value?.parentElement)
      sheet.value.parentElement.scrollTop = 0;
    measure();
  },
  { flush: "post" },
);
const labels = computed(() =>
  train.value
    ? ["局部所见", "类别依据", "框界", "待核"]
    : ["I 图", "R 图", "框界", "待核"],
);
const context = computed(() =>
  train.value
    ? ["I 图", "R 图", "配准", "其他", "待核"]
    : ["I 图", "R 图", "配准", "疑似漏标", "疑似重复", "待核"],
);
</script>
<template>
  <section class="archive">
    <div v-if="!reading" class="row archiveHead">
      <Sparkles /> GPT 历史初筛
      <div class="grow"></div>
      <small v-if="total === 1">仅供参考</small>
      <div v-else class="paging row">
        <button title="上一页建议" @click="page--" :disabled="!page">‹</button>
        <small>{{ page + 1 }} / {{ total }}</small>
        <button
          title="下一页建议"
          @click="page++"
          :disabled="page >= total - 1"
        >
          ›
        </button>
      </div>
    </div>
    <div class="row tabs">
      <button
        v-if="b"
        :class="{ selected: tab === 'box' }"
        @click="tab = 'box'"
      >
        原框 {{ k + 1 }} · {{ frame.original[k].c }}
      </button>
      <button :class="{ selected: tab === 'scene' }" @click="tab = 'scene'">
        整图意见
      </button>
      <button
        v-if="a.observations.length || a.extras.length"
        :class="{ selected: tab === 'outside' }"
        @click="tab = 'outside'"
      >
        框外
      </button>
    </div>
    <div class="paperWindow">
      <div
        class="paper"
        ref="sheet"
        :style="{
          transform:
            'translateX(calc(-' + page * 100 + '% - ' + page * 16 + 'px))',
        }"
      >
        <template v-if="tab === 'box' && b">
          <p v-if="b.fresh" class="highlight">
            <strong>补充复看</strong>{{ b.fresh }}
          </p>
          <p v-else-if="b.detail[3]" class="highlight">
            <strong>待核</strong>{{ b.detail[3] }}
          </p>
          <p
            v-for="(t, i) in b.notes"
            :key="'note' + i"
            :class="t.startsWith('上次人工') ? 'manual' : 'hint'"
          >
            {{ t }}
          </p>
          <div class="facts">
            <template v-for="(v, i) in b.detail" :key="i"
              ><p v-if="v && v !== b.fresh && (b.fresh || i !== 3)">
                <strong>{{ labels[i] }}</strong>{{ v }}
              </p></template
            >
          </div>
        </template>
        <template v-if="tab === 'scene'">
          <div class="facts">
            <template v-for="(v, i) in a.context" :key="i"
              ><p v-if="v">
                <strong>{{ context[i] }}</strong>{{ v }}
              </p></template
            >
          </div>
        </template>
        <template v-if="tab === 'outside'">
          <p v-for="v in a.extras" :key="v">{{ v }}</p>
          <div v-for="(v, i) in a.observations" :key="i">
            <button
              class="locate"
              @focus="reveal"
              @click="emit('locate', frame.regions![i])"
            >
              <LocateFixed />定位观察区 {{ i + 1 }}
            </button>
            <p>{{ v }}</p>
          </div>
          <small>粉色虚线标出观察区，尚未认定为缺陷。</small>
        </template>
        <div class="tags">
          <span v-for="t in frame.tags" :key="t">{{ t }}</span>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
.inspector section.archive {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 1;
  padding: 12px 16px;
  background: #f7f9ff;
  font-size: 13px;
  line-height: 1.65;
  color: #304561;
  gap: 9px;
  overflow-wrap: anywhere;
}
.archiveHead {
  font-size: 14px;
  color: #384eba;
  font-weight: 650;
}
.archiveHead small {
  font-weight: 400;
}
.tabs {
  gap: 5px;
}
.tabs button,
.locate {
  height: 29px;
  padding: 0 9px;
  font-size: 12px;
}
.locate {
  color: #a1286c;
  margin: 0 0 5px;
}
.paperWindow {
  overflow: clip;
  flex: 1;
  min-height: 0;
}
.paper {
  height: 100%;
  column-count: 1;
  column-fill: auto;
  column-gap: 16px;
  overflow-wrap: anywhere;
  orphans: 1;
  widows: 1;
}
.paper p,
.paper .tags {
  margin: 0 0 6px;
}
.paper .tags {
  display: block;
}
.paper .tags span {
  display: inline-block;
  margin: 1px 4px 1px 0;
}
.paper .highlight,
.manual,
.hint {
  box-decoration-break: clone;
  -webkit-box-decoration-break: clone;
}
.paging button {
  width: 25px;
  height: 24px;
  padding: 0;
  font-size: 19px;
}
.archiveHead {
  min-height: 24px;
}
@media (max-height: 800px) {
  .inspector section.archive {
    padding: 9px 14px;
    gap: 6px;
    line-height: 1.53;
  }
}
strong {
  color: #425b98;
  margin-right: 8px;
}
.highlight,
.manual,
.hint {
  padding: 9px 11px;
  border-radius: 6px;
  background: #e8efff;
  color: #243f80;
}
.manual {
  background: #fff1d9;
  color: #794407;
}
.hint {
  background: #e8edf6;
  color: #334665;
}
.tags span {
  font-size: 11px;
}
</style>
