#!/usr/bin/env bash
# Deploy from a Claude Code cloud session (web/deploy/README.md, "From a cloud session"): no Mac, no game folder.
#
#   web/deploy/cloud-deploy.sh [--dry-run] [--build-engine] [--from <commit>] [--app cm0102-web] [--site https://cm0102.app]
#   web/deploy/cloud-deploy.sh --preview [--legends|--admins] [--build-engine] [--dry-run]
#                                                         the preview: Club Legends' (an update) or the owner's beta
#   web/deploy/cloud-deploy.sh --promote [--now] [--dry-run]              the preview's image to everyone, no rebuild
#   web/deploy/cloud-deploy.sh --stop-preview                             withdraw the preview without a promote
#
# It takes the game files and both engines from the live site (files.json), so it deploys page and server changes
# only. web/deploy/engine-guard.sh compares origin/main with the branch deploy/engine, the commit the live engines and
# season tables were built from, and stops the deploy when anything that may feed them changed (build the engines on
# the Mac and use release.sh, which moves deploy/engine). The stage still checks every game file against
# tools/clean_files/manifest.tsv. Fly's remote builder needs gRPC, which the cloud proxy does not carry, so the image
# is built here with Docker (--local-only) and pushed to registry.fly.io. Needs the Fly token as network secrets of the
# environment for api.fly.io, api.machines.dev and registry.fly.io (Basic, user x). CM_ENGINE_BASE=<commit> stands in
# for deploy/engine (a dry run before that branch exists).
# --build-engine: when the guard finds engine changes, build both engines and the season tables of origin/main here
# (web/deploy/cloud-engine.sh, the Mac's tools in Docker) instead of stopping; a season table whose bytes did not
# change keeps its live version, so players load only what changed.
# --dry-run stages and builds the image but deploys nothing (and moves no branch).
# A Bosman Edition update (another release in docs/web-port/bosman-base.txt than deploy/engine's, bosman-guard.sh) does
# not go to the main app: --preview deploys origin/main to the preview's app (cm0102-web-preview, preview.cm0102.app),
# pushes the same image to the main app's registry as preview-<commit>, and moves the branch deploy/preview. --promote
# deploys that image to the main app once the preview has run it 24 hours (--now: before), and moves deploy/engine and
# deploy/main. --from <commit>: stage that commit instead of origin/main (a fix of the main site while a preview runs,
# on a branch from deploy/main). Every main deploy moves deploy/main, the commit the main site runs. --promote also
# refuses unless the preview's commit holds deploy/main (promote-guard.sh: a --from fix is not taken away, review C28).
# The preview is for Club Legends and admins when it runs a newer release than the main site (a Bosman update), and for
# admins only when it runs the main site's own release (the owner's beta); --legends or --admins says otherwise
# (CM_PREVIEW_FOR). --promote waits 24 hours for a Bosman update only (promote-wait.sh).
# --stop-preview withdraws a preview with no promote (review C29): CM_PREVIEW_STOPPED=1 on its app, whose server then
# marks its release withdrawn in the bucket (the main site stops offering it; its saves stay held there, to download)
# and sends every visitor to the main site; the branch deploy/preview goes, so nothing can promote it.
set -euo pipefail

main_app=cm0102-web
main_site=https://cm0102.app
preview_app=cm0102-web-preview
preview_site=https://preview.cm0102.app
app=""
site=""
dry=0
build_engine=0
preview=0
promote=0
stop=0
audience=""
now_ok=0
from=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) dry=1 ;;
    --build-engine) build_engine=1 ;;
    --preview) preview=1 ;;
    --promote) promote=1 ;;
    --now) now_ok=1 ;;
    --stop-preview) stop=1 ;;
    --legends) audience=legends ;;
    --admins) audience=admins ;;
    --from) from="${2:?}"; shift ;;
    --app) app="${2:?}"; shift ;;
    --site) site="${2:?}"; shift ;;
    -h|--help) sed -n '2,34p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "cloud-deploy: unknown option $1 (--help)" >&2; exit 2 ;;
  esac
  shift
done

