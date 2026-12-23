// The host establishes request.principal from its own trusted session.
// No request header or query parameter grants access in this example.
import {createChartmaker, mountChartmaker} from "@xiaomao361/chartmaker-node";

function options(root, enabled, loadWorkspace) {
  return {
    root, enabled, path: "/rules",
    authorize: req => req.principal?.readRules === true,
    developer: req => req.principal?.previewRules === true,
    loadWorkspace,
  };
}

// Call after authentication, inside the host's existing request listener.
export function nativeHandler(root, enabled = false, loadWorkspace) {
  const reader = createChartmaker(options(root, enabled, loadWorkspace));
  return async (req, res) => {
    if (await reader(req, res)) return;
    // Replace this fallback with the application's regular request handling.
    res.writeHead(404).end("Host fallback");
  };
}

// Register once, after session middleware and before any catch-all route.
export function installExpress(app, root, enabled = false, loadWorkspace) {
  return mountChartmaker(app, options(root, enabled, loadWorkspace));
}
