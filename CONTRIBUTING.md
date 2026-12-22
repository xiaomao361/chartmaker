# Contributing to Chartmaker

Bug reports, examples, documentation improvements, and code changes are welcome. You can write in English or Chinese.

## Report a problem

Open a [GitHub issue](https://github.com/xiaomao361/chartmaker/issues) with the command, Python version, operating system, and a minimal example. For a rule comparison, include the input, the expected outcome, and the observed branch or result. Use invented data and remove internal paths, credentials, and personal information.

If the report involves a vulnerability, avoid posting sensitive details or exploit material in public. Use GitHub private vulnerability reporting if the repository offers it. Otherwise, request a private contact channel without disclosing the details.

## Run the tests

Use Python 3.10+ on a POSIX system. Run these commands from the repository root. The core suite needs no third-party dependencies.

```sh
python3 -m unittest discover -v
python3 -m unittest discover -s examples/library -v
python3 -m unittest discover -s examples/warehouse -v
```

The last two commands exercise the example applications independently. If a change affects generated reports or example history, check reproducibility too.

```sh
python3 -m chartmaker demo | cmp - examples/library/report.md
python3 -m examples.build_library | cmp - examples/streamlit_host/library.json
python3 -m examples.rehearse_warehouse | cmp - examples/warehouse/results.json
```

Review any differences before replacing an expected result. The [library vectors](examples/library/expected.json) and [warehouse cases](examples/warehouse/cases.json) specify the behavior that implementations should agree on.

For reader or packaging changes, use a fresh virtual environment and follow the [installed-package checks](docs/guide.zh-CN.md#installed-test). These checks run a temporary server on the loopback interface.

## Send a pull request

1. Create a branch from `main`. Keep each change focused on a single problem.
2. Add a regression test for a bug. For changes to rule evaluation, include the selected branch and the outcome. For comparisons, test both sides of the relevant boundary.
3. Update examples and documentation when the user-facing behavior changes. Keep sample projects self-contained.
4. Describe the problem, the behavior before and after, and which tests you ran. Note anything you could not verify.

Please contribute only work you have the right to share under the project's [CC0 1.0 dedication](LICENSE). Identify any third-party material and its terms before including it.