[[ $preview -eq 1 && $promote -eq 1 ]] && { echo "cloud-deploy: --preview or --promote, not both" >&2; exit 2; }
[[ $preview -eq 1 && -n "$from" ]] && { echo "cloud-deploy: the preview deploys origin/main" >&2; exit 2; }
[[ -n "$audience" && $preview -eq 0 ]] && { echo "cloud-deploy: --legends and --admins go with --preview" >&2; exit 2; }
if [[ $preview -eq 1 ]]; then app="${app:-$preview_app}"; site="${site:-$preview_site}"; else app="${app:-$main_app}"; site="${site:-$main_site}"; fi
# The game files and engines come from the main site, which answers everyone (the preview answers Club Legends only).
src="$site"; [[ $preview -eq 1 ]] && src="$main_site"
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="${CM_CLOUD_WORK:-${TMPDIR:-/tmp}/cm0102-cloud-deploy}"
dl="$work/dl"
export FLY_API_TOKEN="${FLY_API_TOKEN:-proxy-injected}"   # the proxy puts the real token in; none is kept here
mkdir -p "$work" "$dl"
cd "$repo"

echo "== Fly's command line"
fly="$(command -v flyctl || command -v fly || true)"
if [[ -z "$fly" ]]; then
  url="$(curl -fsS https://api.fly.io/app/flyctl_releases/linux/x86_64/latest)"
  curl -fsSL "$url" | tar xz -C "$work" flyctl
  fly="$work/flyctl"
fi
"$fly" version | head -1

echo "== Docker"
if ! docker info >/dev/null 2>&1; then
  (dockerd >"$work/dockerd.log" 2>&1 &)
  for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
  docker info >/dev/null 2>&1 || { echo "dockerd did not start: $work/dockerd.log" >&2; exit 1; }
fi
echo proxy-injected | docker login registry.fly.io -u x --password-stdin >/dev/null

# The site check after a deploy: the health check and the page; files.json lists every file and two engines (main), or
# answers a signed-out visitor 403 { preview: true } (the preview).
check_site() { # check_site <site> <main|preview>
  local s="$1" kind="$2" fail=0 code
  for path in /healthz /; do
    code="$(curl -s -o /dev/null -m 30 -w '%{http_code}' "$s$path")"
    echo "$s$path $code"; [[ "$code" == 200 ]] || fail=1
  done
  if [[ "$kind" == preview ]]; then
    code="$(curl -s -o "$work/files-check.json" -m 30 -w '%{http_code}' "$s/files.json")"
    echo "$s/files.json $code (signed out)"
    [[ "$code" == 403 ]] && grep -q '"preview":true' "$work/files-check.json" || fail=1
  else
    curl -fsS "$s/files.json" | python3 -I -c "
import json,sys; d=json.load(sys.stdin)
print('files', len(d['files']), 'missing', len(d['missing']), 'engines', [e['suspend'] for e in d['engines']], 'release', d['release'], 'game', d.get('game'))
sys.exit(1 if d['missing'] or len(d['engines']) < 2 else 0)" || fail=1
  fi
  return $fail
}

if [[ $stop -eq 1 ]]; then
  echo "== withdraw the preview ($preview_app) without a promote"
  # Not a release the main site runs already (it was promoted: its saves are everyone's; review C29). The preview's
  # server refuses it too (preview/main.json); this stops before its app is touched.
  mgame="$(curl -fsS -m 30 "$main_site/files.json" | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("game") or "")')"
  pgame=""
  if git fetch -q origin deploy/preview 2>/dev/null; then
    pgame="$(git show FETCH_HEAD:docs/web-port/bosman-base.txt 2>/dev/null | grep -v '^#' | grep -o -E '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
  fi
  echo "the main site runs ${mgame:-an unknown release}; the preview ${pgame:-an unknown release}"
  if [[ -n "$mgame" && -n "$pgame" ]] && ! python3 -I -c 'import sys; a, b = ([int(x) for x in v.split(".")] for v in sys.argv[1:]); sys.exit(0 if a > b else 1)' "$pgame" "$mgame"; then
    echo "the main site runs $mgame already: the preview's $pgame was promoted, so there is nothing to withdraw" >&2
    echo "  to stop its machine all the same: fly scale count 0 -a $preview_app (nothing is withdrawn, no save is held)" >&2
    exit 1
  fi
  "$fly" secrets set -a "$preview_app" CM_PREVIEW_STOPPED=1      # restarts it: its server withdraws its release
  for _ in $(seq 1 30); do
    loc="$(curl -s -o /dev/null -m 20 -w '%{http_code} %{redirect_url}' "$preview_site/")"
    [[ "$loc" == "302 $main_site/" ]] && break
    sleep 5
  done
  echo "$preview_site/ $loc"
  [[ "$loc" == "302 $main_site/" ]] || { echo "the preview does not send visitors to the main site yet: fly logs -a $preview_app" >&2; exit 1; }
  git push -q origin ":refs/heads/deploy/preview" 2>/dev/null || true
  echo "== the preview is withdrawn: the main site no longer offers it; its saves stay held there, with Download"
  exit 0
