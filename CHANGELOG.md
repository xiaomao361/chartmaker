# Changelog

## npm 0.11.0-rc.0 (2026-12-24, release candidate)

- Package the Node.js core, source review CLI, Node HTTP/Express adapter, browser reader and Vue adapter under the `@xiaomao361/chartmaker-*` names, with one shared version and exact internal dependencies.
- Evaluate and compare rules, render tables and Mermaid diagrams, and read validated bundles in Node.js with CommonJS, ESM and TypeScript support.
- Review registered JavaScript, TypeScript and Vue definitions using the syntax tree. Maintain review records and snapshots and inspect related client, server, parameter and test locations for a changed rule.
- Support standalone TSX and Vue inline TSX, including changes to linked JSX conditions, attributes and visible text. Support Vue compiler 3.4 and 3.5.
- Track `v-auth`, `v-permission` and project-configured Vue permission directives. Report template attribution gaps and possible unregistered configuration imports from explicit source lists.
- Serve private protocol 1 reading bundles through existing Node hosts. Embed the reader in Vue with session-aware disposal, optional development preview and feature-controlled lazy routes.
- Add top navigation for embedded readers, module filtering, workflow edge highlighting and compact layouts for eligible short workflows.
- Add local package, upgrade and publish simulation checks, and a manual npm release workflow and guide.

Published all five packages from `027154c` and verified installation from the public npm registry, package checksums and migration of existing snapshots. At release, both `next` and `latest` pointed to `0.11.0-rc.0`.

Node and Vue compatibility checks include synthetic examples and local isolated application builds with simulated sessions. Deployment, real-account authorization and business acceptance remain pending. The Python distribution retains version `0.5.1`.

## 0.5.1

- Package the library demo rules so `chartmaker demo` works from an installed Python distribution without a source checkout.
- Add `chartmaker --version` to report the Python package version.
- Provide a concise package description and links to the documentation and examples for PyPI.
- Use the native Streamlit iframe when available and keep support for older Streamlit hosts.

## Features carried forward from development through 0.5.0

- Deterministic evaluation of ordered JSON business rules with validation and structured decision paths.
- Decision tables, Mermaid flowcharts and version comparisons with explicit coverage information.
- Python source associations, review records, verification of registered definitions and version snapshots.
- Embeddable static rule explorer with optional Streamlit and FastAPI adapters.
