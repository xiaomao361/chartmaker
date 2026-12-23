import {createServer} from "node:http";
import express, {type Request} from "express";
import {createChartmaker, mountChartmaker, type ChartmakerOptions} from "@xiaomao361/chartmaker-node";
import {loadWorkspace} from "@xiaomao361/chartmaker-cli/workspace.cjs";

const options: ChartmakerOptions = {
  enabled: true,
  root: "library",
  authorize: async request => request.method === "GET",
  developer: () => false,
  loadWorkspace,
};
const handle = createChartmaker(options);
createServer(async (req, res) => {
  const handled: boolean = await handle(req, res);
  if (!handled) res.end();
});

const app = express();
const mounted: boolean = mountChartmaker(app, options);
mountChartmaker<Request>(app, {...options, authorize: req => req.path.length > 0});
app.use(createChartmaker(options));
mountChartmaker(app, {enabled: false});
void mounted;

function invalidCalls() {
  // @ts-expect-error Enabling the reader requires a host authorization function.
  createChartmaker({enabled: true, root: "library"});
  // @ts-expect-error Developer access must be independently authorized.
  createChartmaker({...options, developer: true});
  // @ts-expect-error The review summary is required for a preview.
  createChartmaker({...options, loadWorkspace: () => ({})});
}
void invalidCalls;
