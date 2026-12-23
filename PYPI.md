# Chartmaker · 海图师

See which decisions change when you edit a business rule.

Chartmaker evaluates ordered JSON rules, traces the branches taken for each input, and compares decisions across versions. It generates decision tables, Mermaid flowcharts and comparison reports for use in code reviews and business rule reviews.

## Get started

Use Python 3.10 or later on macOS or Linux. The core uses only the Python standard library.

```sh
python -m pip install chartmaker
chartmaker --version
chartmaker demo
```

The bundled demo uses a fictional library's borrowing policy. Reordering the membership and collection restrictions changes the decision for one of four input combinations. The report shows the affected input and both decision paths. CLI messages and generated reports are currently in Chinese.

## Work with your own JSON rules

```sh
chartmaker check rule.json
chartmaker show rule.json
chartmaker eval rule.json '{"collection":"reference","member":"premium"}'
chartmaker compare rule-v1.json rule-v2.json --json
```

- Validate structured rules and evaluate them without executing arbitrary expressions.
- Trace which condition matched and which result was returned.
- Compare versions with exhaustive coverage of small finite input domains or boundary sampling for larger numeric domains. Each comparison reports its coverage.
- Link rules to Python source definitions and tests, identify changes for review, and record snapshots of decisions. Writing review records and snapshots requires POSIX directory operations and file locking.

## Embed a rule explorer

The package includes a static HTML, CSS and JavaScript reader that can be embedded in an existing application. Optional adapters are available for Streamlit and FastAPI.

```sh
python -m pip install 'chartmaker[streamlit]'
python -m pip install 'chartmaker[fastapi]'
```

FastAPI hosts supply their own ASGI server. The host application controls authorization and access to the project's recorded snapshots.

## Resources

- [中文使用指南](https://github.com/xiaomao361/chartmaker/blob/main/docs/guide.zh-CN.md)
- [Example rules and report](https://github.com/xiaomao361/chartmaker/tree/main/examples/library)
- [Reader integration contract](https://github.com/xiaomao361/chartmaker/blob/main/docs/reader-protocol.zh-CN.md)
- [Source code and issue tracker](https://github.com/xiaomao361/chartmaker)

The original code, documentation and artwork are dedicated to the public domain under [CC0 1.0 Universal](https://github.com/xiaomao361/chartmaker/blob/main/LICENSE). Third-party dependencies retain their own licenses.