fi

if [[ $promote -eq 1 ]]; then
  echo "== promote the preview to everyone ($main_app)"
  git fetch -q origin deploy/preview || { echo "no branch deploy/preview: no preview was deployed" >&2; exit 1; }
  psha="$(git rev-parse FETCH_HEAD)"; short="$(git rev-parse --short=12 "$psha")"
  # The preview must hold what the main site runs (a fix deployed with --from meanwhile): review C28.
  if git fetch -q origin deploy/main 2>/dev/null; then mainsha="$(git rev-parse FETCH_HEAD)"; else mainsha=""; fi
  web/deploy/promote-guard.sh "$mainsha" "$psha"
  # What the preview's machines run: its digest and its build's tag (review C49: a tag names a build, and a redeploy
  # whose fly deploy failed may have moved it; the digest is what Club Legends or the owner played).
  read -r digest tag < <("$repo/web/deploy/preview-image.sh" running "$fly" "$preview_app")
  [[ "$digest" == sha256:* ]] || { echo "what the preview runs is not known (fly image show)" >&2; exit 1; }
  echo "the preview runs $digest ($tag)"
  [[ "$tag" == "preview-$short"* ]] || { echo "the preview runs $tag, not a build of deploy/preview ($short): deploy the preview again" >&2; exit 1; }
  # How long it has run that build: its release (fly releases) of that tag, the latest that completed.
  "$fly" releases -a "$preview_app" --json > "$work/preview-releases.json"
  python3 -I - "$work/preview-releases.json" "$tag" "$now_ok" <<'PY'
import json, sys, datetime
rel, label, now_ok = json.load(open(sys.argv[1])), sys.argv[2], sys.argv[3] == '1'
rel = rel if isinstance(rel, list) else rel.get('releases', [])
def get(r, *names):
    for k, v in r.items():
        if k.lower().replace('_', '') in names: return v
key = lambda r: str(get(r, 'createdat') or '')
mine = [r for r in rel if str(get(r, 'imageref', 'image') or '').endswith(':' + label) and str(get(r, 'status') or 'complete') == 'complete']
if not mine: sys.exit(f'no completed release of the preview runs {label}: deploy the preview again')
first = min(mine, key=key)                          # since when this very build runs (a later release of it: a restart)
at = key(first)
print(f'the preview runs {label} since {at}')
ran = datetime.datetime.now(datetime.timezone.utc) - datetime.datetime.fromisoformat(at.replace('Z', '+00:00'))
print(f'for {ran.total_seconds() / 3600:.1f} hours')
open(sys.argv[1] + '.hours', 'w').write(f'{ran.total_seconds() / 3600:.2f}')
PY
  # The wait: 24 hours for a Bosman update, none for the owner's beta (the main site's own release): promote-wait.sh.
  pgame="$(git show "$psha:docs/web-port/bosman-base.txt" 2>/dev/null | grep -v '^#' | grep -o -E '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
  mgame="$(curl -fsS -m 30 "$main_site/files.json" | python3 -I -c 'import json,sys; print(json.load(sys.stdin).get("game") or "")' || true)"
  web/deploy/promote-wait.sh "$pgame" "$mgame" "$(cat "$work/preview-releases.json.hours")" "$now_ok"
  if [[ $dry -eq 1 ]]; then echo "== dry run: would deploy $digest ($tag) to $main_app"; exit 0; fi
  # That digest under the main app (pulled by digest, checked after the push), and the main app deployed by digest.
  image="$("$repo/web/deploy/preview-image.sh" copy "$preview_app" "$main_app" "$digest" "$tag" | tail -1)"
  mkdir -p "$work/promote" && cd "$work/promote"
  "$fly" config save -a "$main_app" -y >/dev/null      # the main app's own settings
  "$fly" deploy --wg=false -a "$main_app" --image "$image"
  echo "== check the main site"
  check_site "$main_site" main || { echo "== the site check failed" >&2; exit 1; }
  # The main site runs the preview's commit now: its engines, and its page.
  git -C "$repo" push -q origin "$psha:refs/heads/deploy/engine" "$psha:refs/heads/deploy/main"
  echo "== promoted $short to everyone"
  node "$repo/web/deploy/indexnow.mjs" || true     # tell Bing the pages changed; never fails the deploy
  exit 0
