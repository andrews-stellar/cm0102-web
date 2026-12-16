---
name: deploy-preview-and-live
description: The beta flow the orchestrator runs: deploy a change to the preview for admins, fix the live site meanwhile, promote on the owner's go. Use for "deploy", "preview", "beta", "--promote", "--from", "promote-guard", "cloud-deploy.sh", "a fix for the live site while the preview runs", "dockerd".
---

# Preview and live deploys

Why a skill and not only `web/deploy/README.md`: the README ("From a cloud session", "Preview") explains each command;
this is the order the orchestrator follows with both sites running different code. It points there, it does not repeat it.

## The flow

1. **A change players will notice** (engine, new screen, saves, sync) is reviewed and merged into main (CLAUDE.md),
   then: `web/deploy/cloud-deploy.sh --preview --admins --build-engine`. On the main site's own release the preview is
   for admins only anyway (the owner's beta); `--admins` says it. A Bosman update is the other use (Club Legends, 24 h):
   skill `bosman-update`. Small fixes and server-only changes go straight to main: `cloud-deploy.sh`.
2. **A fix for the live site while the preview holds unreleased work:** cherry-pick it onto a branch from `deploy/main`
   (the commit the live site runs, not main), review and test it, then `cloud-deploy.sh --from <commit>`. Then merge
   the same fix into main too (merge origin/main, checks, merge), because `--promote` refuses unless the preview's
   commit holds `deploy/main` (`promote-guard.sh`): otherwise the promote would take the fix away. Deploy the preview
   again from main, then promote.
3. **`--promote` only on the owner's go.** It deploys the preview's very image to the live site, no rebuild, and moves
   `deploy/engine` and `deploy/main`. A beta waits for nothing, so the owner's word is the only gate.
4. `--dry-run` works with each; `--stop-preview` withdraws a preview.

## Traps

- **dockerd often fails the first try** in the session (the image build or the push): run the command again before
  looking for a cause.
- **The relay is its own app**, deployed first when the page needs it: skill `online-play`.
- Secrets (`CM_ONLINE_SECRET`, Fly tokens) are set by the owner, never through a session.
- A cloud deploy stops at `engine-guard.sh` when engine files changed: add `--build-engine`.
