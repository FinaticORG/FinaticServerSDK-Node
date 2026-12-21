"""Offline contract and execution tests for the actual dependency workflow.

No YAML interpreter is simulated: only the deliberately tiny inert workflow
shape is supported. Any new YAML feature/action/permission fails closed and
requires updating this security contract. The extracted real bash body runs
with an empty environment and offline command sentinels, never a GitHub token.
"""

# Standard-library unittest is intentional: the workflow installs no test dependencies.
# ruff: noqa: PT009, PT027

import json
import os
import re
import subprocess
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
WORKFLOW = Path(
    os.environ.get(
        "WORKFLOW_UNDER_TEST",
        ROOT / ".github/workflows/dependabot-auto-merge.yml",
    )
)
PREFIX = """name: Dependabot auto-merge

on:
  pull_request:

concurrency:
  group: dependabot-auto-merge-@{{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

permissions:
  contents: read

jobs:
  dependabot:
    runs-on: ubuntu-latest
    if: github.actor == 'dependabot[bot]'
    steps:
      - name: Leave merging to the release owner
        run: |
""".replace("@{{", "$" + "{{")
SUFFIX = """
  offline-regressions:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          persist-credentials: false
      - name: Test the inert dependency workflow offline
        run: python3 -m unittest discover -s .github/tests/workflows -p 'test_*.py' -v
"""


def notice_script(source):
    """Fail closed on anything outside the reviewed literal-only workflow."""
    if not source.startswith(PREFIX) or not source.endswith(SUFFIX):
        raise ValueError("Workflow shape/permissions/actions changed")
    body = source[len(PREFIX) : -len(SUFFIX)]
    lines = body.splitlines()
    if not lines or any(
        not re.fullmatch(r"          printf '%s\\n' '[A-Za-z .-]+'", line)
        for line in lines
    ):
        raise ValueError("Notice must contain only literal printf statements")
    return "\n".join(line[10:] for line in lines) + "\n"


def run_offline(script, event, directory):
    """Execute the real bash body with no inherited credentials or network CLI."""
    directory.mkdir()
    event_path = directory / "event.json"
    event_path.write_text(json.dumps(event))
    call_log = directory / "calls.log"
    commands = directory / "bin"
    commands.mkdir()
    for command in ("gh", "curl", "wget", "git"):
        sentinel = commands / command
        sentinel.write_text(
            '#!/bin/sh\nprintf \'%s\\n\' "$0 $*" >> "$CALL_LOG"\n'
        )
        sentinel.chmod(0o755)
    result = subprocess.run(
        [
            "/bin/bash",
            "--noprofile",
            "--norc",
            "-e",
            "-o",
            "pipefail",
            "-c",
            script,
        ],
        cwd=directory,
        env={
            "PATH": str(commands),
            "HOME": str(directory),
            "CALL_LOG": str(call_log),
            "GITHUB_EVENT_PATH": str(event_path),
            "GITHUB_EVENT_NAME": "pull_request",
            "GITHUB_ACTOR": event["actor"],
            "GITHUB_HEAD_SHA": event["pull_request"]["head"]["sha"],
            "PR_URL": event["pull_request"]["html_url"],
            "GH_TOKEN": "offline-sentinel-not-a-credential",
        },
        capture_output=True,
        text=True,
        timeout=10,
        check=True,
    )
    calls = call_log.read_text() if call_log.exists() else ""
    return result.stdout, calls, json.loads(event_path.read_text())


class DependencyWorkflowTests(unittest.TestCase):
    def test_source_is_read_only_and_literal_only(self):
        notice_script(WORKFLOW.read_text())

    def test_real_workflow_in_all_event_states(self):
        script = notice_script(WORKFLOW.read_text())
        fixtures = json.loads((HERE / "fixtures/events.json").read_text())
        self.assertEqual(len(fixtures), 6)
        # Keep scratch on the checkout's disk, not the host RAM-backed /tmp.
        with tempfile.TemporaryDirectory(dir=HERE) as temp:
            for event in fixtures:
                with self.subTest(case=event["name"]):
                    output, calls, unchanged = run_offline(
                        script, event, Path(temp) / event["name"]
                    )
                    self.assertEqual(
                        calls, "", "Workflow attempted an external command"
                    )
                    self.assertEqual(unchanged, event)
                    self.assertIsNone(unchanged["pull_request"]["auto_merge"])
                    self.assertFalse(unchanged["pull_request"]["merged"])
                    self.assertIn(
                        "Automatic dependency merging is disabled.", output
                    )
                    self.assertIn(
                        "The release owner may merge after independent exact-head "
                        "review and green required checks.",
                        output,
                    )

    def test_pre_fix_source_is_rejected_and_merge_sentinel_is_reached(self):
        before = (
            HERE / "fixtures/dependabot-auto-merge.before.yml"
        ).read_text()
        with self.assertRaises(ValueError):
            notice_script(before)
        # Negative control: execute the original command, not a toy decision
        # function, against a synthetic URL and offline gh sentinel only.
        merge_lines = [
            line for line in before.splitlines() if "run: gh " in line
        ]
        self.assertEqual(len(merge_lines), 1)
        script = merge_lines[0].split("run: ", 1)[1]
        self.assertEqual(script, 'gh pr merge --auto --squash "$PR_URL"')
        event = json.loads((HERE / "fixtures/events.json").read_text())[0]
        with tempfile.TemporaryDirectory(dir=HERE) as temp:
            _, calls, _ = run_offline(script, event, Path(temp) / "before")
        self.assertIn(
            "gh pr merge --auto --squash https://example.invalid/", calls
        )

    def test_new_authority_or_execution_surfaces_fail_closed(self):
        source = WORKFLOW.read_text()
        mutations = [
            source.replace("contents: read", "contents: write"),
            source.replace(
                "contents: read", "contents: read\n  pull-requests: write"
            ),
            source.replace(
                "    runs-on: ubuntu-latest",
                "    permissions: write-all\n    runs-on: ubuntu-latest",
                1,
            ),
            source.replace(
                "        run: |",
                "        uses: example/merge@v1\n        run: |",
                1,
            ),
            source.replace(
                "        run: |",
                "        env:\n          GH_TOKEN: unsafe\n        run: |",
                1,
            ),
            source.replace(
                "        run: |",
                "        run: |\n          gh pr merge --auto --squash unsafe",
                1,
            ),
            source.replace(
                "        run: |",
                "        run: |\n          printf '%s\\n' '$(gh pr merge)'",
                1,
            ),
        ]
        for mutation in mutations:
            with self.subTest(mutation=mutations.index(mutation)):
                with self.assertRaises(ValueError):
                    notice_script(mutation)


if __name__ == "__main__":
    unittest.main()
