# Offline academic API tools

Run from the Maven project root:

```powershell
npm ci --prefix scripts/academic-api --ignore-scripts
npm test --prefix scripts/academic-api
node scripts/academic-api/cli.mjs
node scripts/academic-api/draft-cli.mjs get-semester
```

Put authorized original JavaScript files under `local/academic-js/` (ignored by Git).
The extractor reads local files only, never executes them, and never contacts the school.
No files currently available means zero discoveries; reviewed Java contracts are listed separately.

See `docs/academic-api-toolchain.md` for evidence/status rules, supported syntax, limitations,
read-only Java integrations, manual review requirements, response-sample gates and validation.
Node requirement: ^22.18.0 or >=24.11.0. Dependencies are locked; do not enable install scripts.
