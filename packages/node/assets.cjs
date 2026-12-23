"use strict";

// Only these five immutable assets are copied into the package at build time.
module.exports = Object.freeze({
  "index.html": "text/html",
  "engine.js": "text/javascript",
  "reader.js": "text/javascript",
  "reader.css": "text/css",
  "boot.js": "text/javascript",
});
