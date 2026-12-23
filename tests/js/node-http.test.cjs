"use strict";

const assert = require("node:assert/strict");
const {test} = require("node:test");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const frameworks = {express: require("express"), express4: require("express4")};
const {createChartmaker, mountChartmaker} = require("@xiaomao361/chartmaker-node");

const repo = process.env.CHARTMAKER_ROOT;
const library = fs.readFileSync(path.join(repo, "examples/streamlit_host/library.json"));
const bundle = JSON.parse(library);
const protectedPaths = ["", "/", "/reader.css", "/engine.js", "/reader.js", "/boot.js", "/data", "/workspace"];
const allow = {"x-chartmaker-access": "allow"};
const secret = "chartmaker-integration-private-source";

function project(t, content = library) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "chartmaker-http-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const directory = path.join(root, ".chartmaker");
  fs.mkdirSync(directory);
  const history = path.join(directory, "history.json");
  fs.writeFileSync(history, content);
  fs.writeFileSync(path.join(directory, "project.json"), secret);
  return {root, directory, history};
}

function authorize(req) {
  switch (req.headers["x-chartmaker-access"]) {
    case "allow": return true;
    case "async": return Promise.resolve(true);
    case "string": return "true";
    case "number": return 1;
    case "object": return {};
    case "async-string": return Promise.resolve("true");
    case "throws": throw new Error(secret);
    case "rejects": return Promise.reject(new Error(secret));
    default: return false;
  }
}

async function listen(t, host, options, withNext = false) {
  const errors = [];
  const outcomes = [];
  const fallback = (req, res) => {
    res.statusCode = 200;
    res.end("host:" + req.url);
  };
  let server;
  if (host !== "native") {
    const app = frameworks[host]();
    app.use((_req, res, next) => {
      res.setHeader("Access-Control-Allow-Origin", "https://other.example");
      res.setHeader("Access-Control-Allow-Credentials", "true");
      next();
    });
    assert.equal(mountChartmaker(app, options), options.enabled === true);
    app.use(fallback);
    server = http.createServer(app);
  } else {
    const middleware = createChartmaker(options);
    server = http.createServer(async (req, res) => {
      let nextCalls = 0;
      try {
        const handled = await middleware(req, res, withNext ? () => { nextCalls++; } : undefined);
        outcomes.push({path: req.url, handled, nextCalls});
        assert.equal(typeof handled, "boolean");
        assert.equal(nextCalls, !handled && withNext ? 1 : 0);
        if (!handled) fallback(req, res);
      } catch (error) {
        errors.push(error);
        if (!res.headersSent) res.writeHead(500);
        if (!res.writableEnded) res.end();
      }
    });
  }
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    assert.deepEqual(errors, []);
  });
  const request = (url, headers = {}, method = "GET") => new Promise((resolve, reject) => {
    // Use the raw request target so URI dot segments and encoded separators cannot be
    // normalized by the client before reaching the middleware.
    const req = http.request({hostname: "127.0.0.1", port: server.address().port, path: url,
      method, headers, agent: false, timeout: 5000}, res => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({status: res.statusCode, headers: res.headers,
        body: Buffer.concat(chunks)}));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("HTTP request timed out: " + url)));
    req.end();
  });
  return {request, outcomes};
}

function privateResponse(res) {
  assert.equal(res.headers["access-control-allow-origin"], undefined);
  assert.equal(res.headers["access-control-allow-credentials"], undefined);
  assert.equal(res.headers["cross-origin-resource-policy"], "same-origin");
  assert.equal(res.headers["cache-control"], "private, no-store");
  assert.equal(res.headers.pragma, "no-cache");
  assert.equal(res.headers["x-content-type-options"], "nosniff");
}

function denied(res, label = "") {
  assert.equal(res.status, 404, label);
  privateResponse(res);
  assert.equal(res.headers.location, undefined, label);
  assert.deepEqual(JSON.parse(res.body), {detail: "Not Found"}, label);
}

