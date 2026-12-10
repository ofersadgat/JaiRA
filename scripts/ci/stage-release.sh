#!/usr/bin/env bash
# Stage the framework's `release` command in <dir> (`release stage`): the framework at the commit this
# checkout's siblings.json pins, fetched beside it and removed again, with this app's
# scripts/release folder (its release.config.mjs and own scripts) in <dir>/app. A release job then
# runs `node <dir>/bin/release.mjs …`, and may check out an older commit to build (whose own pin may
# predate the command) and still run this one.
#
#   bash scripts/ci/stage-release.sh <dir>     run in the app's checkout
#
# The framework is private: GitLab CI's job token (this project is on the framework's job-token
# allowlist), else GITLAB_CREDENTIALS (user:token, the mistlabs group's read-only deploy token: GitHub's
# secret).
set -euo pipefail
dir="${1:?usage: bash scripts/ci/stage-release.sh <dir>}"
framework=../mist-weaver-framework
if [ -n "${CI_JOB_TOKEN:-}" ]; then
  auth="gitlab-ci-token:${CI_JOB_TOKEN}@"
elif [ -n "${GITLAB_CREDENTIALS:-}" ]; then
  auth="${GITLAB_CREDENTIALS}@"
else
  echo "stage-release: no credential for the framework (CI_JOB_TOKEN or GITLAB_CREDENTIALS)" >&2
  exit 1
fi
rm -rf "$framework" "$dir"
git clone --quiet --depth 1 "https://${auth}gitlab.com/mistlabs/mist-weaver-framework.git" "$framework"
node "$framework/packages/repo-tools/bin/siblings.mjs" clone --only mist-weaver-framework --no-install
node "$framework/packages/release/bin/release.mjs" stage "$dir"
rm -rf "$framework"
