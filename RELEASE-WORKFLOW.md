# Release Workflow

How work gets from a feature PR to a verified, released build. The repo has one maintainer, who owns every step. The steps exist so a release is checked, not so it changes hands.

## Steps

| Step                                                         | Prereq                                                                                                |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| 1. Open the PR                                               | Work complete, `npm test` green locally                                                               |
| 2. Self-review and test on a real wishlist                   | `ci` check green on the PR                                                                            |
| 3. Merge to `main`                                           | Step 2 done                                                                                           |
| 4. Cut a GitHub release (tag + zip from `npm run build:zip`) | Merge complete; version bumped per [docs/VERSIONING.md](docs/VERSIONING.md) and `CHANGELOG.md` rolled |
| 5. Verify the release build                                  | Release asset published                                                                               |
| 6. Install dry-run                                           | Release verified                                                                                      |

### Step 2: self-review

Read the full diff on GitHub, not in the editor. Load the branch unpacked in Chrome and scan a real `amazon.com` wishlist. Fixtures don't catch Amazon DOM drift; a live scan does.

### Step 5: verify the release build

Don't compare hashes of the outer zip. It embeds file mtimes, so it never reproduces bit for bit. Compare the contents:

```bash
V=$(mktemp -d)
git worktree add --detach "$V/src" vX.Y.Z
(cd "$V/src" && npm run build:zip)
gh release download vX.Y.Z -D "$V/published" -p '*.zip'
unzip -q "$V"/src/dist/*.zip -d "$V/built"
unzip -q "$V"/published/*.zip -d "$V/released"
diff -rq "$V/built" "$V/released" && echo identical
git worktree remove --force "$V/src"
rm -rf "$V"
```

Every file must be identical. If any differ, the published asset drifted from source: pull the release and re-cut it.

### Step 6: install dry-run

Follow [INSTALLATION.md](INSTALLATION.md) word for word with the published zip, as a non-developer would. Fix the guide in the same release if any step is wrong.

## When steps can be skipped

These are the only sanctioned shortcuts. Call out any other deviation in the PR description.

**Hotfixes.** For an urgent fix, the live-wishlist test in step 2 may follow the merge instead of preceding it. Steps 4 to 6 still apply if a release is cut.

**Non-release PRs.** A PR that doesn't produce a user-facing release (internal refactors, infra-only changes, experiments) skips steps 4 to 6.

**Doc-only and CI-only PRs.** Changes confined to Markdown, comments, or CI workflow files skip the live test in step 2 and steps 4 to 6. The `ci` check must still pass. CI runs on every PR to `main`, so the required check always arrives.

## History

This workflow was first written for a team of agent roles (author, QA, release cutter, release verifier, product owner) under tickets FIS-61 and FIS-62. It was collapsed to a single maintainer on 2026-12-25, keeping the same steps and skip-paths.
