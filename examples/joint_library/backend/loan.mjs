import {allowArchive} from "../shared/policy.mjs";

export function loanHandler(req, res) {
  const url = new URL(req.url, "http://localhost");
  if (req.method !== "GET" || url.pathname !== "/loan") {
    res.writeHead(404).end();
    return;
  }

  const collection = url.searchParams.get("collection");
  if (!["regular", "reference", "archive"].includes(collection)) {
    res.writeHead(400).end();
    return;
  }

  const allowed = collection === "regular" || (collection === "archive" && allowArchive);
  res.writeHead(200, {"Content-Type": "application/json"}).end(JSON.stringify({allowed}));
}
