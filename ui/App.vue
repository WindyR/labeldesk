<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted } from "vue";
import {
  ScanLine,
  Hand,
  PanelLeft,
  Plus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Sparkles,
  Download,
  Check,
  CheckCheck,
  Search,
  Scan,
  History,
  ClipboardCheck,
  Trash2,
  PenLine,
  Undo2,
  TriangleAlert,
  X,
  SquareDashedMousePointer,
  EyeOff,
  ArrowRight,
  CloudCheck,
  HelpCircle,
  FolderPlus,
  Layers,
  SlidersHorizontal,
  NotebookPen,
  RotateCcw,
  FileText,
  ChevronUp,
  Settings2,
  CircleCheck,
  CircleDashed,
  Eye,
} from "@lucide/vue";
import {
  done,
  settled,
  risk,
  copy,
  initial,
  type Cursor,
  type State,
  type Project,
  type Rect,
} from "../core.ts";
import { api, download, exportLabels } from "./io.ts";
import {
  scopes,
  finished,
  modified,
  summary,
  nextTarget,
  targets,
  type Round,
  type Scope,
} from "../round.ts";
import FlowBar from "./FlowBar.vue";
const flowEnabled = !!document.querySelector('meta[name="desk-flow"]');
const flowBar = ref<InstanceType<typeof FlowBar>>();
import Stage from "./Stage.vue";
import Archive from "./Archive.vue";
import AdviceBrief from "./AdviceBrief.vue";

import Import from "./Import.vue";
import Models from "./Models.vue";

const touch = ref(
  location.hash === "#touch" || matchMedia("(any-pointer: coarse)").matches,
);
const queueOpen = ref(false);
const layoutKey = "cxr-v69-touch";
try {
  const pref = localStorage.getItem(layoutKey);
  if (pref !== null && location.hash !== "#touch")
    touch.value = pref === "true";
} catch {}
watch(
  touch,
  (enabled) => {
    document.documentElement.classList.toggle("touch", enabled);
    queueOpen.value = false;
  },
  { immediate: true },
);
function switchLayout() {
  touch.value = !touch.value;
  if (location.hash === "#touch")
    window.history.replaceState(null, "", location.pathname + location.search);
  try {
    localStorage.setItem(layoutKey, String(touch.value));
  } catch {}
}
function pickCategory(value: string) {
  modal.value = "";
  if (category.value === value) return;
  category.value = value;
  updateClass();
}

const emptyCursor = (): Cursor => ({
  i: 0,
  k: 0,
  filter: "all",
  search: "",
  kind: "",
  split: "",
  view: null,
  blind: false,
  hidden: false,
});
const p = ref<Project & { id: string; cursor: Cursor | null }>();
const c = ref(emptyCursor()),
  projects = ref<{ name: string; id: string }[]>([]);
const transition = ref(false);
const shield = computed(
  () => !!modal.value || busy.value || transition.value || loading.value,
);
const modal = ref(""),
  busy = ref(false),
  ready = ref(false),
  seen = ref(false),
  loading = ref(true),
  stage = ref<InstanceType<typeof Stage>>();
const error = ref(""),
  notice = ref(""),
  saveError = ref(""),
  positionError = ref(""),
  stamp = ref(""),
  pending = ref(0);
const history = ref<{ rev: number; stamp: string; action: string }[]>([]);
const mode = ref(""),
  adding = ref(false),
  category = ref(""),
  filters = ref(false);
const frames = computed(() => p.value?.frames || []);
const round = ref<Round>(),
  scratch = ref<Project["frames"][number]>(),
  structural = ref(""),
  roundError = ref("");
// A finished round is read-only. Later corrections must not change its on-screen result.
const f = computed<Project["frames"][number]>(() => {
    const live = frames.value[c.value.i];
    if (scratch.value) return scratch.value;
    const snapshot =
      round.value && !counts.value.left ? entry.value?.snapshot : undefined;
    if (!snapshot) return live;
    return {
      ...live,
      rev: snapshot.rev,
      state: { ...live.state, items: snapshot.items, whole: true, draft: null },
    };
  }),
  state = computed(() => f.value.state),
  box = computed(() => state.value.items[c.value.k]);
const stat = computed(() =>
  frames.value.map((f, i) => {
    const result = risk(f);
    const status = f.state.draft
      ? "草稿"
      : f.state.items.some((b) => b.act === "unsure")
        ? "存疑"
        : !f.state.whole && f.state.items.every(settled)
          ? "待整图"
          : "";
    // Keep historical queue membership stable even if a decision changes risk.
    return {
      i,
      status,
      ok: done(f),
      ...result,
      level: f.archive ? (f.priority ?? result.level) : result.level,
    };
  }),
);
const completed = computed(() => stat.value.filter((a) => a.ok).length);
const items = computed(() => frames.value.flatMap((f) => f.state.items));
const splits = computed(() => [
  ...new Set(frames.value.map((f) => f.split).filter(Boolean)),
]);
const acts = {
  todo: "待判",
  keep: "保留",
  change: "已修订",
  remove: "撤销",
  unsure: "存疑",
};
const levels = ["", "优先", "二次", "常规"];
const archived = computed(() => !!frames.value[0]?.archive);

function percent(completed: number, total: number) {
  if (!total) return "—";
  if (completed === total) return "100%";
  const value = Math.round((1000 * completed) / total) / 10;
  if (completed && !value) return "<0.1%";
  return value === 100 ? ">99.9%" : value + "%";
}
const queues = computed(() =>
  [1, 2, 3].map((level) => {
    const rows = stat.value.filter((row) => row.level === level);
    const total = rows.length,
      finished = rows.filter((row) => row.ok).length;
    return {
      level,
      label: levels[level],
      total,
      finished,
      percentage: percent(finished, total),
    };
  }),
);
const hasFresh = (t: Project["frames"][number]) =>
  t.archive?.cells.some((v) => v.fresh);
const groups = computed(() => [
  ["all", "全部图像"],
  ...(archived.value
    ? [
        ["fresh", "GPT 补充复看"],
        ["previous", "上次人工"],
        ["outer", "框外线索"],
      ]
    : []),
  ["1", "优先复核"],
  ["2", "二次核对"],
  ["3", "常规审核"],
  ["open", "未完成"],
  ["defer", "存疑记录"],
  ["changed", "已有修改"],
  ...(!archived.value
    ? [
        ["ai", "AI 已分析"],
        ["outer", "框外线索"],
        ["previous", "上次人工"],
      ]
    : []),
  ["unlabeled", "无原标注"],
]);
const baseMatches = computed(() =>
  stat.value
    .filter(({ i, ok, level }) => {
      const t = frames.value[i],
        { filter, search, split } = c.value;
      if (
        (search && !t.name.toLowerCase().includes(search.toLowerCase())) ||
        (split && t.split !== split)
      )
        return false;
      switch (filter) {
        case "all":
          return true;
        case "open":
          return !ok;
        case "defer":
          return t.state.items.some((b) => b.act === "unsure");
        case "changed":
          return t.state.items.some(
            (b) =>
              b.act === "change" ||
              b.act === "remove" ||
              (b.origin !== "original" && b.act === "keep"),
          );
        case "ai":
          return !!t.state.ai;
        case "fresh":
          return hasFresh(t);
        case "outer":
          return !!t.regions?.length || t.tags.includes("框外线索");
        case "previous":
          return t.tags.includes("上次13框");
        case "unlabeled":
          return !t.original.length;
        default:
          return level === Number(filter);
      }
    })
    .sort((a, b) => a.level - b.level || a.i - b.i),
);
const matched = computed(() =>
  round.value
    ? round.value.rows.map((r) => stat.value[r.i])
    : baseMatches.value.filter(
        ({ i }) =>
          !c.value.kind ||
          frames.value[i].state.items.some((b) => b.c === c.value.kind),
      ),
);
const visible = computed(() => matched.value.map((x) => x.i));
const current = computed(() => stat.value[c.value.i]);
const source = computed(() => f.value.original[c.value.k]);
function moved(a: Rect, b: Rect) {
  return a.some((v, i) => v !== b[i]);
}
const changedBounds = computed(
  () => source.value && box.value && moved(source.value.bb, box.value.bb),
);
const changedClass = computed(
  () => source.value && box.value && source.value.c !== box.value.c,
);
const changedCount = computed(
  () =>
    frames.value.filter((t) =>
      t.state.items.some(
        (b) =>
          b.act === "change" ||
          b.act === "remove" ||
          (b.origin !== "original" && b.act === "keep"),
      ),
    ).length,
);
const drafting = computed(() => !!state.value.draft || !!mode.value);
const inspecting = ref(false);
const editing = computed(() => drafting.value || adding.value);
const totals = computed(() => {
  let todo = 0,
    unsure = 0,
    active = 0,
    hidden = 0;
  for (const b of state.value.items) {
    if (b.act === "todo") {
      todo++;
      if (c.value.blind && b.origin === "ai") hidden++;
    }
    if (b.act === "unsure") unsure++;
    if (b.act !== "remove") active++;
  }
  return {
    todo,
    unsure,
    active,
    hidden,
    settled: state.value.items.length - todo - unsure,
  };
});
const resolved = computed(() => !totals.value.todo && !totals.value.unsure);
const phase = computed(() => {
  if (editing.value) return "draft";
  if (scratch.value) return "review";
  if (current.value.ok) return "complete";
  if (totals.value.todo) return "box";
  if (totals.value.unsure) return "unsure";
  return inspecting.value && box.value ? "review" : "scene";
});
// Selecting a decided box changes the view, not the pending image approval.
const awaitingConfirmation = computed(
  () => phase.value === "scene" || phase.value === "review",
);
const boxPage = ref(0);
const visibleNumbers = computed(() =>
  p.value
    ? state.value.items.flatMap((b, i) =>
        entry.value
          ? entry.value.ks.includes(i)
            ? [i]
            : []
          : c.value.blind && b.origin === "ai" && b.act === "todo"
            ? []
            : [i],
      )
    : [],
);
const shownNumbers = computed(() => {
  const indexes = visibleNumbers.value;
  if (!touch.value || indexes.length <= 5) return new Set(indexes);
  return new Set(indexes.slice(4 * boxPage.value, 4 * boxPage.value + 4));
});
watch([() => c.value.k, visibleNumbers, touch], () => {
  boxPage.value = Math.max(
    0,
    Math.floor(visibleNumbers.value.indexOf(c.value.k) / 4),
  );
});
const trayTip = computed(() => {
  const target =
    phase.value === "box" ? "todo" : phase.value === "unsure" ? "unsure" : "";
  if (target && box.value?.act !== target) {
    const n = state.value.items.findIndex(
      (b) =>
        b.act === target &&
        !(c.value.blind && b.origin === "ai" && b.act === "todo"),
    );
    if (n >= 0) return "点 " + (n + 1) + " 号框继续";
  }
  return "点编号定位";
});
const phaseLabel = {
  draft: "编辑草稿",
  box: "逐框审核",
  unsure: "存疑复核",
  review: "逐框回看",
  scene: "整图检查",
  complete: "审核完成",
};
const options = ref({ full: true, hide: false, skip: true });
const optionKey = "cxr-v69-review";
try {
  const values = JSON.parse(localStorage.getItem(optionKey) || "{}");
  for (const k of Object.keys(options.value) as (keyof typeof options.value)[])
    if (typeof values?.[k] === "boolean") options.value[k] = values[k];
} catch {}
watch(
  options,
  () => {
    try {
      localStorage.setItem(optionKey, JSON.stringify(options.value));
    } catch {
      toast("偏好仅在本次打开期间生效");
    }
  },
  { deep: true },
);
const locked = ref(false);
let unlockTimer: number;
function protectClick() {
  locked.value = true;
  clearTimeout(unlockTimer);
  unlockTimer = window.setTimeout(() => (locked.value = false), 400);
}
const nextAction = computed(() => {
  const d = state.value.draft,
    b = box.value;
  if (adding.value) return "确认新增";
  if (!d || mode.value) return "确认重画";
  const dims = moved(d.bb, b.bb);
  if (d.c !== b.c) return dims ? "确认修改" : "确认改类";
  return dims ? "确认重画" : "确认修订";
});
function coords(r: Rect) {
  return r.map((v) => +v.toFixed(1)).join(" , ");
}
const apiPath = (i: number) => "projects/" + p.value!.id + "/" + i;
let chain = Promise.resolve(),
  memoTimer: number | undefined,
  dirty = false,
  positionTimer: number | undefined,
  session = 0,
  noticeTimer: number;