function unavailable(res) {
  assert.equal(res.status, 503);
  privateResponse(res);
  assert.deepEqual(JSON.parse(res.body), {detail: "Chartmaker unavailable"});
}

function payload(res, developer = false, expected = bundle) {
  assert.equal(res.status, 200);
  privateResponse(res);
  assert.match(res.headers["content-type"], /^application\/json\b/i);
  assert.deepEqual(JSON.parse(res.body), {protocol: 1, bundle: expected, developer});
}

for (const host of ["native", ...Object.keys(frameworks)]) {
  test(host + ": defaults closed; enabled is strictly boolean and host routes remain available", async t => {
    const {root} = project(t);
    let calls = 0;
    for (const enabled of [undefined, false, "true", 1]) {
      const {request} = await listen(t, host, {root, enabled, authorize: () => { calls++; return true; }}, true);
      for (const suffix of protectedPaths) {
        const target = "/rules" + suffix;
        const res = await request(target, allow);
        assert.equal(res.status, 200);
        assert.equal(String(res.body), "host:" + target);
        assert.equal(res.headers["cache-control"], undefined);
      }
    }
    assert.equal(calls, 0);
  });

  test(host + ": individual resources authorize each request, preserve the host path and are read only", async t => {
    const {root, directory, history} = project(t);
    const before = fs.statSync(history).mtimeMs;
    const {request, outcomes} = await listen(t, host, {root, enabled: true, authorize}, true);
    for (const suffix of protectedPaths) denied(await request("/rules" + suffix), suffix);
    for (const mode of ["string", "number", "object", "async-string", "throws", "rejects"]) {
      denied(await request("/rules/data", {"x-chartmaker-access": mode}), mode);
    }
    for (const target of ["/", "/rules-other", "/business?path=/rules/data"]) {
      const res = await request(target, allow);
      assert.equal(String(res.body), "host:" + target);
      if (host !== "native") assert.equal(res.headers["access-control-allow-origin"], "https://other.example");
    }
    const redirect = await request("/rules", allow);
    assert.equal(redirect.status, 307);
    assert.equal(redirect.headers.location, "rules/");
    privateResponse(redirect);
    const redirectHead = await request("/rules", allow, "HEAD");
    assert.equal(redirectHead.status, 307);
    assert.equal(redirectHead.headers.location, "rules/");
    assert.equal(redirectHead.body.length, 0);
    privateResponse(redirectHead);
    for (const [suffix, file, media] of [
      ["/", "index.html", /^text\/html\b/i],
      ["/reader.css", "reader.css", /^text\/css\b/i],
      ["/engine.js", "engine.js", /^(?:text|application)\/javascript\b/i],
      ["/reader.js", "reader.js", /^(?:text|application)\/javascript\b/i],
      ["/boot.js", "boot.js", /^(?:text|application)\/javascript\b/i],
    ]) {
      const target = "/rules" + suffix;
      const res = await request(target, allow);
      assert.equal(res.status, 200);
      privateResponse(res);
      assert.match(res.headers["content-type"], media);
      assert.deepEqual(res.body, fs.readFileSync(path.join(repo, "chartmaker/web", file)));
      assert.ok(!res.body.includes("library.loan.duration"));
      if (file === "index.html") {
        const csp = res.headers["content-security-policy"];
        for (const directive of ["default-src 'none'", "script-src 'self'", "connect-src 'self'",
          "base-uri 'none'", "object-src 'none'", "frame-ancestors 'self'"]) {
          assert.ok(csp.includes(directive), directive);
        }
        assert.equal(res.headers["referrer-policy"], "no-referrer");
      }
      const head = await request(target, allow, "HEAD");
      assert.equal(head.status, 200);
      privateResponse(head);
      assert.equal(head.body.length, 0);
      denied(await request(target), target);
    }
    payload(await request("/rules/data", {"x-chartmaker-access": "async"}));
    payload(await request("/rules/data?developer=true&file=project.json&root=/private", allow));
    const head = await request("/rules/data", allow, "HEAD");
    assert.equal(head.status, 200);
    privateResponse(head);
    assert.equal(head.body.length, 0);
    denied(await request("/rules/data", {"if-none-match": "*"}));
    const rejectedHead = await request("/rules/data", {}, "HEAD");
    assert.equal(rejectedHead.status, 404);
    privateResponse(rejectedHead);
    assert.equal(rejectedHead.body.length, 0);
    denied(await request("/rules/workspace", allow));
    for (const target of ["/rules/index.html", "/rules/data/", "/rules//data", "/rules/history.json",
      "/rules/.chartmaker/history.json", "/rules/%64ata", "/rules/%2e%2e/secret", "/rules%2fdata",
      "/rules/../secret", "/rules/%ZZ", "/rules/engine.js/extra"]) {
      denied(await request(target, allow), target);
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      for (const target of ["/rules", "/rules/engine.js", "/rules/data", "/rules/workspace"]) {
        denied(await request(target, allow, method), method + " " + target);
      }
    }
    assert.deepEqual(fs.readdirSync(directory).sort(), ["history.json", "project.json"]);
    assert.deepEqual(fs.readFileSync(history), library);
    assert.equal(fs.statSync(history).mtimeMs, before);
    if (host === "native") {
      assert.ok(outcomes.some(row => row.path === "/rules-other" && row.handled === false && row.nextCalls === 1));
      assert.ok(outcomes.some(row => row.path === "/rules/data" && row.handled === true && row.nextCalls === 0));
    }
  });
}

