# pi-telegram-companion

- Do not write comments or docstrings in code files (`//`, `/* */`, `/** */`). Name modules, classes, functions, methods, and variables so their meaning and intent are clear without explanation; prefer a longer, descriptive name over a short, ambiguous one. Put design decisions, trade-offs, and other context that naming cannot express in `doc/development.md`, stating the choice and its reason rather than restating what the code does. Split that document into `doc/development/<section-name>.md` sections only when the user asks; once split, keep every note in `doc/development/` (the matching section file, or a new section file when none fits) instead of `doc/development.md`.
- Do not wrap prose in Markdown paragraphs or list items; keep each paragraph or bullet on one source line.
- Write temporary files, scratch scripts, build artifacts, and command outputs to `./.tmp/` rather than `/tmp`, `/var/tmp`, or OS temp directories; create `./.tmp/` if missing, and prefix commands that spawn system temp files with `TMPDIR="$PWD/.tmp"`.
- By default, verify changes with temporary tests or verification scripts under `./.tmp/` and delete them after use; only add persistent test files when the user asks for them. Test dependencies may be added as needed.
- Add a rule to `AGENTS.md` only when code or tools cannot convey it, and state each rule once.