type Job = {
  id: string;
  i: number;
  action: string;
  state: State;
  finalize: boolean;
};
const jobs: Job[] = [];
function toast(msg: string) {
  notice.value = msg;
  clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => (notice.value = ""), 4200);
}
async function drain() {
  while (jobs.length) {
    const j = jobs[0],
      row = frames.value[j.i];
    try {
      if (p.value?.id !== j.id) throw Error("项目已切换，请重新载入");
      const r = await api(apiPath(j.i), {
        rev: row.rev,
        state: j.state,
        action: j.action,
      });
      row.rev = r.rev;
      if (j.finalize) row.state.whole = true;
      stamp.value = new Date(r.stamp).toLocaleTimeString("zh-CN", {
        hour12: false,
      });
      jobs.shift();
      pending.value = jobs.length;
    } catch (e: any) {
      saveError.value = e.message;
      return;
    }
  }
}
function save(
  i: number,
  action: string,
  binding?: { pid: string; frame: Project["frames"][number]; rev: number },
  finalize = false,
) {
  if (
    binding &&
    (binding.pid !== p.value?.id ||
      frames.value[i] !== binding.frame ||
      binding.rev !== binding.frame.rev)
  )
    return Promise.resolve(false);
  clearTimeout(memoTimer);
  dirty = false;
  const snapshot = copy(frames.value[i].state);
  if (finalize) snapshot.whole = true;
  jobs.push({ id: p.value!.id, i, action, state: snapshot, finalize });
  pending.value = jobs.length;
  chain = chain.then(() => (saveError.value ? undefined : drain()));
  return chain.then(() => !saveError.value);
}
function commit(action: string) {
  if (round.value) return Promise.resolve(false);
  return save(c.value.i, action);
}
function memo() {
  dirty = true;
  pending.value = jobs.length + 1;
  clearTimeout(memoTimer);
  memoTimer = window.setTimeout(() => commit("修改备注"), 300);
}
async function retry() {
  if (transition.value) return;
  transition.value = true;
  try {
    saveError.value = "";
    chain = chain.then(drain);
    await Promise.all([chain, position()]);
  } finally {
    transition.value = false;
  }
}
let posChain = Promise.resolve();
function position() {
  clearTimeout(positionTimer);
  if (!p.value || round.value) return posChain;
  const id = p.value.id,
    body = copy(c.value);
  posChain = posChain.then(async () => {
    try {
      await api("projects/" + id + "/cursor", body);
      positionError.value = "";
    } catch {
      positionError.value = "位置保存失败";
    }
  });
  return posChain;
}
watch(
  () => modal.value,
  (newName, prev) => {
    if (prev === "模型与任务" && !newName && p.value) sync();
  },
);
watch(
  c,
  () => {
    if (p.value && !loading.value && !round.value) {
      clearTimeout(positionTimer);
      positionTimer = window.setTimeout(position, 120);
    }
  },
  { deep: true },
);
async function flush() {
  if (dirty) void commit("修改备注");
  await Promise.all([chain, position()]);
  return !saveError.value;
}
window.addEventListener("beforeunload", (e) => {
  if (
    pending.value ||
    busy.value ||
    scratch.value ||
    (transition.value && round.value)
  ) {
    e.preventDefault();
    e.returnValue = true;
  }
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden) void flush();
});
window.addEventListener("pagehide", () => {
  if (!p.value || round.value) return;
  void fetch("/api/projects/" + p.value.id + "/cursor", {
    method: "POST",
    headers: { "content-type": "application/json", "x-desk": "1" },
    body: JSON.stringify(c.value),
    keepalive: true,
  }).catch(() => {});
});
function sync() {
  mode.value = "";
  adding.value = state.value.draft?.target === -1;
  category.value = state.value.draft?.c ?? box.value?.c ?? "";
}
function intent(add: boolean) {
  if (drafting.value || adding.value === add || (!add && !box.value)) return;
  adding.value = add;
  if (add) c.value.hidden = false;
  category.value = add ? "" : box.value.c;
}
async function load(id?: string, fromImport = false) {
  if (transition.value || (!fromImport && (busy.value || modal.value))) return;
  transition.value = true;
  try {
    if (p.value && !(await flush())) return;
    loading.value = true;
    error.value = "";
    try {
      projects.value = await api("projects");
      id = id || projects.value[0]?.id;
      if (id) {
        const v = await api("projects/" + id);
        p.value = v;
        c.value = v.cursor || emptyCursor();
        if (!v.cursor)
          c.value.i =
            stat.value.find((a) => a.level === 1 && !a.ok)?.i ??
            stat.value.find((a) => !a.ok)?.i ??
            0;
        if (!box.value) c.value.k = 0;
        if (state.value.draft && state.value.draft.target >= 0)
          c.value.k = state.value.draft.target;
        session++;
        stamp.value = "";
        seen.value = false;
        ready.value = false;
        inspecting.value = false;
        sync();
        filters.value = !!(c.value.split || c.value.kind);
        await restoreRound();
        modal.value = "";
      }
    } catch (e: any) {
      error.value = e.message;
    } finally {
      loading.value = false;
      scroll();
      if (round.value) nextTick(() => stage.value?.focus());
    }
  } finally {
    transition.value = false;
  }
}
onMounted(() => load());
function scroll() {
  nextTick(() =>
    document
      .querySelector(".sample.active")
      ?.scrollIntoView({ block: "nearest" }),
  );
}
function select(k: number, zoom = false) {
  if (round.value) {
    if (!scratch.value && entry.value?.ks.includes(k)) pointAt(c.value.i, k);
    else if (!scratch.value) toast("请从右侧选择本轮目标框");
    return;
  }
  if (editing.value) {
    toast("请先确认或取消绘制");
    return;
  }
  if (dirty) void commit("修改备注");
  if (!state.value.items[k]) return;
  c.value.k = k;
  inspecting.value = true;
  c.value.hidden = false;
  sync();
  if (zoom) stage.value?.focus(state.value.items[k].bb);
  else if (c.value.view) stage.value?.full();
  nextTick(() =>
    document
      .querySelector(".strip .selected")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
  );
  nextTick(() =>
    document
      .querySelector(".boxNumbers [aria-current=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
  );
}
function enterScene() {
  inspecting.value = false;
  stage.value?.full();
  c.value.hidden = options.value.hide;
}
function afterDecision() {
  if (resolved.value) {
    inspecting.value = false;
    protectClick();
    if (options.value.full) enterScene();
  }
}
async function go(i: number) {
  if (round.value) {
    if (!shield.value && !scratch.value && i >= 0) pointAt(i);
    return;
  }
  if (shield.value || i < 0 || !frames.value[i]) return;
  transition.value = true;
  try {
    if (!(await flush())) return;
    if (c.value.i === i) return;
    notice.value = "";
    inspecting.value = false;
    c.value.hidden = false;
    c.value.i = i;
    c.value.k =
      state.value.draft && state.value.draft.target >= 0
        ? state.value.draft.target
        : Math.max(
            0,
            state.value.items.findIndex(
              (x) => x.act === (totals.value.todo ? "todo" : "unsure"),
            ),
          );
    c.value.view = null;
    seen.value = false;
    ready.value = false;
    sync();
    scroll();
    void position();
  } finally {
    transition.value = false;
  }
}
function adjacent(step: number, open = false) {
  const list = visible.value,
    a = list.indexOf(c.value.i);
  for (let j = 1; j <= list.length; j++) {
    const i =
      list[
        ((a === -1 && step < 0 ? 0 : a) + step * j + list.length) % list.length
      ];
    if (i !== c.value.i && (!open || !done(frames.value[i]))) return i;
  }
  return -1;
}
function move(step: number, open = false) {
  const index = adjacent(step, open);
  if (index >= 0) return go(index);
  toast(open ? "当前范围没有其他待核图像" : "没有其他匹配图像");
}
const nextImage = computed(() =>
  adjacent(1, round.value ? false : options.value.skip),
);
function jump() {
  if (shield.value || locked.value || saveError.value) return;
  if (nextImage.value < 0) {
    toast("当前筛选范围没有其他待核图像");
    return;
  }
  protectClick();
  return go(nextImage.value);
}
async function finishImage() {
  if (
    !awaitingConfirmation.value ||
    !resolved.value ||
    !ready.value ||
    !seen.value ||
    shield.value ||
    locked.value ||
    !!saveError.value ||
    pending.value
  )
    return;
  // Capture the successor before finishing changes the filtered list.
  const next = nextImage.value,
    row = f.value;
  transition.value = true;
  try {
    if (!(await save(c.value.i, "确认整图与框外区域", undefined, true))) return;
  } finally {
    transition.value = false;
  }
  if (row !== f.value || !done(row)) return;
  protectClick();
  if (next >= 0) await go(next);
  else toast("整图已确认，当前范围没有其他待核图像");
}
async function reopen() {
  if (
    round.value ||
    phase.value !== "complete" ||
    shield.value ||
    saveError.value
  )
    return;
  inspecting.value = true;
  state.value.whole = false;
  c.value.hidden = false;
  await commit("重新审核 · 保留逐框决定");
}
function filter() {
  nextTick(() => {
    const a = matched.value.find((r) => !r.ok) || matched.value[0];
    if (a) void go(a.i);
  });
}
function reset() {
  Object.assign(c.value, { filter: "all", kind: "", split: "", search: "" });
  scroll();
}
function queue(key: string) {
  Object.assign(c.value, { filter: key, kind: "", split: "", search: "" });
  filter();
}
function start(m: string) {
  if (!category.value || mode.value || (m === "add") !== adding.value) return;
  mode.value = m;
  c.value.hidden = false;
}
function draw(bb: Rect) {
  if (!mode.value || !category.value) return;
  state.value.draft = {
    bb,
    c: category.value,
    target: mode.value === "add" ? -1 : c.value.k,
  };
  mode.value = "";
  void commit("绘制草稿");
}
function updateClass() {
  if (adding.value) {
    if (!state.value.draft) return;
    state.value.draft.c = category.value;
  } else if (box.value) {
    if (
      category.value === box.value.c &&
      (!state.value.draft || !moved(box.value.bb, state.value.draft.bb))
    ) {
      if (state.value.draft) {
        state.value.draft = null;
        void commit("取消改类草稿");
      }
      return;
    }
    state.value.draft = {
      bb: state.value.draft?.bb || box.value.bb,
      c: category.value,
      target: c.value.k,
    };
  } else return;
  void commit("修改草稿类别");
}
function cancel() {
  if (round.value) {
    closeEdit();
    return;
  }
  if (state.value.draft) {
    state.value.draft = null;
    void commit("取消草稿");
  }
  sync();
  protectClick();
}
function apply() {
  const d = state.value.draft;
  if (!d || mode.value || (d.target !== -1 && d.target !== c.value.k)) return;
  const before = box.value?.c,
    wasRemoved = box.value?.act === "remove";
  const row = f.value;
  const original = row.original[d.target];
  const restored = original && d.c === original.c && !moved(d.bb, original.bb);
  const change =
    d.target === -1
      ? "新增 " + d.c + "框"
      : "框 " +
        (c.value.k + 1) +
        " · " +
        (before !== d.c ? before + " → " + d.c : "更新框位") +
        (restored ? " · 恢复原标" : "");
  if (d.target === -1) {
    state.value.items.push({
      c: d.c,
      bb: d.bb,
      act: "change",
      memo: "",
      origin: "new",
      ref: -1,
    });
    c.value.k = state.value.items.length - 1;
  } else
    Object.assign(state.value.items[d.target], {
      c: d.c,
      bb: d.bb,
      act: restored ? "keep" : "change",
    });
  state.value.draft = null;
  state.value.whole = false;
  sync();
  if (round.value) {
    prepareEdit(change, d.target === -1 || wasRemoved);
    return;
  }
  afterDecision();
  protectClick();
  void commit("确认修订 · " + change).then((ok) => {
    if (ok && f.value === row) toast("已保存 · " + change);
  });
}
async function decide(act: "keep" | "remove" | "todo") {
  if (!box.value || state.value.draft || mode.value) return;
  const b = box.value,
    src = f.value.original[c.value.k];
  const resets = src && (changedBounds.value || changedClass.value);
  const message = [
    act === "remove"
      ? "撤销第 " + (c.value.k + 1) + " 框？该框将不再导出。"
      : "",
    resets ? "此操作会放弃当前修订，恢复原标「" + src.c + "」及原框位置。" : "",
    act === "todo" ? "清除此框的决定和框备注，回到待判状态？" : "",
  ]
    .filter(Boolean)
    .join("\n");
  if (message && !confirm(message)) return;
  if (src) {
    b.bb = src.bb;
    b.c = src.c;
  }
  const wasRemoved = b.act === "remove";
  b.act = act;
  if (act === "todo") b.memo = "";
  // A legacy whole-image check must never approve a new box decision.
  state.value.whole = false;
  sync();
  if (round.value) {
    prepareEdit(
      "框 " + (c.value.k + 1) + " · " + acts[act],
      act === "remove" || wasRemoved,
    );
    return;
  }
  afterDecision();
  const index = c.value.k;
  const saved = await commit("框 " + (index + 1) + " · " + acts[act]);
  // Advance only after saving a removal or an unchanged original. Respect manual selection.
  if (
    !saved ||
    !(
      act === "remove" ||
      (act === "keep" && b.origin === "original" && !resets)
    ) ||
    b !== box.value ||
    b.act !== act ||
    shield.value ||
    editing.value
  )
    return;
  const next = state.value.items.findIndex(
    (item, i) =>
      i > index &&
      item.act === "todo" &&
      !(c.value.blind && item.origin === "ai"),
  );
  if (next >= 0) {
    select(next, true);
    protectClick();
  }
}
async function panel(name: string) {
  if (shield.value) return;
  transition.value = true;
  try {
    if (!(await flush()) && name !== "导出与备份") return;
    if (name === "模型与任务" && mode.value) {
      toast("请先结束绘制");
      return;
    }
    if (name === "操作历史")
      history.value = await api(apiPath(c.value.i) + "/history");
    modal.value = name;
  } catch (e: any) {
    toast(e.message);
  } finally {
    transition.value = false;
  }
}
async function restore(rev: number) {
  if (busy.value || modal.value !== "操作历史" || !p.value) return;
  if (!confirm("恢复本图至版本 " + rev + "？当前内容仍保留在历史中。")) return;
  const index = c.value.i,
    binding = { pid: p.value.id, frame: f.value, rev: f.value.rev };
  busy.value = true;
  try {
    const s = await api<State>(apiPath(index) + "/history/" + rev);
    if (
      modal.value !== "操作历史" ||
      binding.pid !== p.value?.id ||
      index !== c.value.i ||
      binding.frame !== f.value ||
      binding.rev !== f.value.rev
    )
      throw Error("目标已改变，取消恢复");
    binding.frame.state = s;
    inspecting.value = false;
    c.value.k = s.draft && s.draft.target >= 0 ? s.draft.target : 0;
    sync();
    await save(index, "恢复至版本 " + rev, binding);
    modal.value = "";
  } catch (e: any) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}
async function labels(format: string) {
  if (!p.value || busy.value) return;
  busy.value = true;
  try {
    if (!(await flush())) return;
    const fresh = await api<Project>("projects/" + p.value.id);
    if (!fresh.frames.every((t, i) => t.rev === frames.value[i].rev && done(t)))
      throw Error("审核进度已改变，请刷新核对后再导出。");
    exportLabels(fresh, format);
  } catch (e: any) {
    toast(e.message);
  } finally {
    busy.value = false;
  }
}
async function downloadRounds() {
  try {
    const entries = await api<Round[]>(roundPath());
    if (!entries.length) {
      alert("当前项目尚无专项复核记录");
      return;
    }
    download("LabelDesk-rounds-" + Date.now() + ".json", {
      schema: "LabelDesk/rounds-1",
      project: p.value!.id,
      rounds: entries,
    });
  } catch (e: any) {
    alert(e.message);
  }
}
function backup() {
  download("CXR-LabelDesk-" + Date.now() + ".json", {
    schema: "CXR-LabelDesk/1",
    project: p.value,
  });
}

// A specialist pass has its own cursor. Leave the original project cursor untouched.
const rounds = ref<Round[]>([]),
  kind = ref(""),
  scope = ref<Scope>("both");
const originalCursor = ref<Cursor>(),
  editKey = ref(0);
const roundPath = () => "rounds/" + p.value!.id;
const retryMark = ref<{
  op: string;
  requestId: string;
  id: string;
  version: number;
  i: number;
  k: number;
  rev: number;
  edited: boolean;
  added: boolean;
}>();
const sessionKey = () => "cxr-round-" + p.value!.id;
const scopeList = Object.keys(scopes) as Scope[];
const entry = computed(() =>
  round.value?.rows.find((row) => row.i === c.value.i),
);
const counts = computed(() => summary(round.value?.rows ?? []));
const selectedKey = computed(() => (scratch.value ? editKey.value : c.value.k));
const checked = computed(() => entry.value?.marks[selectedKey.value]);
const optionsForPass = computed(() =>
  scopeList.map((key) => {
    const rows = baseMatches.value.flatMap(({ i }) => {
      const t = frames.value[i],
        ks = targets(t, kind.value, key);
      return ks.length ? [{ i, ks, rev: t.rev }] : [];
    });
    return { key, rows, boxes: rows.reduce((n, r) => n + r.ks.length, 0) };
  }),
);
const proposal = computed(() =>
  optionsForPass.value.find((o) => o.key === scope.value)!,
);
const context = computed(() =>
  [
    groups.value.find(([k]) => k === c.value.filter)?.[1] || "全部图像",
    c.value.search ? "图名含“" + c.value.search + "”" : "",
  ]
    .filter(Boolean)
    .join(" · "),
);
const roundLabel = (r: Round) => r.kind + " · " + (r.split || "全部划分");
const roundHistory = computed(() =>
  rounds.value.map((r) => ({ r, ...summary(r.rows) })),
);
const pointerKey = (r: Round) => sessionKey() + "-" + r.id;
function pointAt(i: number, k?: number) {
  const r = round.value,
    row = r?.rows.find((t) => t.i === i);
  if (!r || !row || scratch.value || retryMark.value) return;
  const key =
    k !== undefined && row.ks.includes(k)
      ? k
      : (row.ks.find((j) => !row.marks[j]) ?? row.ks[0]);
  const t = frames.value[i];
  if (!t || !t.state.items[key]) {
    roundError.value = "目标框已不存在，请退出复核核对历史";
    return;
  }
  if (i !== c.value.i) {
    ready.value = false;
    seen.value = false;
  }
  c.value.i = i;
  c.value.k = key;
  c.value.view = null;
  c.value.hidden = false;
  inspecting.value = false;
  sync();
  queueOpen.value = false;
  scroll();
  try {
    localStorage.setItem(pointerKey(r), JSON.stringify([r.version, i, key]));
  } catch {}
  nextTick(() => {
    stage.value?.focus(t.state.items[key].bb);
    document
      .querySelector(".strip .selected")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}
function enterRound(r: Round) {
  if (round.value) return;
  originalCursor.value = copy(c.value);
  round.value = r;
  modal.value = "";
  notice.value = "";
  roundError.value = "";
  let [i, k] = r.at;
  try {
    const pos = JSON.parse(localStorage.getItem(pointerKey(r)) || "null");
    if (
      pos?.[0] === r.version &&
      r.rows.some((t) => t.i === pos[1] && t.ks.includes(pos[2]))
    )
      [, i, k] = pos;
    sessionStorage.setItem(sessionKey(), r.id);
  } catch {}
  pointAt(i, k);
}
async function restoreRound() {
  rounds.value = [];
  roundError.value = "";
  let id;
  try {
    id = sessionStorage.getItem(sessionKey());
  } catch {}
  if (!id) return;
  try {
    rounds.value = await api<Round[]>(roundPath());
    const r = rounds.value.find((r) => r.id === id);
    if (r) enterRound(r);
  } catch {
    toast("专项记录读取失败，可从左侧重新打开");
  }
}
function leaveRound() {
  if (scratch.value || transition.value || !originalCursor.value) return;
  if (
    retryMark.value &&
    !confirm("本框复核进度尚未确认。仍要退出吗？已保存的标注会保留。")
  )
    return;
  try {
    sessionStorage.removeItem(sessionKey());
  } catch {}
  retryMark.value = undefined;
  const last = c.value.i;
  c.value = originalCursor.value;
  originalCursor.value = undefined;
  round.value = undefined;
  roundError.value = "";
  if (last !== c.value.i) {
    ready.value = false;
    seen.value = false;
  }
  queueOpen.value = false;
  inspecting.value = false;
  notice.value = "";
  sync();
  scroll();
}
async function openRounds() {
  if (shield.value || round.value) return;
  transition.value = true;
  try {
    if (!(await flush()) || positionError.value) {
      toast("请先重试保存进度");
      return;
    }
    rounds.value = await api<Round[]>(roundPath());
    kind.value = c.value.kind;
    scope.value = "both";
    roundError.value = "";
    queueOpen.value = false;
    modal.value = "专项复核";
  } catch (e: any) {
    toast(e.message);
  } finally {
    transition.value = false;
  }
}
async function beginRound() {
  if (!proposal.value.rows.length || transition.value) return;
  if (flowBar.value?.blocks(c.value.split)) {
    roundError.value =
      "请先在上方专项复核节点检查流程，已结束的范围需重新开启。";
    return;
  }
  transition.value = true;
  roundError.value = "";
  try {
    const r = await api<Round>(roundPath(), {
      op: "start",
      kind: kind.value,
      scope: scope.value,
      context: context.value,
      split: c.value.split,
      rows: proposal.value.rows,
    });
    enterRound(r);
  } catch (e: any) {
    roundError.value = e.message;
  } finally {
    transition.value = false;
  }
}
function startEdit() {
  if (
    !counts.value.left ||
    retryMark.value ||
    !entry.value ||
    scratch.value ||
    !done(f.value) ||
    locked.value
  )
    return;
  const row = f.value;
  editKey.value = c.value.k;
  scratch.value = { ...row, state: copy(row.state) };
  sync();
}
function closeEdit() {
  if (!scratch.value || transition.value) return;
  scratch.value = undefined;
  structural.value = "";
  c.value.k = editKey.value;
  roundError.value = "";
  sync();
  protectClick();
  nextTick(() => stage.value?.focus());
}
function prepareEdit(action: string, whole: boolean) {
  if (whole) {
    structural.value = action;
    c.value.hidden = false;
    stage.value?.full();
    protectClick();
  } else void confirmTarget(action);
}
function findPending() {
  if (!round.value || scratch.value || locked.value) return;
  const target = nextTarget(round.value.rows, c.value.i, c.value.k);
  if (target) pointAt(...target);
  else toast("本轮全部复核完成");
}
async function confirmTarget(action = "") {
  const r = round.value,
    row = entry.value,
    i = c.value.i,
    k = selectedKey.value,
    base = frames.value[i];
  if (
    !r ||
    !row ||
    !ready.value ||
    locked.value ||
    shield.value ||
    !done(base) ||
    !row.ks.includes(k)
  )
    return;
  if (!counts.value.left || retryMark.value) return;
  if (!!action !== !!scratch.value || (!action && checked.value)) return;
  if (action) {
    structural.value = action;
  }
  transition.value = true;
  roundError.value = "";
  let committed = false;
  const added =
    !!scratch.value &&
    scratch.value.state.items.length > base.state.items.length;
  try {
    if (scratch.value) {
      const updated = copy(scratch.value.state);
      updated.whole = true;
      if (updated.draft || !updated.items.every(settled))
        throw Error("编辑尚未完成");
      const res = await api(apiPath(i), {
        rev: base.rev,
        action: (
          "专项复核 " +
          r.id.slice(0, 8) +
          " · " +
          r.kind +
          " · " +
          action
        ).slice(0, 100),
        state: updated,
      });
      base.state = updated;
      base.rev = res.rev;
      committed = true;
      scratch.value = undefined;
      structural.value = "";
      c.value.k = k;
      sync();
    }
    const edited = committed;
    retryMark.value = {
      requestId: crypto.randomUUID(),
      op: "mark",
      id: r.id,
      version: r.version,
      i,
      k,
      rev: base.rev,
      edited,
      added,
    };
    await sendMark();
  } catch (e: any) {
    if (scratch.value) stage.value?.full();
    roundError.value = e.message;
  } finally {
    transition.value = false;
  }
}
async function sendMark() {
  const job = retryMark.value;
  if (!job) return;
  const { i, k, added } = job;
  transition.value = true;
  try {
    const saved = await api<Round>(
      roundPath(),
      job,
      AbortSignal.timeout(12000),
    );
    retryMark.value = undefined;
    roundError.value = "";
    round.value = saved;
    stamp.value = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    protectClick();
    if (added) {
      pointAt(i, k);
      toast("已保存新增框，请继续核对原目标框");
    } else if (saved.rows.every(finished)) {
      toast("本轮复核已完成 · 进度已保存");
    } else pointAt(...saved.at);
  } catch (e: any) {
    roundError.value =
      (job.edited ? "标注已保存，复核进度待确认。" : "复核进度待确认。") +
      e.message;
  } finally {
    transition.value = false;
  }
}

window.addEventListener("keydown", (e) => {
  if (queueOpen.value && window.matchMedia("(max-width: 1260px)").matches) {
    if (e.key === "Escape") queueOpen.value = false;
    return;
  }
  if (e.key === "Escape" && modal.value) {
    if (!busy.value) modal.value = "";
    return;
  }
  if (
    e.key === "Escape" &&
    p.value &&
    !shield.value &&
    (drafting.value || adding.value)
  ) {
    cancel();
    return;
  }
  if (
    shield.value ||
    !p.value ||
    busy.value ||
    loading.value ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    (e.target as HTMLElement)?.matches("input,textarea,select")
  )
    return;
  if (round.value && scratch.value) return;
  if (e.key === "ArrowLeft") void move(-1);
  if (e.key === "ArrowRight") void move(1);
  if (e.key === " ") {
    e.preventDefault();
    c.value.hidden = !c.value.hidden;
  }
});
</script>
<template>
  <header class="row top" :inert="shield">
    <button
      v-if="p && touch"
      class="queueToggle"
      :aria-expanded="queueOpen"
      @click="queueOpen = !queueOpen"
      aria-label="审核队列与进度"
    >
      <PanelLeft /><template v-if="round"
        >复核 {{ counts.count }}/{{ round.rows.length }}</template
      ><template v-else>队列 {{ completed }}/{{ frames.length }}</template>
    </button>
    <div class="brand row">
      <span class="logo"><ScanLine /></span>CXR <b>LabelDesk</b
      ><small class="edition">6.9</small>
    </div>
    <template v-if="p">
      <div class="switch row" v-if="!round">
        <Layers /><select
          aria-label="切换项目"
          :value="p.id"
          @change="load(($event.target as HTMLSelectElement).value)"
        >
          <option v-for="a in projects" :key="a.id" :value="a.id">
            {{ a.name }}
          </option>
        </select>
      </div>
      <button
        class="icon"
        v-if="!round"
        title="创建项目"
        @click="!busy && !transition && (modal = '新建项目')"
      >
        <Plus />
      </button>
      <button
        v-if="round"
        class="exitPass"
        :disabled="!!scratch"
        @click="leaveRound"
      >
        <ChevronLeft />退出复核
      </button>
      <div class="grow"></div>
      <div class="savestate row" :class="{ bad: saveError || positionError }">
        <CloudCheck />{{
          round && transition
            ? "复核保存中…"
            : roundError && round
              ? "请检查复核提示"
              : scratch
                ? "本次编辑待确认"
                : saveError
                  ? "保存失败"
                  : positionError ||
                    (pending
                      ? "保存中…"
                      : state.draft
                        ? "草稿已暂存 · 待确认"
                        : "本机已保存 " + stamp)
        }}
      </div>
      <button
        class="touchToggle"
        :aria-pressed="touch"
        @click="switchLayout"
        title="切换触控与标准布局"
      >
        <Hand />触控<span class="toggleTrack" aria-hidden="true"></span>
      </button>
      <button class="icon" title="审核偏好" @click="panel('审核偏好')">
        <Settings2 />
      </button>
      <button :disabled="!!scratch" @click="panel('导出与备份')">
        <Download />导出
      </button>
      <button
        v-if="archived"
        :class="{ selected: !c.blind }"
        @click="c.blind = !c.blind"
      >
        <EyeOff />{{ c.blind ? "显示初筛" : "隐藏初筛" }}
      </button>
      <button v-else-if="!round" class="primary" @click="panel('模型与任务')">
        <Sparkles />AI 工作台
      </button>
    </template>
  </header>
  <div class="banner" :inert="shield" v-if="saveError || positionError">
    {{ saveError || positionError }} <button @click="retry">重试保存</button>
    <button @click="backup">下载草稿</button>
  </div>
  <main v-if="p && !loading" class="layout" :inert="shield">
    <button
      v-if="touch && queueOpen"
      class="queueBackdrop"
      aria-label="关闭队列"
      @click="queueOpen = false"
    ></button>
    <aside class="queue" :class="{ open: queueOpen }">
      <button v-if="touch" class="queueClose" @click="queueOpen = false">
        <ChevronLeft />返回审核
      </button>
      <section class="meter" :class="{ slimMeter: round }">
        <div class="row">
          <strong>{{ archived ? "总审核进度" : "审核进度" }}</strong>
          <div class="grow"></div>
          <b>{{ percent(completed, frames.length) }}</b>
        </div>
        <progress :max="frames.length" :value="completed"></progress>
        <div class="row mini">
          图组 {{ completed }}/{{ frames.length }}
          <div class="grow"></div>
          已判框 {{ items.filter(settled).length }}/{{ items.length }}
        </div>
        <button
          v-if="changedCount && !round"
          class="changeLink"
          @click="queue('changed')"
        >
          查看已有修改 · {{ changedCount }} 对图像 <ChevronRight />
        </button>
      </section>

      <template v-if="round">
        <section class="passPanel">
          <div class="row">
            <strong>专项复核</strong>
            <div class="grow"></div>
            <span class="mini">{{
              counts.left ? "进行中" : "已完成 · 只读"
            }}</span>
          </div>
          <h3>{{ roundLabel(round) }}</h3>
          <div class="mini">
            {{ scopes[round.scope] }} · {{ round.context }}
          </div>
          <div class="row passMeter">
            <strong
              >已复核 {{ counts.count }} / {{ round.rows.length }} 组</strong
            >
            <div class="grow"></div>
            <b>{{ percent(counts.count, round.rows.length) }}</b>
          </div>
          <progress :max="round.rows.length" :value="counts.count"></progress>
          <div class="passStats">
            <span
              >确认无误<b>{{ counts.clean }} 组</b></span
            ><span
              >已修改<b>{{ counts.changed }} 组</b></span
            >
            <span
              >待复核<b>{{ counts.left }} 组</b></span
            >
          </div>
          <button
            class="passNext"
            v-if="counts.left"
            @click="findPending"
            :disabled="!!scratch || locked"
          >
            定位待复核框<ArrowRight />
          </button>
          <button
            v-else
            class="passNext"
            @click="leaveRound"
            :disabled="!!scratch"
          >
            <CheckCheck />本轮完成 · 返回
          </button>
          <small>已核 {{ counts.checked }} / {{ counts.boxes }} 框</small>
        </section>
        <div class="list">
          <button
            v-for="(row, j) in round.rows"
            :key="row.i"
            class="sample"
            :class="{ active: c.i === row.i }"
            @click="pointAt(row.i)"
            :disabled="!!scratch"
          >
            <div class="row">
              <span class="mini">{{ j + 1 }}</span><strong>{{
                frames[row.i].name
              }}</strong
              ><span class="grow"></span
              ><CheckCheck v-if="finished(row)" class="green" />
            </div>
            <div class="row mini">
              已核 {{ Object.keys(row.marks).length }}/{{ row.ks.length }} 框
              <span class="grow"></span
              ><b v-if="modified(row)" class="editFlag">已修改</b
              ><span v-else>{{ finished(row) ? "无误" : "待复核" }}</span>
            </div>
          </button>
        </div>
      </template>
      <template v-else
        ><div class="past">
          <div class="row mini queueLabel">
            <strong>分组进度</strong><span>已完成 / 总组数</span>
          </div>
          <div class="levels">
            <button
              v-for="q in queues"
              :key="q.level"
              :aria-pressed="c.filter === String(q.level)"
              :class="{ selected: c.filter === String(q.level) }"
              :disabled="!q.total"
              :title="
                q.label +
                ' · 还剩 ' +
                (q.total - q.finished) +
                ' 组，点击查看本组'
              "
              @click="queue(String(q.level))"
            >
              <span class="levelName"
                ><i :class="'dot l' + q.level"></i>{{ q.label }}</span
              >
              <b>{{ q.finished }} / {{ q.total }}</b>
              <span class="levelPercent">{{ q.percentage }}</span>
              <progress
                :aria-label="q.label + '已审核图像'"
                :value="q.finished"
                :max="q.total || 1"
              ></progress>
            </button>
          </div>
          <button
            v-if="archived"
            class="quick"
            :class="{ selected: c.filter === 'fresh' }"
            @click="queue('fresh')"
          >
            <Sparkles />GPT 补充复看 <span class="grow"></span
            >{{ frames.filter(hasFresh).length }}
          </button>
        </div>
        <div class="queueFilters">
          <div class="row">
            <select
              v-model="c.filter"
              @change="filter"
              aria-label="审核队列"
              class="grow"
            >
              <option v-for="g in groups" :key="g[0]" :value="g[0]">
                {{ g[1] }}
                {{ Number(g[0]) ? queues[Number(g[0]) - 1].total : "" }}
              </option>
            </select>
            <button
              class="icon"
              title="更多筛选"
              :class="{ selected: filters }"
              @click="filters = !filters"
            >
              <SlidersHorizontal />
            </button>
          </div>
          <template v-if="filters">
            <select v-model="c.kind" @change="filter">
              <option value="">全部类别</option>
              <option v-for="a in p.classes" :key="a">{{ a }}</option>
            </select>
            <select v-if="splits.length" v-model="c.split" @change="filter">
              <option value="">全部划分</option>
              <option v-for="a in splits" :key="a">{{ a }}</option>
            </select>
          </template>
          <label class="search"
            ><Search /><input
              v-model="c.search"
              placeholder="搜索图名"
              @keyup.enter="filter"
          /></label>
          <div class="row mini">
            匹配 {{ visible.length }} 组
            <div class="grow"></div>
            <a @click="reset">重置筛选</a>
          </div>
          <button class="openPass" @click="openRounds">
            <RotateCcw />专项复核<ChevronRight />
          </button>
        </div>
        <div class="list">
          <div class="emptyQueue mini" v-if="!visible.length">
            没有匹配的图像。<button class="plain" @click="reset">
              查看全部
            </button>
          </div>
          <button
            class="sample"
            v-for="a in matched"
            :key="a.i"
            :class="{ active: c.i === a.i }"
            @click="
              queueOpen = false;
              go(a.i);
            "
          >
            <div class="row">
              <span :class="'dot l' + a.level"></span
              ><strong>{{ frames[a.i].name }}</strong>
              <div class="grow"></div>
              <CheckCheck class="green" v-if="a.ok" aria-label="已完成" />
              <span v-else-if="a.status" class="pendingFlag">{{
                a.status
              }}</span>
            </div>
            <div class="row mini">
              <span>{{ frames[a.i].state.items.length }} 框</span> ·
              {{ levels[a.level] }} {{ frames[a.i].split }}
              <b
                v-if="
                  frames[a.i].state.items.some(
                    (b) => b.act === 'change' || b.act === 'remove',
                  )
                "
                class="editFlag"
                >已改</b
              >
              <div class="grow"></div>
              <Sparkles
                v-if="
                  frames[a.i].state.ai || (!c.blind && hasFresh(frames[a.i]))
                "
              />
            </div>
          </button>
        </div>
      </template>
    </aside>
    <article class="workspace" :class="{ passWorkspace: round }">
      <FlowBar
        v-if="flowEnabled"
        ref="flowBar"
        :touch="touch"
        :key="p.id"
        :project="p"
        :disabled="!!scratch || shield || editing || !!pending || !!saveError"
        :round="round?.id"
        :split="round ? f.split : c.split || f.split"
        @scope="
          (v) => {
            c.split = v;
            filters = true;
            filter();
          }
        "
        @passes="
          (v) => {
            c.split = v;
            filters = true;
            openRounds();
          }
        "
        @models="panel('模型与任务')"
      />
      <div class="mainTitle row">
        <h2 :title="f.name">{{ f.name }}</h2>
        <span class="badge passBadge" v-if="round">{{ round.kind }}复核</span
        ><span v-else class="badge" :class="'l' + current.level">{{
          levels[current.level]
        }}</span>
        <span class="mini">{{
          visible.includes(c.i)
            ? visible.indexOf(c.i) + 1 + " / " + visible.length
            : "不在筛选内"
        }}</span>
        <div class="grow"></div>
        <button
          class="icon"
          title="上一图"
          :disabled="!!scratch"
          @click="move(-1)"
        >
          <ChevronLeft /></button
        ><button
          class="icon"
          title="下一图"
          :disabled="!!scratch"
          @click="move(1)"
        >
          <ChevronRight />
        </button>
        <button
          v-if="round"
          class="navNext"
          @click="findPending"
          :disabled="!!scratch || !counts.left || locked"
        >
          下一待复核<ArrowRight /></button
        ><button v-else class="navNext" @click="move(1, true)">
          下一待核<ArrowRight />
        </button>
      </div>
      <Stage
        ref="stage"
        :key="p.id"
        :touch="touch"
        :f="f"
        :views="p.views"
        :k="c.k"
        :blind="c.blind"
        :mode="mode"
        :view="c.view"
        :hidden="c.hidden"
        @select="select"
        @viewport="c.view = $event"
        @hide="c.hidden = !c.hidden"
        @ready="ready = $event"
        @seen="seen = true"
        @draw="draw"
      />
      <div class="strip row">
        <strong>标注框</strong>
        <button
          v-for="(b, i) in state.items"
          :key="i"
          v-show="!c.blind || b.origin !== 'ai' || b.act !== 'todo'"
          :class="{ selected: i === c.k }"
          :disabled="!!round && (!entry?.ks.includes(i) || !!scratch)"
          @click="select(i)"
        >
          <Sparkles v-if="b.origin === 'ai'" />{{ i + 1 }}
          <span v-if="f.original[i] && f.original[i].c !== b.c" class="oldLabel"
            >{{ f.original[i].c }} → </span
          >{{ b.c }}<Check v-if="settled(b)" /><HelpCircle
            v-if="b.act === 'unsure'"
          />
        </button>
        <span v-if="!state.items.length" class="mini"
          >无标注，可新增框或运行 AI 预标注</span
        >
      </div>
    </article>

    <aside class="inspector">
      <div class="reviewHead row">
        <strong>{{ round ? "复核详情" : "审核详情" }}</strong>
        <div class="grow"></div>
        <button
          class="plain memoLink"
          v-if="!round"
          title="框 / 整图备注"
          @click="panel('审核备注')"
        >
          <NotebookPen />备注<i
            v-if="box?.memo || state.memo"
            class="dot"
            aria-label="已填写"
          ></i>
        </button>
        <button class="plain" @click="panel('标注详情与规则')">
          <FileText />详情
        </button>
        <button class="plain" @click="panel('操作历史')">
          <History />历史
        </button>
      </div>
      <component
        :is="touch ? AdviceBrief : Archive"
        v-if="f.archive && !c.blind"
        :key="
          f.name +
          '#' +
          c.k +
          (phase === 'scene' || (touch && adding) ? 'scene' : 'box')
        "
        :scene="phase === 'scene' || (touch && adding)"
        :frame="f"
        :k="c.k"
        @locate="
          (r) => {
            c.hidden = false;
            stage?.focus(r);
          }
        "
      />
      <div class="otherAdvice" v-else-if="c.blind">
        <button class="plain" @click="c.blind = false">
          <EyeOff />已隐藏初筛 · 重新显示
        </button>
      </div>
      <div v-else class="otherAdvice">
        <strong>初筛意见</strong>
        <label class="check"
          ><input type="checkbox" v-model="c.blind" />隐藏初筛意见和待判 AI
          框</label
        >
        <template v-if="state.ai">
          <small
            >{{ state.ai.model }} ·
            {{ state.ai.mode === "detect" ? "预标注" : "复核" }} ·
            {{ new Date(state.ai.at).toLocaleString() }}</small
          >
          <p v-for="(a, i) in state.ai.issues" :key="i">
            {{ a.index ? "框 " + a.index : "整图" }} · {{ a.reason }}
          </p>
          <p v-for="(a, i) in state.ai.objects" :key="'obj' + i">
            <a @click="stage?.focus(a.bb)">{{ a.c }} · 定位</a> {{ a.reason }}
          </p>
        </template>
        <div class="tags">
          <span v-for="t in current.tags" :key="t">{{ t }}</span>
        </div>
        <p>{{ f.notes || (!state.ai ? "暂无初筛意见" : "") }}</p>
      </div>
      <section class="boxTray">
        <div class="row">
          <strong v-if="round">{{ round.kind }} · 专项复核</strong
          ><strong v-else>{{ phaseLabel[phase] }}</strong>
          <span
            class="mini trayTip"
            v-if="!round && state.items.length && !editing"
            >{{ trayTip }}</span
          >
          <div class="grow"></div>

          <span v-if="entry" class="mini"
            >本图已核 {{ Object.keys(entry.marks).length }} /
            {{ entry.ks.length }} 框</span
          ><span v-else class="mini"
            >已判 {{ totals.settled }} / {{ state.items.length }} 框</span
          >
        </div>
        <div
          class="boxNumbers"
          :class="{
            dense: visibleNumbers.length > 3,
            paged: touch && visibleNumbers.length > 5,
          }"
          v-if="state.items.length"
        >
          <button
            v-if="touch && visibleNumbers.length > 5"
            class="pageBox"
            aria-label="前一组框"
            :disabled="boxPage === 0"
            @click="boxPage--"
          >
            <ChevronLeft />
          </button>
          <button
            v-for="(b, i) of state.items"
            :key="i"
            v-show="shownNumbers.has(i)"
            :aria-current="i === c.k && phase !== 'scene'"
            :class="entry ? (entry.marks[i] ? 'keep' : 'todo') : b.act"
            :disabled="!!scratch || editing || !ready || !!saveError"
            :aria-label="'第 ' + (i + 1) + ' 框 · ' + b.c + ' · ' + acts[b.act]"
            :title="b.c + ' · ' + acts[b.act]"
            @click="select(i, true)"
          >
            <span>{{ i + 1 }}</span><small v-if="entry">{{
              entry.marks[i] ? "已核" : "待核"
            }}</small
            ><small v-else>{{ acts[b.act] }}</small
            ><template v-if="entry"
              ><Check v-if="entry.marks[i]" /><CircleDashed v-else /></template
            ><template v-else>
              <Sparkles
                v-if="!c.blind && f.archive?.cells[i]?.fresh"
                aria-label="有 GPT 补充意见" />
              <CircleDashed v-else-if="b.act === 'todo'" /><Check
                v-else-if="b.act === 'keep'" />
              <PenLine v-else-if="b.act === 'change'" /><HelpCircle
                v-else-if="b.act === 'unsure'" /><X v-else
            /></template>
          </button>
          <button
            v-if="touch && visibleNumbers.length > 5"
            class="pageBox"
            aria-label="后一组框"
            :disabled="(boxPage + 1) * 4 >= visibleNumbers.length"
            @click="boxPage++"
          >
            <ChevronRight />
          </button>
        </div>
      </section>
      <fieldset class="editPanel" :disabled="!ready || !!saveError">
        <template v-if="round && entry && !scratch">
          <div v-if="box" class="passCurrent">
            <span>框 #{{ c.k + 1 }}</span>
            <b
              >{{ source ? source.c : "新增"
              }}<template
                v-if="!source || source.c !== box.c || box.act === 'remove'"
              >
                → {{ box.act === "remove" ? "已撤框" : box.c }}</template
              ></b
            >
            <span
              v-if="box.act !== 'remove'"
              class="verdict"
              :class="box.act"
              >{{ acts[box.act] }}</span
            >
            <div class="grow"></div>
            <b v-if="checked" class="green"><Check />已复核</b>
          </div>
          <div class="decisions" v-if="retryMark">
            <button @click="leaveRound">退出复核</button>
            <button class="primary" @click="sendMark">重试保存进度</button>
          </div>
          <div v-else-if="!counts.left" class="decisions">
            <button @click="panel('操作历史')"><History />操作历史</button
            ><button class="greenBtn" @click="leaveRound" :disabled="locked">
              完成并返回
            </button>
          </div>
          <div class="decisions" v-else-if="done(f)">
            <button @click="startEdit" :disabled="locked">
              <PenLine />修改标注
            </button>
            <button
              v-if="!checked"
              class="greenBtn confirmPass"
              @click="confirmTarget()"
              :disabled="locked"
            >
              <Check />{{ box.act === "remove" ? "维持撤框" : "确认无误" }}
            </button>
            <button
              v-else
              class="primary"
              @click="findPending"
              :disabled="locked"
            >
              下一待复核<ArrowRight />
            </button>
          </div>
          <p v-else class="roundWarn">
            本图的首轮审核尚未完成，请退出复核后处理。
          </p>
        </template>
        <template v-else-if="round && structural">
          <div class="passCurrent">
            <b>{{ structural }}</b>
          </div>
          <span>请核对整图和框外区域，确认后保存修改。</span>
          <div class="decisions">
            <button @click="closeEdit">取消修改</button>
            <button
              class="primary"
              :disabled="locked || !seen"
              @click="confirmTarget(structural)"
            >
              确认整图修改
            </button>
          </div> </template
        ><template v-else-if="phase === 'scene'">
          <div class="sceneCard">
            <strong
              ><Scan />{{
                totals.active
                  ? "所有框已判定，请检查整图"
                  : "请确认整图是否有缺陷"
              }}</strong
            >
            <p>
              对照各通道检查框外漏标、重复框和边缘截断。如有遗漏，可直接新增框。
            </p>
          </div>
          <div class="sceneTools" :inert="touch && locked">
            <button @click="stage?.full()"><Scan />查看整图</button>
            <button @click="c.hidden = !c.hidden">
              <EyeOff />{{ c.hidden ? "显示标框" : "隐藏标框" }}
            </button>
            <button @click="intent(true)"><Plus />新增框</button>
          </div>
        </template>
        <template v-else>
          <div
            class="touchSummary row"
            v-if="
              touch &&
              (adding ||
                (box &&
                  !(c.blind && box.origin === 'ai' && box.act === 'todo')))
            "
          >
            <template v-if="adding"
              ><b>新增框 #{{ state.items.length + 1 }}</b
              ><span>{{
                state.draft ? "待确认" : "原标注不变"
              }}</span></template
            >
            <template v-else>
              <b v-if="state.draft"
                >{{ box.c }} → {{ state.draft.c
                }}<span v-if="moved(box.bb, state.draft.bb)">
                  · 框位已改</span
                ></b
              >
              <b v-else-if="changedClass && source"
                >{{ source.c }} → {{ box.c }}</b
              >
              <b v-else
                >{{
                  box.origin === "original"
                    ? "原框"
                    : box.origin === "new"
                      ? "新增框"
                      : "AI 框"
                }}
                #{{ c.k + 1 }} · {{ box.c }}</b
              >
              <span class="verdict" :class="state.draft ? 'change' : box.act">{{
                state.draft
                  ? "待确认"
                  : changedBounds
                    ? "框位已改"
                    : acts[box.act]
              }}</span>
              <button
                v-if="
                  !round &&
                  phase !== 'complete' &&
                  !editing &&
                  (box.act !== 'todo' || box.memo)
                "
                class="plain"
                title="清除此框决定及备注"
                @click="decide('todo')"
              >
                <Undo2 />清除决定</button
              ><button
                v-if="
                  scratch &&
                  !editing &&
                  (changedClass || changedBounds || box.act === 'remove')
                "
                class="plain"
                @click="closeEdit"
              >
                取消修改
              </button>
            </template>
          </div>
          <template v-else-if="adding">
            <div class="summaryRow row">
              <b>新增框 #{{ state.items.length + 1 }}</b>
              <span class="verdict">{{
                mode ? "绘制中" : state.draft ? "待确认" : "未绘制"
              }}</span>
            </div>
            <div class="comparison" :class="{ modified: !!state.draft }">
              <span
                >新增 <strong>{{ category || "请选择类别" }}</strong></span
              >
              <small>原有标注不变</small>
            </div>
          </template>
          <template
            v-else-if="
              box && !(c.blind && box.origin === 'ai' && box.act === 'todo')
            "
          >
            <div class="summaryRow row">
              <b
                >{{
                  box.origin === "original"
                    ? "原框"
                    : box.origin === "new"
                      ? "新增框"
                      : "AI 框"
                }}
                #{{ c.k + 1 }}</b
              >
              <span :class="['verdict', box.act]">{{
                acts[box.act]
              }}</span><button
                v-if="
                  scratch &&
                  !editing &&
                  (changedClass || changedBounds || box.act === 'remove')
                "
                class="plain"
                @click="closeEdit"
              >
                取消修改
              </button>
              <div class="grow"></div>
              <button
                v-if="!round && phase !== 'complete'"
                class="plain"
                :disabled="
                  drafting || adding || (box.act === 'todo' && !box.memo)
                "
                @click="decide('todo')"
                title="清除此框决定及备注"
              >
                <Undo2 />清除决定
              </button>
            </div>
            <div
              class="comparison"
              :class="{
                modified:
                  !!state.draft ||
                  changedBounds ||
                  changedClass ||
                  box.act === 'remove',
              }"
            >
              <span v-if="state.draft"
                >当前
                <strong>{{
                  box.act === "remove" ? "已撤框" : box.c
                }}</strong></span
              >
              <span v-else-if="source"
                >原标 <strong>{{ source.c }}</strong></span
              >
              <ArrowRight v-if="state.draft || source" />
              <span
                >{{ state.draft ? "草稿" : "当前" }}
                <strong>{{
                  state.draft?.c ?? (box.act === "remove" ? "已撤框" : box.c)
                }}</strong></span
              >
              <small v-if="state.draft">{{
                moved(box.bb, state.draft.bb) ? "框位已改" : "框位未改"
              }}</small>
              <small v-else-if="source && box.act !== 'remove'">{{
                moved(source.bb, box.bb) ? "框位已改" : "框位未改"
              }}</small>
            </div>
          </template>
          <div v-else class="mini">
            {{ box ? "已隐藏待判 AI 框" : "本图暂无标注框" }}
          </div>
          <template v-if="phase !== 'complete'">
            <div class="intent" aria-label="操作对象">
              <button
                :aria-pressed="!adding"
                :disabled="
                  !box ||
                  drafting ||
                  (c.blind && box.origin === 'ai' && box.act === 'todo')
                "
                @click="intent(false)"
              >
                <PenLine />当前框{{ box ? " #" + (c.k + 1) : "" }}
              </button>
              <button
                :aria-pressed="adding"
                :disabled="drafting"
                @click="intent(true)"
              >
                <Plus />新增框
              </button>
            </div>
            <template
              v-if="
                adding ||
                (box && !(c.blind && box.origin === 'ai' && box.act === 'todo'))
              "
            >
              <div class="classRow">
                <label for="category">{{
                  adding ? "新增类别" : "修订类别"
                }}</label>
                <button
                  v-if="touch"
                  id="category"
                  class="categoryPicker"
                  :disabled="!!mode"
                  @click="modal = '选择缺陷类别'"
                  aria-haspopup="dialog"
                >
                  <span>{{ category || "请选择" }}</span><ChevronDown />
                </button>
                <select
                  v-else
                  id="category"
                  v-model="category"
                  @change="updateClass"
                  :disabled="!!mode"
                >
                  <option v-if="adding" disabled value="">请选择</option>
                  <option v-for="l in p.classes" :key="l">{{ l }}</option>
                </select>
                <button
                  v-if="adding"
                  :disabled="!category || !!mode"
                  @click="start('add')"
                >
                  <SquareDashedMousePointer />{{
                    state.draft ? "重画新框" : "画新增框"
                  }}
                </button>
                <button v-else :disabled="!!mode" @click="start('edit')">
                  <PenLine />重画当前框
                </button>
              </div>
              <div v-if="editing" class="decisions draftActions">
                <button
                  class="primary"
                  @click="apply"
                  :disabled="!!mode || !state.draft || !!pending"
                >
                  <Check />{{ nextAction }}
                </button>
                <button @click="cancel"><X />取消</button>
              </div>
              <div v-else class="decisions">
                <button
                  :class="{ greenBtn: !changedClass && !changedBounds }"
                  v-if="
                    !round ||
                    changedClass ||
                    changedBounds ||
                    box.act === 'remove'
                  "
                  :disabled="locked || !!pending"
                  @click="decide('keep')"
                >
                  <RotateCcw v-if="changedClass || changedBounds" /><Check
                    v-else
                  />{{
                    round && box.act === "remove"
                      ? "恢复此框"
                      : box.origin !== "original"
                        ? "接受此框"
                        : changedClass || changedBounds
                          ? "恢复原标"
                          : "保留原标"
                  }}
                </button>
                <button v-else @click="closeEdit">取消修改</button
                ><button
                  class="red"
                  @click="decide('remove')"
                  title="撤销此框"
                  :disabled="locked || !!pending || box.act === 'remove'"
                >
                  <Trash2 />撤框
                </button>
              </div>
            </template>
          </template>
        </template>
      </fieldset>
      <fieldset v-if="round" class="finish passFinish" :disabled="transition">
        <div v-if="roundError" class="roundWarn" role="alert">
          {{ roundError }}
        </div>
        <div v-else class="phaseHint" aria-live="polite">
          <template v-if="scratch">{{
            mode ? "在图上拖动绘制" : "确认后才保存修改"
          }}</template>
          <template v-else-if="counts.left"
            >已复核 {{ counts.count }} / {{ round.rows.length }} 组 ·
            切图不计完成</template
          >
          <template v-else
            >本轮已完成 · {{ counts.clean }} 组无误，{{
              counts.changed
            }}
            组有修改</template
          >
        </div>
        <div class="flowButtons">
          <button
            @click="move(-1)"
            :disabled="!!scratch || locked || visible.length < 2"
          >
            <ChevronLeft />上一幅图
          </button>
          <button
            class="nextImage"
            @click="move(1)"
            :disabled="!!scratch || locked || visible.length < 2"
          >
            下一幅图<ArrowRight />
          </button>
        </div>
      </fieldset>
      <fieldset
        v-else
        class="finish"
        :disabled="!ready || !!saveError || transition"
      >
        <div class="phaseHint" aria-live="polite">
          <template v-if="phase === 'draft'">
            {{
              mode
                ? "在图上拖动绘制，松开后确认"
                : state.draft
                  ? "切图保留草稿，确认后才应用修改"
                  : category
                    ? "点击「画新增框」，再到图上拖动"
                    : "先选类别，再在图上画框"
            }}
          </template>
          <template v-else-if="phase === 'complete'">
            <CircleCheck />{{
              nextImage < 0
                ? "已完成本图 · 当前范围没有下一幅"
                : "本图已完成 · 可重新审核"
            }}
          </template>
          <template v-else-if="awaitingConfirmation">
            {{
              !seen
                ? phase === "review"
                  ? "请先返回整图检查，确认框外区域"
                  : "请先点击「查看整图」，检查框外区域"
                : nextImage < 0
                  ? "当前范围最后一幅，确认后停留在本图"
                  : "确认后计入进度，保存成功再切图"
            }}
          </template>
          <template v-else-if="phase === 'unsure'"
            >{{ totals.unsure }} 框存疑 ·
            {{
              nextImage < 0
                ? "请点编号复核，当前范围没有下一幅"
                : "切图保留存疑，本图仍未完成"
            }}</template
          >
          <template v-else>
            {{ totals.todo }} 框待判{{
              totals.unsure ? " · " + totals.unsure + " 存疑" : ""
            }}{{
              totals.hidden ? " · " + totals.hidden + " 个 AI 框已隐藏" : ""
            }}
            ·
            {{
              nextImage < 0 ? "当前范围没有下一幅" : "切图保留进度，不计完成"
            }}
          </template>
        </div>
        <div class="flowButtons">
          <template v-if="awaitingConfirmation">
            <button v-if="phase === 'review'" @click="enterScene">
              返回整图检查
            </button>
            <button v-else @click="jump" :disabled="nextImage < 0 || locked">
              暂时跳过此图
            </button>
            <button
              class="primary"
              :disabled="!seen || !!pending || locked"
              @click="finishImage"
            >
              {{ totals.active ? "确认整图" : "确认无缺陷"
              }}{{ nextImage >= 0 ? "并进入下一幅" : "并完成"
              }}<ArrowRight v-if="nextImage >= 0" />
            </button>
          </template>
          <template v-else>
            <button
              v-if="phase === 'complete'"
              @click="reopen"
              :disabled="!!pending"
            >
              <RotateCcw />重新审核
            </button>
            <button
              v-else-if="totals.hidden && !editing"
              @click="c.blind = false"
            >
              显示待判 AI 框
            </button>
            <button
              v-else
              :disabled="adjacent(-1) < 0 || locked"
              @click="move(-1)"
            >
              <ChevronLeft />上一幅图
            </button>
            <button
              class="primary nextImage"
              @click="jump"
              :disabled="nextImage < 0 || locked"
              :class="{ secondaryNext: phase !== 'complete' }"
              :title="
                nextImage < 0
                  ? '当前筛选范围没有下一幅'
                  : '前往 ' + frames[nextImage].name
              "
            >
              下一幅图<ArrowRight />
            </button>
          </template>
        </div>
      </fieldset>
    </aside>
  </main>
  <div v-else class="welcome" :inert="!!modal || busy || transition">
    <span class="logo"><ScanLine /></span>
    <h1>{{ loading ? "正在载入工作台…" : "开始一项标注审核" }}</h1>
    <p>{{ error || "在本机整理图像、复核建议，保留每次人工决定。" }}</p>
    <button
      v-if="!loading"
      class="primary"
      @click="!busy && !transition && (modal = '新建项目')"
    >
      <FolderPlus />新建项目或体验演示
    </button>
  </div>
  <div class="shade" v-if="modal" @click.self="!busy && (modal = '')">
    <div class="dialog" role="dialog" aria-modal="true">
      <div class="sectionTitle row">
        <h2>{{ modal }}</h2>
        <div class="grow"></div>
        <button title="关闭" class="icon" :disabled="busy" @click="modal = ''">
          <X />
        </button>
      </div>
      <div class="dialogBody" :inert="transition">
        <div v-if="modal === '专项复核' && p" class="roundForm">
          <div v-if="roundHistory.length" class="passHistory">
            <div class="row">
              <strong>我的复核记录</strong><span class="grow"></span
              ><small>按开始时间排列</small>
            </div>
            <div class="passPast">
              <button
                v-for="h in roundHistory"
                :key="h.r.id"
                @click="enterRound(h.r)"
              >
                <div>
                  <strong
                    >{{ roundLabel(h.r) }} · {{ h.count }}/{{
                      h.r.rows.length
                    }}
                    组</strong
                  >
                  <small
                    >{{ scopes[h.r.scope] }} · {{ h.r.context }} ·
                    {{
                      new Date(h.r.created).toLocaleString("zh-CN", {
                        hour12: false,
                      })
                    }}</small
                  >
                </div>
                <b>{{ h.left ? "继续复核" : "查看结果" }} ›</b>
              </button>
            </div>
          </div>
          <div class="row">
            <strong>新一轮复核</strong><span class="grow"></span
            ><span class="mini"
              >{{ c.split || "全部划分" }} · {{ context }}</span
            >
          </div>
          <div class="chooseKinds">
            <button
              v-for="label in p.classes"
              :key="label"
              :aria-pressed="kind === label"
              @click="kind = label"
            >
              {{ label }}
            </button>
          </div>
          <div class="scopeOptions" v-if="kind">
            <button
              v-for="o in optionsForPass"
              :key="o.key"
              :aria-pressed="scope === o.key"
              @click="scope = o.key"
            >
              <CircleCheck v-if="scope === o.key" /><CircleDashed v-else />
              <div>
                <b>{{ scopes[o.key] }}</b><small>{{
                  o.key === "both"
                    ? "包含改入、改出及撤销的原框"
                    : o.key === "current"
                      ? "包含新增框，排除已撤销框"
                      : "按最初的类别核对原框"
                }}</small>
              </div>
              <span class="grow"></span
              ><strong>{{ o.rows.length }} 组 · {{ o.boxes }} 框</strong>
            </button>
          </div>
          <p v-else>请选择要复核的缺陷类别。</p>
          <p v-if="kind && !proposal.rows.length" class="roundWarn">
            没有符合当前筛选的已完成图像，请调整左侧筛选。
          </p>
          <p v-else>仅纳入已完成的图像。开始后固定清单，首轮记录保留。</p>
          <p v-if="roundError" role="alert" class="roundWarn">
            {{ roundError }}
          </p>
          <button
            class="primary startPass"
            :disabled="!proposal.rows.length"
            @click="beginRound"
          >
            开始复核{{ kind ? " · " + proposal.rows.length + " 组" : ""
            }}<ArrowRight />
          </button>
        </div>
        <div v-if="modal === '选择缺陷类别' && p" class="categoryMenu">
          <button
            v-for="label of p.classes"
            :key="label"
            :class="{ selected: label === category }"
            @click="pickCategory(label)"
          >
            {{ label }}<Check v-if="label === category" />
          </button>
        </div>
        <div class="form preferenceForm" v-if="modal === '审核偏好'">
          <label class="check"
            ><input
              type="checkbox"
              v-model="options.full"
            />所有框判定后自动恢复整图视野</label
          >
          <label class="check"
            ><input
              type="checkbox"
              v-model="options.hide"
            />恢复整图检查时自动隐藏标框</label
          >
          <label class="check"
            ><input
              type="checkbox"
              v-model="options.skip"
            />右下角切图时跳过已完成图像</label
          >
          <small
            >偏好保存在当前浏览器。类别、框位和整图结果仍需要你明确确认。</small
          >
          <button class="primary" @click="modal = ''">完成</button>
        </div>
        <div v-if="modal === '审核备注' && p" class="form">
          <strong>{{ f.name }}</strong>
          <label
            v-if="
              box && !(c.blind && box.origin === 'ai' && box.act === 'todo')
            "
            >框 #{{ c.k + 1 }} · {{ box.c }} 备注
            <textarea
              v-model="box.memo"
              @input="memo"
              maxlength="8000"
              placeholder="记录修订依据或疑问"
            ></textarea>
          </label>
          <label
            >整图备注<textarea
              v-model="state.memo"
              @input="memo"
              maxlength="8000"
              placeholder="框外线索、拆分合并关系等"
            ></textarea>
          </label>
          <small>备注自动保存。新增框确认后可为它单独填写备注。</small>
          <button class="primary" @click="modal = ''">完成</button>
        </div>
        <div v-if="modal === '标注详情与规则' && p" class="form">
          <strong>{{ f.name }} · {{ f.w }} × {{ f.h }}</strong>
          <template
            v-if="
              box && !(c.blind && box.origin === 'ai' && box.act === 'todo')
            "
          >
            <p v-if="source">
              原标 · {{ source.c }}　[ {{ coords(source.bb) }} ]
            </p>
            <p>
              当前 · {{ box.c }} · {{ acts[box.act] }}　[ {{ coords(box.bb) }} ]
            </p>
          </template>
          <p v-if="state.draft">
            草稿 · {{ state.draft.c }}　[ {{ coords(state.draft.bb) }} ]
          </p>
          <strong>项目判读规则</strong>
          <p>{{ p.rules || "未设置" }}</p>
        </div>
        <Import
          v-if="modal === '新建项目'"
          @busy="busy = $event"
          @created="load($event, true)"
        />
        <Models
          v-if="modal === '模型与任务' && p"
          :p="p"
          :index="c.i"
          :subset="visible"
          :save="save"
          @busy="busy = $event"
        />
        <div v-if="modal === '操作历史'" class="form">
          <div v-for="r in history" :key="r.rev" class="row">
            <div>
              <strong>v{{ r.rev }} · {{ r.action }}</strong
              ><br /><small>{{ new Date(r.stamp).toLocaleString() }}</small>
            </div>
            <div class="grow"></div>
            <button
              :disabled="!!round || busy || r.rev === f.rev"
              @click="restore(r.rev)"
            >
              {{
                round
                  ? r.rev === f.rev
                    ? "所示版本"
                    : "历史版本"
                  : r.rev === f.rev
                    ? "当前"
                    : "恢复此版"
              }}
            </button>
          </div>
        </div>
        <div v-if="modal === '导出与备份' && p" class="form">
          <strong>已完成 {{ completed }} / {{ frames.length }} 组</strong>
          <button class="primary" @click="backup">
            <Download />下载审核进度 JSON
          </button>
          <button @click="downloadRounds">
            <Download />下载专项复核记录 JSON
          </button>
          <small
            >含原框、草稿、人工决定和当前模型意见。专项记录在本机另存。图片和完整历史保存在本机
            data 目录。可用原图和 JSON 新建项目。</small
          >
          <hr />
          <template v-if="flowEnabled"
            ><strong>流水线最终版本</strong
            ><button
              class="primary"
              @click="
                modal = '';
                nextTick(() => flowBar?.open(5));
              "
            >
              查看与导出最终版本</button
            ><small>按流程栏所选范围查看，包含人工终审修订。</small>
            <hr
          /></template>
          <strong
            >导出人工审核工作稿{{ flowEnabled ? "（不含终审）" : "" }}</strong
          >
          <p>
            需逐图确认并解决全部存疑框。导出文件仅含标注，按首通道图名匹配，原数据保持不变。
          </p>
          <div class="row">
            <button
              v-for="fmt in ['labelme', 'yolo', 'coco']"
              :key="fmt"
              :disabled="completed !== frames.length || !!saveError"
              @click="labels(fmt)"
            >
              {{ fmt.toUpperCase() }} · ZIP
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
  <div v-if="notice" class="toast">{{ notice }}</div>
</template>
