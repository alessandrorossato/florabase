#!/usr/bin/env python3
"""Deliver one already-reviewed Florabase feature without bypassing GitHub protections."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import feature_batch
from workflow_environment import Repository, WorkflowError

REPOSITORY = "alessandrorossato/florabase"
# rehearse is the non-publishing release pipeline; #207 merged while it failed (WF-09 batch).
REQUIRED_CHECKS = ("quality", "integration", "build", "rehearse")
# GitHub registers rehearse only after these jobs of the same workflow end (one build per platform).
REHEARSAL_STARTED = ("scope", "build (amd64)", "build (arm64)")
BRANCH_PATTERN = re.compile(r"^(feat|fix|docs|ci)/[a-z0-9][a-z0-9._-]*$")
DEFAULT_PR_HEAD_POLL_SECONDS = 2
DEFAULT_PR_HEAD_TIMEOUT_SECONDS = 60
COMPLETED_DELIVERY_QUERY = """
query($owner:String!,$name:String!,$expression:String!){
  repository(owner:$owner,name:$name){
    object(expression:$expression){
      ... on Commit {
        associatedPullRequests(first:100){
          nodes { number headRefName headRefOid baseRefName headRepository { nameWithOwner } }
          pageInfo { hasNextPage }
        }
      }
    }
  }
}
"""


class DeliveryError(Exception):
    pass


@dataclass(frozen=True)
class PullRequest:
    number: int
    node_id: str
    state: str
    head_sha: str
    merge_sha: str | None
    html_url: str
    head_ref: str = ""
    base_ref: str = ""
    head_repo: str = ""
    merged: bool = False
    auto_merge_method: str | None = None


@dataclass(frozen=True)
class Preflight:
    branch: str
    base_sha: str
    delivery_sha: str


class Commands:
    def run(self, *command: str, capture: bool = False) -> str:
        try:
            result = subprocess.run(
                command,
                check=True,
                text=True,
                stdout=subprocess.PIPE if capture else None,
                stderr=None,
            )
        except FileNotFoundError as error:
            label = "GitHub CLI `gh`" if command[0] == "gh" else command[0]
            raise DeliveryError(f"{label} is required but was not found in PATH") from error
        except (OSError, subprocess.CalledProcessError) as error:
            rendered = " ".join(command)
            raise DeliveryError(f"command failed: {rendered}") from error
        return result.stdout.strip() if capture else ""


def fail(message: str, *, blocked: bool = False) -> None:
    print(f"feature-deliver: {message}", file=sys.stderr)
    if blocked:
        print("DELIVERY_BLOCKED", file=sys.stderr)
    raise DeliveryError(message)


class Delivery:
    def __init__(self, commands: Commands, sleep: Any = time.sleep, monotonic: Any = time.monotonic) -> None:
        self.commands = commands
        self.sleep = sleep
        self.monotonic = monotonic
        self.poll_seconds = int(os.environ.get("FEATURE_DELIVER_POLL_SECONDS", "10"))
        self.timeout_seconds = int(os.environ.get("FEATURE_DELIVER_TIMEOUT_SECONDS", "1800"))
        self.startup_timeout_seconds = int(
            os.environ.get("FEATURE_DELIVER_STARTUP_TIMEOUT_SECONDS", "300")
        )
        self.delete_timeout_seconds = int(
            os.environ.get("FEATURE_DELIVER_DELETE_TIMEOUT_SECONDS", "120")
        )
        self.pr_head_poll_seconds = int(
            os.environ.get("FEATURE_DELIVER_PR_HEAD_POLL_SECONDS", str(DEFAULT_PR_HEAD_POLL_SECONDS))
        )
        self.pr_head_timeout_seconds = int(
            os.environ.get("FEATURE_DELIVER_PR_HEAD_TIMEOUT_SECONDS", str(DEFAULT_PR_HEAD_TIMEOUT_SECONDS))
        )
        self.batch: dict[str, Any] | None = None
        self.batch_evidence: dict[str, Any] | None = None

    def git(self, *args: str, capture: bool = False) -> str:
        return self.commands.run("git", *args, capture=capture)

    def gh(self, *args: str, capture: bool = False) -> str:
        return self.commands.run("gh", *args, capture=capture)

    def api(self, endpoint: str, *, method: str = "GET", fields: dict[str, str] | None = None) -> Any:
        command = ["api"]
        if method != "GET":
            command.extend(["-X", method])
        command.append(endpoint)
        for name, value in (fields or {}).items():
            command.extend(["-f", f"{name}={value}"])
        raw = self.gh(*command, capture=True)
        try:
            return json.loads(raw)
        except json.JSONDecodeError as error:
            fail(f"GitHub API returned invalid JSON for {endpoint}: {error}", blocked=True)

    def graphql(self, query: str, fields: dict[str, str]) -> dict[str, Any]:
        command = ["api", "graphql", "-f", f"query={query}"]
        for name, value in fields.items():
            command.extend(["-f", f"{name}={value}"])
        raw = self.gh(*command, capture=True)
        try:
            value = json.loads(raw)
        except json.JSONDecodeError as error:
            fail(f"GitHub GraphQL returned invalid JSON: {error}", blocked=True)
        if not isinstance(value, dict) or value.get("errors"):
            fail("GitHub GraphQL completed-delivery lookup failed", blocked=True)
        return value

    @staticmethod
    def normalize_origin(url: str) -> str:
        value = url.strip()
        value = re.sub(r"^git@github\.com:", "https://github.com/", value)
        value = re.sub(r"^ssh://git@github\.com/", "https://github.com/", value)
        return value.removesuffix("/").removesuffix(".git")

    @staticmethod
    def pr_from(value: dict[str, Any]) -> PullRequest:
        head = value.get("head") or {}
        base = value.get("base") or {}
        head_repo = head.get("repo") or {}
        return PullRequest(
            number=int(value["number"]),
            node_id=str(value["node_id"]),
            state=str(value["state"]).strip().upper(),
            head_sha=str(head.get("sha", "")),
            merge_sha=value.get("merge_commit_sha"),
            html_url=str(value.get("html_url", "")),
            head_ref=str(head.get("ref", "")),
            base_ref=str(base.get("ref", "")),
            head_repo=str(head_repo.get("full_name", "")),
            merged=value.get("merged") is True,
            auto_merge_method=(value.get("auto_merge") or {}).get("merge_method"),
        )

    def require(self, condition: bool, message: str) -> None:
        if not condition:
            fail(message)

    def preflight(self) -> Preflight:
        self.commands.run("git", "--version")
        self.commands.run("gh", "--version")
        branch = self.git("branch", "--show-current", capture=True)
        self.require(bool(branch), "detached HEAD is not supported")
        self.require(branch != "main", "run this command from a feature branch, not main")
        self.require(bool(BRANCH_PATTERN.fullmatch(branch)), "branch must use feat/, fix/, docs/, or ci/")
        self.require(not self.git("status", "--porcelain", capture=True), "working tree is not clean")
        self.commands.run("python3", "./scripts/feature_worktree.py", "require-operator")
        self.git("rev-parse", "--verify", "HEAD^{commit}")
        expected_head = os.environ.get("EXPECTED_HEAD")
        if expected_head:
            self.require(
                bool(re.fullmatch(r"[0-9a-f]{40}", expected_head))
                and self.git("rev-parse", "HEAD", capture=True) == expected_head,
                "HEAD differs from the expected handoff SHA",
            )
        origin = self.git("remote", "get-url", "origin", capture=True)
        self.require(
            self.normalize_origin(origin) == f"https://github.com/{REPOSITORY}",
            "origin is not the expected Florabase GitHub repository",
        )
        try:
            self.gh("auth", "status")
        except DeliveryError:
            fail("GitHub CLI is unauthenticated or authentication failed; run gh auth login")
        self.git("fetch", "origin", "main")
        self.git("show-ref", "--verify", "--quiet", "refs/remotes/origin/main")
        base = self.git("merge-base", "origin/main", "HEAD", capture=True)
        self.commands.run("python3", "./scripts/feature-tree-fingerprint.py", "verify", "--branch", branch, "--base", base)
        self.api(f"repos/{REPOSITORY}")

        remote_ref = f"refs/heads/{branch}"
        remote_sha = self.git("ls-remote", "--heads", "origin", remote_ref, capture=True)
        if remote_sha:
            remote_oid = remote_sha.split()[0]
            self.git("fetch", "origin", f"{remote_ref}:refs/remotes/origin/{branch}")
            self.git("merge-base", "--is-ancestor", remote_oid, "HEAD")
        return Preflight(
            branch=branch,
            base_sha=base,
            delivery_sha=self.git("rev-parse", "HEAD", capture=True),
        )

    def is_ancestor(self, ancestor: str, descendant: str) -> bool:
        try:
            self.git("merge-base", "--is-ancestor", ancestor, descendant)
        except DeliveryError:
            return False
        return True

    def migration_detected(self, base: str, delivery_sha: str) -> bool:
        changed = self.git(
            "diff", "--name-only", f"{base}...{delivery_sha}", "--", "backend/alembic/versions", capture=True
        )
        return any(line.endswith(".py") for line in changed.splitlines())

    def push(self, branch: str, delivery_sha: str) -> None:
        current = self.git("rev-parse", "HEAD", capture=True)
        self.require(current == delivery_sha, "HEAD changed before push; rerun feature-deliver")
        if self.batch:
            self.git("push", "origin", f"{delivery_sha}:refs/heads/{branch}")
        else:
            self.git("push", "--set-upstream", "origin", branch)

    def title_and_body(self, branch: str, delivery_sha: str, migration: bool) -> tuple[str, str]:
        if self.batch:
            return feature_batch.title_body(self.batch, delivery_sha, migration)
        subject = self.git("log", "-1", "--format=%s", delivery_sha, capture=True)
        feature = branch.rsplit("/", 1)[-1].upper()
        title = f"{feature}: {subject}" if re.fullmatch(r"[A-Z]+-\d+", feature) else subject
        body = "\n".join(
            [
                f"Branch: `{branch}`",
                f"Feature SHA: `{delivery_sha}`",
                "Local canonical verification completed before this reviewed commit.",
                f"Migration detected: {'yes' if migration else 'no'}.",
            ]
        )
        return title, body

    def require_batch_protection(self) -> None:
        rules = self.api(f"repos/{REPOSITORY}/rules/branches/main?per_page=100")
        for identifier in sorted(feature_batch.strict_protection(rules)):
            feature_batch.validate_ruleset(
                identifier, self.api(f"repos/{REPOSITORY}/rulesets/{identifier}")
            )

    def correction_pr(self, number: int, branch: str, head: str, migration: bool) -> PullRequest:
        assert self.batch is not None
        prior = self.batch["correction"]["supersedes"]
        current = self.api(f"repos/{REPOSITORY}/pulls/{number}")
        if not isinstance(current, dict):
            fail("cannot read the existing batch PR", blocked=True)
        pr = self.pr_from(current)
        self.validate_pr_target(pr, branch)
        title, body = self.title_and_body(
            branch, self.batch["correction"].get("provenance_head", prior), migration
        )
        if (pr.number != number or pr.head_sha not in (prior, head)
                or pr.auto_merge_method not in (None, "squash")
                or current.get("title") != title or current.get("body") != body):
            fail("existing PR does not match the batch correction and original provenance", blocked=True)
        return pr

    def validate_pr_target(self, pr: PullRequest, branch: str, delivery_sha: str | None = None) -> None:
        if pr.head_ref != branch or pr.base_ref != "main" or pr.head_repo != REPOSITORY:
            fail(f"pull request #{pr.number} does not match {branch} from {REPOSITORY} into main", blocked=True)
        if delivery_sha is not None and pr.head_sha != delivery_sha:
            fail(f"pull request #{pr.number} no longer points at delivery SHA {delivery_sha}", blocked=True)

    def validate_open_pr_target(self, pr: PullRequest, branch: str) -> None:
        self.validate_pr_target(pr, branch)
        if pr.state != "OPEN":
            fail(f"pull request #{pr.number} is not open", blocked=True)

    def is_prior_head(self, head_sha: str, delivery_sha: str) -> bool:
        try:
            self.git("merge-base", "--is-ancestor", head_sha, delivery_sha)
        except DeliveryError:
            return False
        return True

    def wait_for_pr_head(self, pr: PullRequest, branch: str, delivery_sha: str) -> PullRequest:
        self.validate_open_pr_target(pr, branch)
        if pr.head_sha == delivery_sha:
            return pr
        if not self.is_prior_head(pr.head_sha, delivery_sha):
            fail(
                f"pull request #{pr.number} points to unexpected SHA {pr.head_sha}, not delivery SHA {delivery_sha}",
                blocked=True,
            )
        print(f"feature-deliver: waiting for PR #{pr.number} head to update to {delivery_sha}")
        started = self.monotonic()
        while True:
            if self.monotonic() - started >= self.pr_head_timeout_seconds:
                fail(
                    f"timed out waiting for pull request #{pr.number} head to update to delivery SHA {delivery_sha}",
                    blocked=True,
                )
            self.sleep(self.pr_head_poll_seconds)
            current = self.current_pr(pr.number)
            if self.batch and "correction" in self.batch and current.merged:
                self.validate_pr_target(current, branch, delivery_sha)
                return current
            self.validate_open_pr_target(current, branch)
            if current.head_sha == delivery_sha:
                return current
            if not self.is_prior_head(current.head_sha, delivery_sha):
                fail(
                    f"pull request #{pr.number} points to unexpected SHA {current.head_sha}, not delivery SHA {delivery_sha}",
                    blocked=True,
                )

    def find_or_create_pr(self, branch: str, delivery_sha: str, migration: bool) -> PullRequest:
        pulls = self.api(
            f"repos/{REPOSITORY}/pulls?state=open&head=alessandrorossato:{branch}&base=main"
        )
        if not isinstance(pulls, list):
            fail("GitHub returned an invalid pull-request list", blocked=True)
        matching = [
            self.pr_from(value)
            for value in pulls
            if isinstance(value, dict)
            and str(value.get("state", "")).strip().upper() == "OPEN"
            and str((value.get("head") or {}).get("ref", "")) == branch
            and str(((value.get("head") or {}).get("repo") or {}).get("full_name", ""))
            == REPOSITORY
            and str((value.get("base") or {}).get("ref", "")) == "main"
        ]
        if len(matching) > 1:
            fail(f"multiple open pull requests exist for {branch}", blocked=True)
        if matching:
            pr = matching[0]
            self.validate_open_pr_target(pr, branch)
            if self.batch:
                title, body = self.title_and_body(branch, delivery_sha, migration)
                if matching[0].head_sha != delivery_sha:
                    fail("existing batch PR does not point to the exact reviewed head", blocked=True)
                existing = next(value for value in pulls if value.get("number") == pr.number)
                if existing.get("title") != title or existing.get("body") != body:
                    fail("existing batch PR title or provenance body differs", blocked=True)
            return pr
        title, body = self.title_and_body(branch, delivery_sha, migration)
        created = self.api(
            f"repos/{REPOSITORY}/pulls",
            method="POST",
            fields={"title": title, "head": branch, "base": "main", "body": body},
        )
        if not isinstance(created, dict):
            fail("GitHub returned an invalid created pull request", blocked=True)
        pr = self.pr_from(created)
        self.validate_open_pr_target(pr, branch)
        return pr

    def enable_auto_merge(self, pr: PullRequest, delivery_sha: str) -> None:
        mutation = (
            "mutation($id:ID!,$head:GitObjectID!){enablePullRequestAutoMerge(input:"
            "{pullRequestId:$id,mergeMethod:SQUASH,expectedHeadOid:$head})"
            "{pullRequest{number}}}"
        )
        self.gh(
            "api",
            "graphql",
            "-f",
            f"query={mutation}",
            "-f",
            f"id={pr.node_id}",
            "-f",
            f"head={delivery_sha}",
        )

    def current_pr(self, number: int) -> PullRequest:
        value = self.api(f"repos/{REPOSITORY}/pulls/{number}")
        if not isinstance(value, dict):
            fail("GitHub returned an invalid pull request", blocked=True)
        return self.pr_from(value)

    def completed_pr_for_delivery(self, branch: str, delivery_sha: str) -> PullRequest | None:
        owner, name = REPOSITORY.split("/", 1)
        value = self.graphql(
            COMPLETED_DELIVERY_QUERY,
            {"owner": owner, "name": name, "expression": delivery_sha},
        )
        data = value.get("data")
        repository = data.get("repository") if isinstance(data, dict) else None
        if not isinstance(repository, dict):
            fail("GitHub GraphQL returned invalid completed-delivery repository data", blocked=True)
        commit = repository.get("object")
        if commit is None:
            return None
        if not isinstance(commit, dict):
            fail("GitHub GraphQL returned invalid completed-delivery commit data", blocked=True)
        associated = commit.get("associatedPullRequests")
        if not isinstance(associated, dict):
            fail("GitHub GraphQL commit lookup did not return associated pull requests", blocked=True)
        page_info = associated.get("pageInfo")
        if not isinstance(page_info, dict):
            fail("GitHub GraphQL returned invalid associated pull-request pagination", blocked=True)
        if page_info.get("hasNextPage") is True:
            fail("completed-delivery lookup has too many associated pull requests", blocked=True)
        values = associated.get("nodes")
        if not isinstance(values, list):
            fail("GitHub GraphQL returned invalid associated pull-request data", blocked=True)
        if not values:
            return None
        matches = [
            value
            for value in values
            if isinstance(value, dict)
            and str(value.get("headRefName", "")) == branch
            and str(value.get("headRefOid", "")) == delivery_sha
            and str((value.get("headRepository") or {}).get("nameWithOwner", "")) == REPOSITORY
            and str(value.get("baseRefName", "")) == "main"
        ]
        if len(matches) > 1:
            fail(f"multiple pull requests match {branch} at delivery SHA {delivery_sha}", blocked=True)
        if not matches:
            fail(
                f"associated pull requests do not match {branch} at delivery SHA {delivery_sha} into main",
                blocked=True,
            )

        current = self.current_pr(int(matches[0]["number"]))
        self.validate_pr_target(current, branch, delivery_sha)
        if current.state == "MERGED" or current.merged:
            if not current.merge_sha:
                fail(f"merged pull request #{current.number} has no merge SHA", blocked=True)
            return current
        if current.state != "OPEN":
            fail(f"pull request #{current.number} was closed without merging", blocked=True)
        return None

    def check_runs(self, delivery_sha: str) -> dict[str, dict[str, Any]]:
        value = self.api(f"repos/{REPOSITORY}/commits/{delivery_sha}/check-runs?per_page=100")
        runs = value.get("check_runs") if isinstance(value, dict) else None
        if not isinstance(runs, list):
            fail("GitHub returned invalid check-run data", blocked=True)
        return {str(run.get("name")): run for run in runs if isinstance(run, dict)}

    def wait_for_checks(self, pr: PullRequest, branch: str, delivery_sha: str) -> None:
        started = self.monotonic()
        while True:
            current = self.current_pr(pr.number)
            merged = current.state == "MERGED" or current.merged
            if not merged and current.state != "OPEN":
                fail(f"pull request #{pr.number} is unexpectedly {current.state.lower()}", blocked=True)
            self.validate_pr_target(current, branch, delivery_sha)
            checks = self.check_runs(delivery_sha)
            missing = [name for name in REQUIRED_CHECKS if name not in checks]
            elapsed = self.monotonic() - started
            if missing == ["rehearse"] and any(name in checks for name in REHEARSAL_STARTED):
                if elapsed >= self.timeout_seconds:
                    fail("timed out waiting for current-SHA checks: rehearse", blocked=True)
                self.sleep(self.poll_seconds)
                continue
            if missing:
                if elapsed >= self.startup_timeout_seconds:
                    fail(f"Actions did not register current-SHA checks: {', '.join(missing)}", blocked=True)
                self.sleep(self.poll_seconds)
                continue
            running = [name for name in REQUIRED_CHECKS if checks[name].get("status") != "completed"]
            if running:
                if elapsed >= self.timeout_seconds:
                    fail(f"timed out waiting for current-SHA checks: {', '.join(running)}", blocked=True)
                self.sleep(self.poll_seconds)
                continue
            failures = [
                (name, checks[name])
                for name in REQUIRED_CHECKS
                if checks[name].get("conclusion") != "success"
            ]
            if failures:
                details = ", ".join(
                    f"{name} ({run.get('conclusion')}; {run.get('details_url', 'no URL')})"
                    for name, run in failures
                )
                fail(
                    f"current-SHA checks failed for PR #{pr.number}, SHA {delivery_sha}: {details}. "
                    f"Inspect with: gh run list --commit {delivery_sha}",
                    blocked=True,
                )
            return

    def wait_for_merge(self, pr: PullRequest, branch: str, delivery_sha: str) -> PullRequest:
        started = self.monotonic()
        while True:
            current = self.current_pr(pr.number)
            self.validate_pr_target(current, branch, delivery_sha)
            if current.state == "MERGED" or current.merged:
                if not current.merge_sha:
                    fail(f"merged pull request #{pr.number} has no merge SHA", blocked=True)
                return current
            if current.state != "OPEN":
                fail(f"pull request #{pr.number} cannot be auto-merged safely", blocked=True)
            if self.monotonic() - started >= self.timeout_seconds:
                fail(f"timed out waiting for squash auto-merge of PR #{pr.number}", blocked=True)
            self.sleep(self.poll_seconds)

    def confirm_deleted_branch(self, branch: str) -> None:
        started = self.monotonic()
        remote_ref = f"refs/heads/{branch}"
        while self.git("ls-remote", "--heads", "origin", remote_ref, capture=True):
            if self.monotonic() - started >= self.delete_timeout_seconds:
                fail(f"remote feature branch {branch} was not deleted after merge", blocked=True)
            self.sleep(self.poll_seconds)

    def complete_delivery(
        self,
        pr: PullRequest,
        branch: str,
        delivery_sha: str,
        migration: bool,
    ) -> None:
        if not pr.merge_sha:
            fail(f"merged pull request #{pr.number} has no merge SHA", blocked=True)
        self.git("fetch", "origin", "main")
        self.git("merge-base", "--is-ancestor", pr.merge_sha, "origin/main")
        self.confirm_deleted_branch(branch)
        if self.batch:
            assert self.batch_evidence is not None
            feature_batch.record_delivery(
                Repository(Path.cwd()), pr.number, branch, delivery_sha, pr.merge_sha, self.batch_evidence
            )
        print("DELIVERY_COMPLETE")
        print(f"PR: #{pr.number}")
        print(f"Feature SHA: {delivery_sha}")
        print(f"Main SHA: {pr.merge_sha}")
        for name in REQUIRED_CHECKS:
            print(f"{name}: passed")
        print(f"Migration: {'yes' if migration else 'no'}")
        if migration:
            print("Database migration detected.")
            print("After make feature-finish, run: make dev-upgrade")

    def execute(self) -> None:
        preflight = self.preflight()
        if feature_batch.BATCH.fullmatch(preflight.branch):
            repo = Repository(Path.cwd())
            self.batch = feature_batch.load_manifest(repo, preflight.branch, preflight.delivery_sha)
            self.batch_evidence = feature_batch.finalized_receipt(
                repo, preflight.branch, preflight.delivery_sha, self.batch["base"]
            )
        migration = self.migration_detected(preflight.base_sha, preflight.delivery_sha)
        main_is_ancestor = self.is_ancestor("origin/main", preflight.delivery_sha)

        correction_number = os.environ.get("EXPECTED_PR", "")
        existing = None
        if self.batch and "correction" in self.batch:
            self.require(bool(re.fullmatch(r"[1-9][0-9]*", correction_number)),
                         "a batch correction requires EXPECTED_PR for its existing PR")
            existing = self.correction_pr(
                int(correction_number), preflight.branch, preflight.delivery_sha, migration
            )
            completed = existing if existing.merged else None
            if completed:
                self.validate_pr_target(completed, preflight.branch, preflight.delivery_sha)
            else:
                self.validate_open_pr_target(existing, preflight.branch)
        else:
            self.require(not correction_number, "EXPECTED_PR is only supported for a batch correction")
            completed = self.completed_pr_for_delivery(preflight.branch, preflight.delivery_sha)
        if completed:
            self.wait_for_checks(completed, preflight.branch, preflight.delivery_sha)
            self.complete_delivery(
                completed,
                preflight.branch,
                preflight.delivery_sha,
                migration,
            )
            return
        if not main_is_ancestor:
            fail(
                "branch does not contain origin/main and no exact merged delivery could be proven; "
                "rebase or merge deliberately before delivery",
                blocked=True,
            )

        if self.batch:
            self.require(
                self.git("rev-parse", "origin/main", capture=True) == self.batch["base"],
                "main has changed since the batch was verified",
            )
            for item in feature_batch.sources_from(self.batch):
                frozen = {key: value for key, value in item.items() if key not in {"merge", "resolutions"}}
                if frozen != feature_batch.snapshot(repo, self.batch["base"], item):
                    fail(f"source identity changed: {item['branch']}", blocked=True)
            self.require_batch_protection()
            self.title_and_body(preflight.branch, preflight.delivery_sha, migration)
        self.push(preflight.branch, preflight.delivery_sha)
        pr = existing or self.find_or_create_pr(preflight.branch, preflight.delivery_sha, migration)
        pr = self.wait_for_pr_head(pr, preflight.branch, preflight.delivery_sha)
        if existing:
            pr = self.correction_pr(pr.number, preflight.branch, preflight.delivery_sha, migration)
            self.validate_pr_target(pr, preflight.branch, preflight.delivery_sha)
            if not pr.merged:
                self.validate_open_pr_target(pr, preflight.branch)
        if self.batch:
            if not pr.merged:
                self.git("fetch", "origin", "main")
                self.require(
                    self.git("rev-parse", "origin/main", capture=True) == self.batch["base"],
                    "main has changed since the batch was verified",
                )
                self.require_batch_protection()
            if not existing:
                current = self.api(f"repos/{REPOSITORY}/pulls/{pr.number}")
                title, body = self.title_and_body(preflight.branch, preflight.delivery_sha, migration)
                if not isinstance(current, dict) or current.get("title") != title or current.get("body") != body:
                    fail("batch PR title or provenance body changed", blocked=True)
                self.validate_pr_target(self.pr_from(current), preflight.branch, preflight.delivery_sha)
        if not existing or (not pr.merged and not pr.auto_merge_method):
            self.enable_auto_merge(pr, preflight.delivery_sha)
        self.wait_for_checks(pr, preflight.branch, preflight.delivery_sha)
        merged = self.wait_for_merge(pr, preflight.branch, preflight.delivery_sha)
        self.complete_delivery(
            merged,
            preflight.branch,
            preflight.delivery_sha,
            migration,
        )


def main() -> None:
    try:
        Delivery(Commands()).execute()
    except (DeliveryError, WorkflowError, OSError, KeyError, TypeError, ValueError) as error:
        print(f"feature-deliver: {error}", file=sys.stderr)
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