fi

echo "== the live site's files and engines ($src)"
curl -fsS "$src/files.json" -o "$work/files.json"
python3 -I - "$work/files.json" "$dl" "$src" <<'EOF'
import json, os, subprocess, sys, urllib.parse, concurrent.futures
files, dl, site = sys.argv[1:]
d = json.load(open(files))
jobs = []
for f in d['files']:
    p = f['path']
    dest = os.path.join(dl, 'build-web/seasons', p[8:]) if p.startswith('Seasons/') else os.path.join(dl, 'game', p)
    jobs.append((f"{site}/game/{urllib.parse.quote(p)}?v={f['v']}", dest, f['size']))
for e in d['engines']:
    folder = 'build-web' if e['base'] == '/engine/' else 'build-web-asyncify'
    for ext in ('js', 'wasm'):
        jobs.append((f"{site}{e['base']}cm0102_recomp.{ext}?v={e['version']}", os.path.join(dl, folder, f'cm0102_recomp.{ext}'),
                     e['bytes'] if ext == 'wasm' else None))
def get(job):
    url, dest, size = job
    if os.path.exists(dest) and size is not None and os.path.getsize(dest) == size: return None
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    r = subprocess.run(['curl', '-fsS', '--compressed', '-m', '600', '-o', dest, url])
    if r.returncode or (size is not None and os.path.getsize(dest) != size): return url
with concurrent.futures.ThreadPoolExecutor(8) as ex:
    bad = [u for u in ex.map(get, jobs) if u]
if bad: sys.exit(f'{len(bad)} downloads failed, first: {bad[0]}')
# The engine's version is its wasm's time (server.mjs): keep it, so players do not load the engine again.
for e in d['engines']:
    folder = os.path.join(dl, 'build-web' if e['base'] == '/engine/' else 'build-web-asyncify')
    ms = int(e['version'], 36); os.utime(os.path.join(folder, 'cm0102_recomp.wasm'), (ms / 1000, ms / 1000))
    open(os.path.join(folder, 'CMakeCache.txt'), 'w').write(f"CM0102_WEB_SUSPEND:STRING={e['suspend']}\n")
# A season table's version is its size and time (server.mjs): keep the live time, so players do not load it again.
for f in d['files']:
    if f['path'].startswith('Seasons/'):
        ms = int(f['v'].split('-')[1], 36); os.utime(os.path.join(dl, 'build-web/seasons', f['path'][8:]), (ms / 1000, ms / 1000))
print(f"{len(d['files'])} game files, engines {', '.join(e['suspend'] + ' ' + e['version'] for e in d['engines'])}")
EOF

echo "== has the engine or a season table changed since the live ones were built?"
git fetch -q origin main
if [[ -n "${CM_ENGINE_BASE:-}" ]]; then base="$(git rev-parse "$CM_ENGINE_BASE")"
elif git fetch -q origin deploy/engine 2>/dev/null; then base="$(git rev-parse FETCH_HEAD)"
else echo "no branch deploy/engine: the commit the live engines were built from is not known (web/deploy/README.md)" >&2; exit 1; fi
if [[ -n "$from" ]]; then git fetch -q origin "$from" 2>/dev/null || true; head="$(git rev-parse --verify "$from^{commit}")"
else head="$(git rev-parse origin/main)"; fi
build="$dl/build-web"; asyncify="$dl/build-web-asyncify"
# --legends only for a newer release than the main site's (preview-audience.sh, review d), before any build.
if [[ $preview -eq 1 ]]; then
  pgame="$(git show "$head:docs/web-port/bosman-base.txt" 2>/dev/null | grep -v '^#' | grep -o -E '[0-9]+\.[0-9]+\.[0-9]+' | head -1 || true)"
  web/deploy/preview-audience.sh "$audience" "$pgame" "$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1])).get("game") or "")' "$work/files.json")"