test("nested path, independent hosts, and invalid options", async t => {
  const {root} = project(t);
  const other = structuredClone(bundle);
  other.versions[0].project.name = "另一图书馆";
  const second = project(t, JSON.stringify(other));
  const first = await listen(t, "native", {root, enabled: true, authorize, path: "/admin/rules"});
  const mounted = await listen(t, "express", {root: second.root, enabled: true, authorize});
  assert.equal(String((await first.request("/rules/data", allow)).body), "host:/rules/data");
  assert.equal((await first.request("/admin/rules", allow)).headers.location, "rules/");
  payload(await first.request("/admin/rules/data?root=" + encodeURIComponent(second.root), allow));
  payload(await mounted.request("/rules/data?root=" + encodeURIComponent(root), allow), false, other);
  assert.ok(first.outcomes.some(row => row.path === "/rules/data" && row.handled === false && row.nextCalls === 0));

  for (const options of [
    {root, enabled: true},
    {root, enabled: true, authorize: true},
    {root, enabled: true, authorize, developer: true},
    {root, enabled: true, authorize, loadWorkspace: true},
    {root: "", enabled: true, authorize},
    ...["/", "rules", "//rules", "/rules/../other", "/rules?query", "/rules%20hidden"].map(prefix =>
      ({root, enabled: true, authorize, path: prefix})),
  ]) {
    assert.throws(() => createChartmaker(options));
    let registrations = 0;
    assert.throws(() => mountChartmaker({use: () => { registrations++; }}, options));
    assert.equal(registrations, 0);
  }
  assert.equal(mountChartmaker({use: () => assert.fail("disabled mount")}, {enabled: false}), false);
});

