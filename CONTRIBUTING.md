# Contributing

## Issues And Beads

Use GitHub issues for external intake that is safe to share in the repository.
Use Beads (`bd`) for durable implementation tracking inside the repo when you
are doing local development. Do not edit `.beads/issues.jsonl` directly.

Never place vulnerability details, secrets, customer data, private project
paths, or private incident notes in public GitHub issues.

## Pull Requests

1. Start from an issue or Beads item when possible.
2. Create a branch from `main`.
3. Use signed commits.
4. Keep history linear and changes focused.
5. Run the relevant tests, linters, and builds, or document why the change is
   docs-only.
6. Include the verification performed in the pull request body.
7. Wait for required checks and Open Source Maintainers review.

## Verification

Run the local gates before opening a pull request:

```bash
npm run lint
npm run typecheck
npm run build
cd server && cargo clippy --release && cargo test --release
```

For release, workflow, filesystem, or security-sensitive changes, also run:

```bash
gitleaks detect --no-git --redact --source .
```

## Release Hygiene

Sweetgrass is a fork and continuation of an upstream MIT project. Keep upstream
attribution in [README.md](README.md), [NOTICE](NOTICE), and [LICENSE](LICENSE)
when changing public packaging or project identity.

### Publish Sweetgrass

1. Confirm that the Membl GitHub App has Actions write access, the npm publishing identity has permission to publish `sweetgrass`, and the native build runners are available. Keep the existing npm credential in GitHub Actions.
2. Have Open Source Maintainers review a PR that explicitly increases the stable `major.minor.patch` version in `npm/package.json`. Only this file sets the release version. Wait for the required checks and squash the PR into protected `main`.
3. Wait for **Deliver** to validate the version against the first parent, check package contents and build the frontend. A change to this manifest without a version increase fails release validation. Use **Release** in Membl while that merge is still the head of `main`.
4. The workflow builds four native binaries, creates a fresh tag at the approved commit and attaches the binaries to the GitHub Release. It checks all four uploads before publishing the unchanged npm package. Confirm that the registry version and matching GitHub Release are available.

If a run stops before tagging, fix the cause and use a fresh Membl request for the same eligible commit. If a tag exists, check the tag, release assets and npm registry with a maintainer before recovery. Never move a published tag or overwrite an existing version.