fi
# A Bosman Edition update goes to the preview first (web/deploy/README.md, Preview).
if [[ $preview -eq 0 && "$app" == "$main_app" ]] && ! web/deploy/bosman-guard.sh "$base" "$head"; then
  echo "or, to put a fix on the main site meanwhile: --from <a commit on a branch from deploy/main>" >&2
  exit 1
fi
if ! web/deploy/engine-guard.sh "$base" "$head"; then
  if [[ $build_engine -eq 0 ]]; then
    echo "build the engines here with --build-engine, or on the Mac and deploy with web/deploy/release.sh" >&2
    exit 1
  fi
  echo "== build the engines of $(git rev-parse --short "$head") (--build-engine)"
  web/deploy/cloud-engine.sh "$head" "$dl/game/cm0102.exe" "$work/built"
  # A copy of the live folders with the new engines in it: $dl stays the live site's, for the next run.
  rm -rf "$work/stage-in"; mkdir -p "$work/stage-in"
  cp -a "$dl/build-web" "$dl/build-web-asyncify" "$work/stage-in/"
  build="$work/stage-in/build-web"; asyncify="$work/stage-in/build-web-asyncify"
  web/deploy/take-built.sh "$work/built" "$work/stage-in"
fi

echo "== stage $(git rev-parse --short "$head")"
wt="$work/main"
git worktree remove --force "$wt" 2>/dev/null || rm -rf "$wt"
git worktree add -q --detach "$wt" "$head"
cd "$wt"
echo "commit $(git log --oneline -1)"
node web/deploy/stage.mjs --game "$dl/game" --build "$build" --asyncify "$asyncify"
cd web/deploy/stage
if [[ $preview -eq 1 ]]; then
  sed -i "s/^app = .*/app = \"$app\"/" fly.toml          # the repository's settings, under the preview's name
else
  "$fly" config save -a "$app" -y >/dev/null      # the live app's own settings
fi
short="$(git -C "$repo" rev-parse --short=12 "$head")"

if [[ $dry -eq 1 ]]; then
  echo "== dry run: build the image only"
  docker build -q -t "registry.fly.io/$app:dry-run" . >/dev/null
  echo "image built; nothing deployed"
  exit 0
fi

echo "== deploy"
if [[ $preview -eq 1 ]]; then
  # A preview withdrawn before (--stop-preview) runs again with this deploy.
  "$fly" secrets unset -a "$app" CM_PREVIEW_STOPPED --stage >/dev/null 2>&1 || true
  # Who it is for (preview.mjs audience): by itself, Club Legends for a Bosman update, admins only for the owner's beta
  # (the main site's release); --legends or --admins says otherwise for this deploy.
  if [[ -n "$audience" ]]; then "$fly" secrets set -a "$app" "CM_PREVIEW_FOR=$audience" --stage >/dev/null
  else "$fly" secrets unset -a "$app" CM_PREVIEW_FOR --stage >/dev/null 2>&1 || true; fi
  # Built here and deployed by its tag (preview-image.sh: `fly deploy --local-only --image-label` left no local tag,
  # 7 December 2026). The copy to the main app's registry comes last, after the check and deploy/preview.
  "$repo/web/deploy/preview-image.sh" deploy "$fly" "$app" "preview-$short-$(date -u +%Y%m%dT%H%M%S)"
else
  "$fly" deploy --local-only --wg=false -a "$app"
fi

echo "== check the live site"
fail=0
check_site "$site" "$([[ $preview -eq 1 ]] && echo preview || echo main)" || fail=1
"$fly" status -a "$app" | grep -E '^\s*app ' || true
[[ $fail -eq 0 ]] || { echo "== the site check failed" >&2; exit 1; }
if [[ $preview -eq 1 ]]; then
  # The preview runs $head; --promote takes its image to everyone.
  git -C "$repo" push -q origin "$head:refs/heads/deploy/preview"
  echo "== the preview runs $short at $site"
  # No copy to the main app's registry here: --promote copies the digest the preview's machines run then (review C49).
  echo "== then, when it may go to everyone: web/deploy/cloud-deploy.sh --promote"
  exit 0
fi
# The engines and season tables now live are those of $head (unchanged by it, or built from it with --build-engine).
git -C "$repo" push -q origin "$head:refs/heads/deploy/engine" "$head:refs/heads/deploy/main"
echo "== deployed $short"
node "$repo/web/deploy/indexnow.mjs" || true     # tell Bing the pages changed; never fails the deploy
