<!-- nf-rulegen:scaffold name=ci by=nf-vibe-coding tpl=1 sha=04b2eb30907b274cefda4c58dc938654312fc9af218e73d74c974c8d96ff2648 -->
# CI/CD facts

Project facts about CI/CD, filled by hand: read the repo's CI config and record what it does — no skill scans it. A re-run appends missing sections and never overwrites an edited one.

## Platform
<!-- nf:section platform -->

- Platform: GitHub Actions
- Config: `.github/workflows/ci.yml`

## Deploy triggers
<!-- nf:section deploy-triggers -->

Which push lands where.

- none: every push and pull request runs plugin validation only (the test suite left the tree in 0.14.0, D49).
- GitHub marketplace: `main` is what a new install gets at once. An existing install updates only when `version` in `.claude-plugin/plugin.json` changes, so a version bump on `main` is the release.
- Anthropic directory: a push is not a release there. The directory has refused every version since v0.17.1 because command hooks and script files are accepted only from Verified organizations, and its listing stays on v0.11.0 (Versions tab read 2026-11-18).

## Skip CI
<!-- nf:section skip-ci -->

Which skip string actually works on this platform.

- `[skip ci]`
