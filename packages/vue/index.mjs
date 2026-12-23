import {
  defineComponent, h, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch,
} from "vue";

function hasIdentity(value) {
  return typeof value === "string" ? value.trim().length > 0 : Number.isFinite(value);
}

function readerPath(endpoint) {
  if (typeof endpoint !== "string" || !/^\/[\w.~-]+(?:\/[\w.~-]+)*\/?$/.test(endpoint) ||
      endpoint.split("/").some(segment => segment === "." || segment === "..")) {
    throw new Error("Invalid reader path");
  }
  return new URL(endpoint.replace(/\/?$/, "/"), window.location.origin);
}

async function read(base, route, signal) {
  const response = await fetch(new URL(route, base).href, {
    signal, mode: "same-origin", credentials: "same-origin", redirect: "error", cache: "no-store",
  });
  if (!response.ok || signal.aborted) throw new Error("Reader unavailable");
  return response.json();
}

export const ChartmakerReader = defineComponent({
  name: "ChartmakerReader",
  inheritAttrs: false,
  props: {
    enabled: {type: Boolean, default: false},
    identityKey: [String, Number],
    endpoint: {type: String, default: "/rules/"},
  },
  setup(props) {
    const target = ref(null);
    const state = ref("idle");
    let active = false;
    let controller;
    let reader;

    function clear() {
      controller?.abort();
      controller = undefined;
      reader?.destroy();
      reader = undefined;
      target.value?.replaceChildren();
      state.value = "idle";
    }

    async function refresh() {
      clear();
      if (!active || props.enabled !== true || !hasIdentity(props.identityKey)) return;
      controller = new AbortController();
      const {signal} = controller;
      state.value = "loading";
      try {
        const base = readerPath(props.endpoint);
        const payload = await read(base, "data", signal);
        if (signal.aborted) return;
        // Development data requires a separate authorized request.
        if (payload?.protocol !== 1 || Object.hasOwn(payload, "workspace")) throw new Error("Invalid response");
        const {mount} = await import("@xiaomao361/chartmaker-reader");
        if (signal.aborted) return;
        reader = mount(target.value, payload, payload.developer === true
          ? {navigation: "top", loadWorkspace: () => read(base, "workspace", signal)}
          : {navigation: "top"});
        state.value = "ready";
      } catch {
        if (signal.aborted) return;
        clear();
        state.value = "failed";
      }
    }

    function activate() {
      if (active) return;
      active = true;
      refresh();
    }
    function deactivate() {
      active = false;
      clear();
    }

    // Vue batches prop changes before this component updates. A stale request
    // cannot mount even when a host fetch implementation ignores cancellation.
    watch(() => [props.enabled, props.identityKey, props.endpoint], refresh);
    onMounted(activate);
    onActivated(activate);
    onDeactivated(deactivate);
    onBeforeUnmount(deactivate);

    return () => h("div", {class: "chartmaker-host", hidden: state.value === "idle"}, [
      h("div", {ref: target}),
      state.value === "loading" ? h("p", {role: "status"}, "正在加载规则…") : null,
      state.value === "failed" ? h("div", {role: "alert"}, [
        "暂时无法阅读规则，请检查权限或稍后重试。", h("button", {type: "button", onClick: refresh}, "重试"),
      ]) : null,
    ]);
  },
});
