# 08 — Git, branches and identity

## Remotes

| Remote | Repo | Notes |
|---|---|---|
| `origin` | `Vishesh-Gudz/open-seo` | **Public** GitHub fork of upstream; forks of public repos can't be made private. Lives under the author's company account — transfer it (see [07-OPEN-ITEMS.md](07-OPEN-ITEMS.md) §2). |
| `upstream` | `every-app/open-seo` | The open-source project. |

## Branches that matter

| Branch | Commit | What it is |
|---|---|---|
| `feat/merchant-dataforseo-credential` | deployed base + `d64bcd3` + this handover | **The work.** The merchant-credential feature and this `Handover/` folder. Pushed to `origin`. |
| `checkpoint/deployed-2026-09-21` | `3632f408` | **Exactly what is deployed.** Upstream commit from 3 Sep 2026, deployed 21 Sep. Roll back to this. Pushed to `origin`. |
| `main` (local) | `3632f408` | Same commit as the checkpoint; tracks `upstream/main`. |

Things that look important but aren't ours:

- **`origin/main` is not what is deployed.** At some point it was synced
  with upstream and sits 54 commits ahead of the deployed base. Don't deploy it
  on the assumption that it's production.
- `origin/audit-fk-indexes`, `origin/claude/mcp-tool-text-parity`,
  `origin/codex/greptile-review-rules`, `origin/docs/cloudflare-access-mcp-dcr`,
  `origin/dosu/doc-update-123` came along from upstream when the fork was made.
  None are ours.

GitHub shows `main` by default, so **this handover folder is only visible on
the `feat/merchant-dataforseo-credential` branch**. Switch to that branch, or
set it as the fork's default branch.

## Commit identity

- `d64bcd3` was originally committed locally as `62bd7b3` under the author's
  personal git identity by mistake. Before this push it was re-authored to the
  company identity. The code is identical, the original date is kept, and a
  `Co-Authored-By` trailer was dropped. The merged ERP PR #19 description
  still says `62bd7b3`; treat the two SHAs as the same change.
- This repo's local `git config user.name/email` on the author's machine was the
  personal identity. Whoever continues should set their own:
  ```bash
  git config user.name  "<you>"
  git config user.email "<you>@gudz.in"
  ```

## The ERP side, for reference

- PR: `laxya-gudz/delivery-erp` #19 "Feat/mcp readonly tools", **squash-merged**
  as `c43144ea`. Every file it changed was checked byte-identical in the
  squash commit before the feature branch was deleted.
- The ERP fork's feature branch `feat/mcp-readonly-tools` was deleted after merge,
  and the ERP fork's `main` was synced to upstream.

## Syncing with upstream later

```bash
git fetch upstream
git log --oneline checkpoint/deployed-2026-09-21..upstream/main | wc -l   # how far behind
git checkout -b feat/merchant-credential-v2 upstream/main
git cherry-pick d64bcd3     # two conflicts expected — see 04-MERCHANT-CREDENTIALS.md
```

To dry-run a port without touching any files:
```bash
git merge-tree --write-tree --name-only --merge-base=3632f408 upstream/main d64bcd3
```
