#!/usr/bin/env bash
set -euo pipefail

# Fixtures exercise operator-only finish even when an agent runs the enclosing canonical gate.
unset AGENT_ID KEEP_WORKTREE

readonly repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
readonly feature_start="${repository_root}/scripts/feature-start.sh"
readonly feature_finish="${repository_root}/scripts/feature-finish.sh"
temporary_root="$(mktemp -d)"
trap 'rm -rf "${temporary_root}"' EXIT

fail() {
  printf 'workflow helper tests: %s\n' "$*" >&2
  exit 1
}

assert_attachment_configuration() {
  # Production and integration are generated from scripts/compose_stacks.py (WF-09).
  local compose="${temporary_root}/compose.production.yaml"
  local development="${repository_root}/compose.dev.yaml"
  local integration="${temporary_root}/compose.integration.yaml"
  python3 -c 'import sys; sys.path.insert(0, sys.argv[1]); import compose_stacks; print(compose_stacks.OVERRIDES[sys.argv[2]], end="")' \
    "${repository_root}/scripts" production >"${compose}"
  python3 -c 'import sys; sys.path.insert(0, sys.argv[1]); import compose_stacks; print(compose_stacks.OVERRIDES[sys.argv[2]], end="")' \
    "${repository_root}/scripts" integration >"${integration}"
  local nginx="${repository_root}/frontend/nginx.conf"
  local dockerfile="${repository_root}/backend/Dockerfile"
  local backup="${repository_root}/scripts/backup.sh"
  local restore="${repository_root}/scripts/restore.sh"
  local makefile="${repository_root}/Makefile"

  [[ "$(grep -Fc 'attachment_data:/var/lib/florabase/attachments' "${compose}")" -eq 1 ]] ||
    fail "production attachment volume must be mounted exactly once"
  grep -Fq 'attachment_data:' "${compose}" || fail "production attachment volume is not declared"
  grep -Fq 'FLORABASE_ATTACHMENT_STORAGE_ROOT: /var/lib/florabase/attachments' "${development}" ||
    fail "development attachment storage override is missing"
  grep -Fq 'FLORABASE_ATTACHMENT_STORAGE_ROOT: /tmp/florabase-attachments' "${integration}" ||
    fail "integration attachment storage override is missing"
  grep -Fq 'client_max_body_size 32m;' "${nginx}" || fail "proxy upload ceiling is missing"
  python3 - "${nginx}" <<'PY' || fail "nginx request-id or safe log_format contract failed"
import re, sys
from pathlib import Path

text = Path(sys.argv[1]).read_text(encoding="utf-8")
assert "map $http_x_request_id $florabase_request_id" in text
assert '"~^[A-Za-z0-9._-]{8,64}$" $http_x_request_id;' in text
assert "default $request_id;" in text
assert "add_header_inherit merge;" in text
assert "proxy_hide_header X-Request-ID;" in text
assert "add_header X-Request-ID $florabase_request_id always;" in text
assert text.count("proxy_set_header X-Request-ID $florabase_request_id;") == 2
assert "access_log /dev/stdout florabase_access;" in text
assert "access_log /dev/stdout florabase_auth;" in text
# Static files and API lists are compressed; the credential and CSRF routes never are.
assert text.count("gzip on;") == 2
assert "gzip" not in text.split("location ^~ /api/v1/auth/ {", 1)[1].split("\n    }", 1)[0]

formats = re.findall(r"log_format\s+\S+\s+'([^']+)';", text)
assert len(formats) == 2
forbidden = (
    r"\$request(?![A-Za-z0-9_])",
    r"\$request_uri(?![A-Za-z0-9_])",
    r"\$args(?![A-Za-z0-9_])",
    r"\$http_referer(?![A-Za-z0-9_])",
    r"\$http_cookie(?![A-Za-z0-9_])",
    r"\$http_authorization(?![A-Za-z0-9_])",
)
for fmt in formats:
    assert "$uri" in fmt
    assert "request_id=$florabase_request_id" in fmt
    for pat in forbidden:
        assert re.search(pat, fmt) is None, f"Forbidden variable {pat} in {fmt}"
PY
  grep -Fq -- '--owner=10001 --group=10001 --mode=0700' "${dockerfile}" ||
    fail "attachment directory is not created for the runtime user"
  grep -Fq 'USER florabase' "${dockerfile}" || fail "backend runtime is not non-root"

  grep -Fq 'prod compose -- stop backend' "${backup}" || fail "backup does not quiesce writes"
  grep -Fq 'attachment_artifacts.py verify' "${backup}" || fail "backup does not verify content"
  grep -Fq 'attachment_artifacts.py archive' "${backup}" || fail "backup does not archive content"
  grep -Fq '.attachments.tar' "${backup}" || fail "backup does not create paired artifacts"
  grep -Fq 'ATTACHMENTS_FILE' "${restore}" || fail "restore does not require attachment content"
  grep -Fq 'attachment_artifacts.py restore' "${restore}" || fail "restore does not restore content"
  grep -Fq 'attachment_artifacts.py verify' "${restore}" || fail "restore does not verify content"
  grep -Fq -- '--single-transaction' "${restore}" || fail "restore does not load atomically"
  ! grep -Fq 'dropdb --if-exists --force --username "$POSTGRES_USER" "$POSTGRES_DB"' "${restore}" ||
    fail "restore drops the current database before the backup is loaded"
  grep -Fq 'ATTACHMENTS_FILE' "${makefile}" || fail "Make restore does not pass the content artifact"
}

