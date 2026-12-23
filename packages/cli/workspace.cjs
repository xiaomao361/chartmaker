"use strict";

const path = require("node:path");
const {Worker} = require("node:worker_threads");

async function loadWorkspace(root) {
  try {
    return await new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, "src/preview-worker.cjs"), {
        workerData: root, execArgv: [],
      });
      worker.once("message", payload => payload === null ? reject() : resolve(payload));
      worker.once("messageerror", reject);
      worker.once("error", reject);
      worker.once("exit", reject);
    });
  } catch {
    throw new Error("工作区无法核对或没有可检查规则");
  }
}

exports.loadWorkspace = loadWorkspace;
