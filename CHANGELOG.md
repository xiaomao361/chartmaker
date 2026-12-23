# Changelog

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