expect_failure() {
  if "$@" >/dev/null 2>&1; then
    fail "expected failure: $*"
  fi
}

assert_attachment_configuration

database_backup="${temporary_root}/florabase-20260913T120000Z.dump"
mismatched_attachment_backup="${temporary_root}/florabase-20260913T120001Z.attachments.tar"
touch "${database_backup}" "${mismatched_attachment_backup}"
expect_failure env FILE="${database_backup}" ATTACHMENTS_FILE="${mismatched_attachment_backup}" \
  CONFIRM_REPLACE=yes "${repository_root}/scripts/restore.sh"

new_fixture() {
  local name="$1"
  local remote="${temporary_root}/${name}-remote.git"
  local seed="${temporary_root}/${name}-seed"
  local work="${temporary_root}/${name}-work"

  git init --bare --initial-branch=main "${remote}" >/dev/null
  git init --initial-branch=main "${seed}" >/dev/null
  git -C "${seed}" config user.name "Workflow Test"
  git -C "${seed}" config user.email "workflow@example.invalid"
  printf 'base\n' >"${seed}/tracked.txt"
  git -C "${seed}" add tracked.txt
  git -C "${seed}" commit -m base >/dev/null
  git -C "${seed}" remote add origin "${remote}"
  git -C "${seed}" push --set-upstream origin main >/dev/null
  git clone "${remote}" "${work}" >/dev/null 2>&1
  git -C "${work}" config user.name "Workflow Test"
  git -C "${work}" config user.email "workflow@example.invalid"
  printf '%s\n' "${seed}|${work}|${remote}"
}

IFS='|' read -r seed work remote <<<"$(new_fixture start)"
expect_failure env -C "${work}" "${feature_start}"
printf 'dirty\n' >>"${work}/tracked.txt"
expect_failure env -C "${work}" BRANCH=feat/dirty "${feature_start}"
git -C "${work}" restore tracked.txt
printf 'updated\n' >>"${seed}/tracked.txt"
git -C "${seed}" commit -am update >/dev/null
git -C "${seed}" push >/dev/null
env -C "${work}" BRANCH=feat/created "${feature_start}" >/dev/null
[[ "$(git -C "${work}" branch --show-current)" == "feat/created" ]] || fail "branch was not created"
[[ "$(git -C "${work}" show HEAD:tracked.txt)" == $'base\nupdated' ]] || fail "branch did not start from updated main"
git -C "${work}" switch main >/dev/null
expect_failure env -C "${work}" BRANCH=feat/created "${feature_start}"