test("recorded bundles fail closed for invalid or absent history and symlinks", async t => {
  const {root, directory, history} = project(t);
  const {request} = await listen(t, "native", {root, enabled: true, authorize});
  const duplicateVersion = structuredClone(bundle);
  duplicateVersion.versions.push(duplicateVersion.versions[0]);
  const audit = structuredClone(bundle);
  audit.versions[0].project.source = secret;
  const privateText = structuredClone(bundle);
  privateText.versions[0].project.overview = "password: " + secret;
  for (const content of ["{", '{"schema":1,"schema":1,' + library.toString().slice(library.toString().indexOf('"versions"')),
    JSON.stringify(duplicateVersion), JSON.stringify(audit), JSON.stringify(privateText),
    JSON.stringify({schema: 1, versions: [], working: null})]) {
    fs.writeFileSync(history, content);
    denied(await request("/rules/data"));
    unavailable(await request("/rules/data", allow));
    assert.equal(fs.readFileSync(history, "utf8"), content);
  }
  const overlay = {...structuredClone(bundle.versions.at(-1)), id: "working"};
  fs.writeFileSync(history, JSON.stringify({schema: 1, versions: [], working: overlay}));
  unavailable(await request("/rules/data", allow));
  const recorded = {...bundle, working: overlay};
  fs.writeFileSync(history, JSON.stringify(recorded));
  payload(await request("/rules/data", allow), false, recorded);
  fs.writeFileSync(history, Buffer.from([0xff, 0xfe, 0x7b, 0x7d]));
  unavailable(await request("/rules/data", allow));
  fs.unlinkSync(history);
  denied(await request("/rules/data"));
  unavailable(await request("/rules/data", allow));
  const external = project(t);
  fs.symlinkSync(external.history, history);
  unavailable(await request("/rules/data", allow));
  fs.unlinkSync(history);
  fs.rmSync(directory, {recursive: true});
  fs.symlinkSync(external.directory, directory);
  unavailable(await request("/rules/data", allow));
  fs.unlinkSync(directory);
  fs.rmdirSync(root);
  denied(await request("/rules/data"));
  unavailable(await request("/rules/data", allow));
  fs.symlinkSync(external.root, root);
  unavailable(await request("/rules/data", allow));
  fs.unlinkSync(root);
});

test("workspace preview is independently authorized on every request; only the validated summary is returned", async t => {
  const {root, history, directory} = project(t);
  const preview = {snapshot: {...structuredClone(bundle.versions.at(-1)), id: "working"}, review: {
    status: "needs_review", pending: [{rule: "library.loan.duration", changes: 2}], gaps: 3,
  }};
  let calls = 0;
  let result = preview;
  const loadWorkspace = async value => {
    assert.equal(value, root);
    calls++;
    if (result instanceof Error) throw result;
    return result;
  };
  const developer = async req => {
    switch (req.headers["x-developer"]) {
      case "allow": return true;
      case "truthy": return "true";
      case "error": throw new Error(secret);
      default: return false;
    }
  };
  const both = {...allow, "x-developer": "allow"};
  const {request} = await listen(t, "express", {root, enabled: true, authorize, developer, loadWorkspace});
  denied(await request("/rules/workspace", {"x-developer": "allow"}));
  for (const value of ["deny", "truthy", "error"]) {
    const headers = {...allow, "x-developer": value};
    payload(await request("/rules/data", headers));
    denied(await request("/rules/workspace", headers));
  }
  payload(await request("/rules/data", both), true);
  assert.equal(calls, 0);
  const response = await request("/rules/workspace", both);
  assert.equal(response.status, 200);
  privateResponse(response);
  assert.deepEqual(JSON.parse(response.body), preview);
  assert.equal(calls, 1);
  denied(await request("/rules/workspace", allow));
  denied(await request("/rules/workspace", both, "POST"));
  assert.equal(calls, 1);
  for (const invalid of [new Error(secret), {...preview, evidence: secret},
    {...preview, review: {...preview.review, source: secret}},
    {...preview, review: {...preview.review, gaps: -1}},
    {...preview, review: {...preview.review, pending: [{rule: "r", changes: 1, path: secret}]}},
    {...preview, review: {...preview.review, pending: [...preview.review.pending, ...preview.review.pending]}},
    {...preview, review: {...preview.review, status: "passed"}},
    {...preview, review: {...preview.review, status: "error"}},
    {...preview, snapshot: bundle.versions[0]}]) {
    result = invalid;
    unavailable(await request("/rules/workspace", both));
  }
  for (const options of [{developer}, {loadWorkspace}]) {
    const before = calls;
    const disabled = await listen(t, "native", {root, enabled: true, authorize, ...options});
    payload(await disabled.request("/rules/data", both));
    denied(await disabled.request("/rules/workspace", both));
    assert.equal(calls, before);
  }
  assert.deepEqual(fs.readFileSync(history), library);
  assert.deepEqual(fs.readdirSync(directory).sort(), ["history.json", "project.json"]);
});
