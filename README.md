<p align="center">
  <a href="assets/chartmaker.png"><img src="assets/chartmaker-192.png" width="96" height="96" alt="Chartmaker"></a>
</p>

# Chartmaker · 海图师

**See which decisions change when you edit a business rule.**

Chartmaker evaluates ordered JSON rules and shows the path each input took. It generates decision tables, Mermaid flowcharts, and comparisons you can review alongside a code change.

[中文使用指南](docs/guide.zh-CN.md) · [Example report](examples/library/report.md) · [Contributing](CONTRIBUTING.md) · [CC0 1.0](LICENSE)

## Try it in a minute

With Python 3.10 or later, run these commands from a source checkout. The core uses only the standard library. The CLI messages and example reports are currently in Chinese.

```sh
git clone https://github.com/xiaomao361/chartmaker.git
cd chartmaker
python3 -m chartmaker compare examples/library/A.json examples/library/C.json
```

Suppose a library checks borrowing restrictions before membership perks. What happens if a developer swaps those checks? Version C makes that one edit. Version B shows a separate change to the loan period.

| Collection | Member | [A · Original](examples/library/A.json) | [B · Longer loans](examples/library/B.json) | [C · Reordered checks](examples/library/C.json) |
| --- | --- | --- | --- | --- |
| General | Standard | 14 days | 14 days | 14 days |
| General | Premium | 30 days | **45 days** | 30 days |
| Reference only | Standard | Denied | Denied | Denied |
| Reference only | Premium | Denied | Denied | **30 days** |

**Only one of four outcomes changes from A to C.** The premium branch returns immediately, so the reference-only restriction never runs. Inspect that path or generate the full report with both comparisons.

```sh
python3 -m chartmaker eval examples/library/C.json '{"collection":"reference","member":"premium"}'
python3 -m chartmaker demo
```

For machine-readable comparisons, add `--json` to `compare`. Check `coverage` before interpreting counts. Small finite domains can be exhaustive (`complete`). Time ranges may use boundary samples (`partial`). Incompatible rule definitions can be displayed separately (`display_only`).

## Install the CLI

Run the following from the repository root on macOS or Linux. Use a virtual environment if you want to run Chartmaker alongside another project.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install .
chartmaker --help
```

The installed command accepts paths to your own rules. The bundled examples and the `demo` command use files from the source checkout. Writing review records and snapshots requires a POSIX filesystem with directory locking.

## Review a Python project

A [project manifest](examples/library/.chartmaker/project.json) lists business questions, rules, and Python sources. Connect a rule to a function, parameter, or test with a comment or an explicit entry in the manifest. Your application can keep running without importing Chartmaker.

```sh
chartmaker map examples/library
chartmaker review examples/library lending.py test_lending.py
chartmaker verify examples/library --mode warn --json
```

The sample starts without a recorded review, so expect `needs_review`. Warning mode returns exit code 0 even when a review is needed. Look at `status` and `gaps`. Only registered definitions are checked. The [warehouse exercise](examples/warehouse/report.md) demonstrates the same defect going undetected before a helper is linked and triggering a warning afterward.

For your own project, adapt the [manifest template](skills/chartmaker-maintain/assets/project.json) and [sample rule](skills/chartmaker-maintain/assets/rule.json). Run `chartmaker init ROOT DRAFT` with the existing project directory and your prepared JSON draft. Follow the [setup guide](docs/guide.zh-CN.md#new-project) to connect sources and tests.

## Compare recorded versions

A project can keep snapshots in version control and export a self-contained reading bundle. Try this comparison without starting a server.

```sh
chartmaker diff examples/streamlit_host/library.json --before A --after C
```

Snapshots describe recorded decisions. Deployment and business approval are tracked separately. To embed the optional read-only viewer, install `python -m pip install '.[streamlit]'` from the checkout and follow the [Streamlit example](examples/streamlit_host/app.py). The host controls access. Keep bundles outside public static directories.

## More resources

- [Rule format](docs/guide.zh-CN.md#rule-schema) and [portable test vectors](examples/library/expected.json)
- [Project maintenance guide](docs/guide.zh-CN.md#project-maintenance) and [optional coding agent skill](skills/chartmaker-maintain/SKILL.md)
- [Contributing and running tests](CONTRIBUTING.md)
- Repository icons in [192 × 192](assets/chartmaker-192.png) and [512 × 512](assets/chartmaker.png)

## License

The original code, documentation, and artwork in this project are dedicated to the public domain under [CC0 1.0 Universal](LICENSE). Third-party dependencies retain their own licenses.