IFS='|' read -r seed work remote <<<"$(new_fixture divergent)"
printf 'local\n' >>"${work}/tracked.txt"
git -C "${work}" commit -am local >/dev/null
printf 'remote\n' >>"${seed}/tracked.txt"
git -C "${seed}" commit -am remote >/dev/null
git -C "${seed}" push >/dev/null
expect_failure env -C "${work}" BRANCH=feat/divergent "${feature_start}"

IFS='|' read -r seed work remote <<<"$(new_fixture finish)"
expect_failure env -C "${work}" "${feature_finish}"
git -C "${work}" switch -c feat/finish >/dev/null
printf 'feature\n' >"${work}/feature.txt"
git -C "${work}" add feature.txt
git -C "${work}" commit -m feature >/dev/null
feature_oid="$(git -C "${work}" rev-parse HEAD)"
printf 'dirty\n' >>"${work}/feature.txt"
expect_failure env -C "${work}" "${feature_finish}"
git -C "${work}" restore feature.txt

mock_bin="${temporary_root}/bin"
mkdir -p "${mock_bin}"
cat >"${mock_bin}/gh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if [[ "${1:-}" == "auth" && "${2:-}" == "status" ]]; then
  exit "${MOCK_AUTH_EXIT:-0}"
fi
if [[ "${1:-}" == "pr" && "${2:-}" == "view" ]]; then
  printf '%s\n' "${MOCK_PR_STATE:-OPEN}|main|${MOCK_HEAD_REF:-feat/finish}|${MOCK_HEAD_OID:-missing}|${MOCK_MERGE_OID:-missing}"
  exit "${MOCK_PR_EXIT:-0}"
fi
exit 1
EOF
cat >"${mock_bin}/docker" <<'EOF'
#!/usr/bin/env bash
# No resources in these isolated Git fixtures. Never contacts the Docker daemon.
exit 0
EOF
chmod +x "${mock_bin}/gh" "${mock_bin}/docker"

expect_failure env -C "${work}" PATH="${mock_bin}:${PATH}" MOCK_PR_STATE=OPEN \
  MOCK_HEAD_OID="${feature_oid}" "${feature_finish}"
git -C "${work}" show-ref --verify --quiet refs/heads/feat/finish || fail "open PR deleted branch"
expect_failure env -C "${work}" PATH="${mock_bin}:${PATH}" MOCK_PR_EXIT=1 \
  "${feature_finish}"
git -C "${work}" show-ref --verify --quiet refs/heads/feat/finish || fail "unknown PR state deleted branch"

git -C "${work}" push --set-upstream origin feat/finish >/dev/null
git -C "${seed}" fetch origin feat/finish >/dev/null
git -C "${seed}" merge --squash origin/feat/finish >/dev/null
git -C "${seed}" commit -m 'squash feature' >/dev/null
merge_oid="$(git -C "${seed}" rev-parse HEAD)"
git -C "${seed}" push origin main >/dev/null
env -C "${work}" PATH="${mock_bin}:${PATH}" MOCK_PR_STATE=MERGED \
  MOCK_HEAD_OID="${feature_oid}" MOCK_MERGE_OID="${merge_oid}" "${feature_finish}" >/dev/null
[[ "$(git -C "${work}" branch --show-current)" == "main" ]] || fail "finish did not switch to main"
if git -C "${work}" show-ref --verify --quiet refs/heads/feat/finish; then
  fail "verified merged branch was not deleted"
fi
[[ "$(git -C "${work}" rev-parse HEAD)" == "${merge_oid}" ]] || fail "main was not updated"

