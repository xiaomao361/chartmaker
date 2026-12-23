// The static shell has no project data. Resolve relative to the protected page.
(async () => {
  "use strict";
  const root = document.getElementById("cm-reader");
  async function read(path) {
    const response = await fetch(path, {
      credentials: "same-origin", mode: "same-origin", cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new Error("unavailable");
    return response.json();
  }
  try {
    const initial = document.getElementById("cm-payload");
    const data = initial ? JSON.parse(initial.textContent) : await read("./data");
    const options = !initial && data.developer === true
      ? { loadWorkspace: () => read("./workspace") } : {};
    globalThis.Chartmaker.mount(root, data, options);
  } catch {
    root.setAttribute("role", "alert");
    root.textContent = "暂时无法阅读规则。请检查访问权限和阅读包后刷新。";
  }
})();