# Linked worktree finish: primary main/index are never replaced with feature contents.
IFS='|' read -r seed work remote <<<"$(new_fixture linked-finish)"
linked="${temporary_root}/linked feature spaces"
git -C "${work}" worktree add -b feat/finish "${linked}" >/dev/null
printf 'linked feature\n' >"${linked}/feature.txt"
git -C "${linked}" add feature.txt
git -C "${linked}" commit -m 'linked feature' >/dev/null
feature_oid="$(git -C "${linked}" rev-parse HEAD)"
git -C "${linked}" push origin feat/finish >/dev/null
git -C "${seed}" fetch origin feat/finish >/dev/null
git -C "${seed}" merge --squash origin/feat/finish >/dev/null
git -C "${seed}" commit -m 'squash linked feature' >/dev/null
merge_oid="$(git -C "${seed}" rev-parse HEAD)"
git -C "${seed}" push origin main >/dev/null
printf 'operator staged work\n' >>"${work}/tracked.txt"
git -C "${work}" add tracked.txt
expect_failure env -C "${linked}" PATH="${mock_bin}:${PATH}" MOCK_PR_STATE=MERGED \
  MOCK_HEAD_OID="${feature_oid}" MOCK_MERGE_OID="${merge_oid}" "${feature_finish}"
[[ "$(git -C "${work}" branch --show-current)" == "main" ]] || fail "dirty primary branch changed"
git -C "${work}" diff --cached --quiet && fail "primary staged work was lost"
[[ "$(git -C "${linked}" branch --show-current)" == "feat/finish" ]] || fail "failed finish detached feature"
git -C "${work}" restore --staged --worktree tracked.txt
finish_output="$(
  env -C "${linked}" PATH="${mock_bin}:${PATH}" MOCK_PR_STATE=MERGED \
    MOCK_HEAD_OID="${feature_oid}" MOCK_MERGE_OID="${merge_oid}" "${feature_finish}"
)"
[[ "${finish_output##*$'\n'}" == "WORKTREE: RETAINED ${linked} (provider-managed)" ]] ||
  fail "linked finish did not emit expected WORKTREE line: ${finish_output}"
[[ "$(git -C "${work}" branch --show-current)" == "main" ]] || fail "primary did not retain main"
[[ "$(git -C "${work}" rev-parse HEAD)" == "${merge_oid}" ]] || fail "primary main not fast-forwarded"
[[ -z "$(git -C "${work}" status --porcelain)" ]] || fail "primary index/worktree mismatch after finish"
[[ -z "$(git -C "${linked}" branch --show-current)" ]] || fail "linked worktree should be retained detached"
[[ -z "$(git -C "${linked}" status --porcelain)" ]] || fail "linked index/worktree mismatch after finish"
[[ -d "${linked}" ]] || fail "linked worktree removed"
if git -C "${work}" show-ref --verify --quiet refs/heads/feat/finish; then
  fail "linked verified merged branch was not deleted"
fi

grep -Fq 'workflow_environment.py dev upgrade' "${repository_root}/Makefile" || fail "dev-upgrade is not source-aware"

setup_fixture="${temporary_root}/setup"
mkdir "${setup_fixture}"
printf 'example configuration\n' >"${setup_fixture}/.env.example"
chmod 600 "${setup_fixture}/.env.example"
make -s -C "${setup_fixture}" -f "${repository_root}/Makefile" setup
cmp "${setup_fixture}/.env.example" "${setup_fixture}/.env" || fail "setup did not create .env"
[[ "$(stat -c %a "${setup_fixture}/.env")" == 600 ]] || fail "setup widened .env permissions"
printf 'existing configuration\n' >"${setup_fixture}/expected"
cp "${setup_fixture}/expected" "${setup_fixture}/.env"
for invocation in 1 2; do
  make -s -C "${setup_fixture}" -f "${repository_root}/Makefile" setup
  cmp "${setup_fixture}/expected" "${setup_fixture}/.env" || fail "setup changed .env on run ${invocation}"
done
rm "${setup_fixture}/.env"
ln -s absent "${setup_fixture}/.env"
make -s -C "${setup_fixture}" -f "${repository_root}/Makefile" setup
[[ "$(readlink "${setup_fixture}/.env")" == absent && ! -e "${setup_fixture}/absent" ]] ||
  fail "setup changed a dangling .env symlink"

printf 'workflow helper tests: all passed\n'
