#!/usr/bin/env python3
"""Run local pre-push/pre-PR checks, stopping at the first failure.

The command gates mirror the build and test steps in
``.github/workflows/ci.yml``. Local whitespace and repository-hygiene checks run
before them. Formatting is checked, never fixed.

Requires Python 3.9+, Git, Node 24+, pnpm 12+, Cargo and Rust 1.92+. JavaScript
dependencies must already be installed with ``pnpm install``; the script disables
pnpm's automatic pre-run install so checks stay read-only.

Usage:
    python3 scripts/do-prechecks.py            # everything
    python3 scripts/do-prechecks.py --fast     # skip tests and the web build
    python3 scripts/do-prechecks.py --list     # show the gate sequence
    python3 scripts/do-prechecks.py --audit    # also run pnpm and cargo audit (network)

Exit codes: 0 all selected gates passed, 1 a gate failed, 2 prechecks could not
start, 130 interrupted.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Sequence

ROOT = Path(__file__).resolve().parents[1]
REQUIRED_TOOLS = ("git", "node", "pnpm", "cargo", "rustc")
MIN_NODE = (24, 0)
MIN_PNPM = (12, 0)
MIN_RUST = (1, 92)
MIN_PYTHON = (3, 9)

REQUIRED_IGNORE_PATTERNS = (
    "node_modules/",
    "dist/",
    ".vite/",
    "src-tauri/target/",
    "src-tauri/gen/",
    ".env",
    ".env.*",
    "__pycache__/",
    "*.pyc",
    "*.log",
    ".DS_Store",
)
REQUIRED_FILES = (
    "package.json",
    "pnpm-lock.yaml",
    "src-tauri/Cargo.toml",
    "src-tauri/Cargo.lock",
    "src-tauri/tauri.conf.json",
    "CHANGELOG.md",
)
CALVER = re.compile(
    r"^(?P<year>(?:19|20)\d{2})\.(?P<month>0[1-9]|1[0-2])\.(?P<micro>\d+)$"
)
ALTERNATE_LOCKFILES = ("package-lock.json", "yarn.lock", "bun.lock", "bun.lockb")
SKIP_DIR_NAMES = {".git", "node_modules", "__pycache__", ".venv", "venv", "dist", ".vite", "coverage"}
SKIP_DIR_PATHS = ("src-tauri/target", "src-tauri/gen")
TEXT_SUFFIXES = {
    ".md", ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".json", ".yml", ".yaml",
    ".toml", ".rs", ".css", ".html", ".svg", ".sh", ".txt", ".lock",
}
TEXT_NAMES = {".gitignore", "LICENSE"}


@dataclass(frozen=True)
class Check:
    """One named gate in the fail-fast sequence."""

    name: str
    gate: str


def checks_for(*, fast: bool = False, audit: bool = False) -> list[Check]:
    """Order quick source checks before the slower builds and test suites."""
    checks = [
        Check("Working tree whitespace", "diff"),
        Check("Staged whitespace", "staged"),
        Check("Repository hygiene", "repo"),
    ]
    if audit:
        checks.append(Check("Frontend dependency audit", "audit"))
        checks.append(Check("Rust dependency audit", "rust-audit"))
    checks += [
        Check("Frontend typecheck", "web-typecheck"),
        Check("Frontend linter", "web-lint"),
        Check("Rust formatting", "rust-fmt"),
    ]
    if not fast:
        checks += [
            Check("Frontend unit tests", "web-tests"),
            Check("Web production build", "web-build"),
        ]
    checks.append(Check("Rust clippy", "rust-clippy"))
    if not fast:
        checks.append(Check("Rust unit tests", "rust-tests"))
    return checks


# ---------------------------------------------------------------------------
# Command helpers
# ---------------------------------------------------------------------------

def _command_for_execution(argv: Sequence[str]) -> Sequence[str] | str:
    """Resolve command shims; Windows .cmd/.bat shims need cmd.exe."""
    executable = shutil.which(argv[0]) or argv[0]
    if os.name == "nt" and Path(executable).suffix.lower() in {".cmd", ".bat"}:
        return subprocess.list2cmdline([str(executable), *argv[1:]])
    return [str(executable), *argv[1:]]


def cargo_audit_gate() -> int:
    if shutil.which("cargo-audit") is None:
        print(
            "cargo-audit is not installed; run `cargo install cargo-audit --locked`",
            file=sys.stderr,
        )
        return 1
    return run_command(("cargo", "audit", "--file", "src-tauri/Cargo.lock"))


def run_command(argv: Sequence[str], cwd: Path = ROOT) -> int:
    """Run a gate command, streaming its output."""
    print(f"$ {shlex.join(argv)}", flush=True)
    command = _command_for_execution(argv)
    try:
        if isinstance(command, str):
            return subprocess.run(command, cwd=cwd, shell=True, check=False).returncode
        return subprocess.run(command, cwd=cwd, shell=False, check=False).returncode
    except OSError as error:
        print(f"Could not run {argv[0]}: {error}", file=sys.stderr)
        return 2


def capture_command(argv: Sequence[str]) -> subprocess.CompletedProcess[str]:
    """Run a short inspection command and capture its output."""
    command = _command_for_execution(argv)
    try:
        if isinstance(command, str):
            return subprocess.run(
                command, cwd=ROOT, shell=True, text=True, capture_output=True, check=False
            )
        return subprocess.run(
            command, cwd=ROOT, text=True, capture_output=True, check=False
        )
    except OSError as error:
        raise RuntimeError(f"Could not run {argv[0]}: {error}") from None


def pnpm_command(*args: str) -> tuple[str, ...]:
    """Build a pnpm command that does not auto-install before running."""
    return ("pnpm", "--config.verify-deps-before-run=false", *args)


def parse_major_minor(text: str, tool: str) -> tuple[int, int]:
    match = re.search(r"(\d+)\.(\d+)", text)
    if not match:
        raise RuntimeError(f"Could not parse the {tool} version from {text!r}")
    return int(match.group(1)), int(match.group(2))


def validate_environment() -> None:
    """Fail loudly instead of silently skipping a gate."""
    if sys.version_info < MIN_PYTHON:
        raise RuntimeError(
            f"Python {sys.version_info.major}.{sys.version_info.minor} is too old; "
            f"Python {MIN_PYTHON[0]}.{MIN_PYTHON[1]}+ is required."
        )

    missing = [tool for tool in REQUIRED_TOOLS if shutil.which(tool) is None]
    if missing:
        raise RuntimeError(
            "Required tools missing from PATH: " + ", ".join(missing)
            + ". Install Git, Node 24+, pnpm 12+ and Rust 1.92+ and retry."
        )

    node = capture_command(("node", "-p", "process.versions.node")).stdout.strip()
    node_version = parse_major_minor(node, "Node")
    if node_version < MIN_NODE:
        raise RuntimeError(
            f"Node {node} is too old; MeloJam requires Node {MIN_NODE[0]}+ "
            f"(CI uses Node {MIN_NODE[0]})."
        )

    pnpm = capture_command(("pnpm", "--version")).stdout.strip()
    pnpm_version = parse_major_minor(pnpm, "pnpm")
    if pnpm_version < MIN_PNPM:
        raise RuntimeError(
            f"pnpm {pnpm} is too old; MeloJam requires pnpm {MIN_PNPM[0]}+."
        )

    rustc = capture_command(("rustc", "--version")).stdout.strip()
    rust_version = parse_major_minor(rustc, "rustc")
    if rust_version < MIN_RUST:
        raise RuntimeError(
            f"{rustc.splitlines()[0]} is too old; src-tauri/Cargo.toml requires "
            f"Rust {MIN_RUST[0]}.{MIN_RUST[1]}+."
        )

    for relative in ("package.json", "src-tauri/Cargo.toml", "src-tauri/tauri.conf.json"):
        if not (ROOT / relative).is_file():
            raise RuntimeError(
                f"This does not look like a complete MeloJam checkout: {relative} is missing."
            )

    if not (ROOT / "node_modules").is_dir():
        raise RuntimeError(
            "JavaScript dependencies are not installed. Run: pnpm install"
        )


# ---------------------------------------------------------------------------
# Repository hygiene
# ---------------------------------------------------------------------------

def is_skipped(relative: Path) -> bool:
    if any(part in SKIP_DIR_NAMES for part in relative.parts):
        return True
    posix = relative.as_posix()
    return any(posix == path or posix.startswith(path + "/") for path in SKIP_DIR_PATHS)


def text_files() -> Iterable[Path]:
    for dirpath, dirnames, filenames in os.walk(ROOT):
        directory = Path(dirpath)
        dirnames[:] = [
            name for name in dirnames if not is_skipped((directory / name).relative_to(ROOT))
        ]
        for filename in filenames:
            path = directory / filename
            if is_skipped(path.relative_to(ROOT)):
                continue
            if path.suffix.lower() in TEXT_SUFFIXES or filename in TEXT_NAMES:
                yield path


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def check_required_files(problems: list[str]) -> None:
    for relative in REQUIRED_FILES:
        if not (ROOT / relative).is_file():
            problems.append(f"missing required file {relative}")


def check_conflict_markers(problems: list[str]) -> None:
    """Detect Git conflict markers without flagging Markdown heading rules."""
    for path in text_files():
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        except OSError as error:
            problems.append(f"could not read {path.relative_to(ROOT)}: {error}")
            continue
        in_conflict = False
        for number, line in enumerate(text.splitlines(), start=1):
            if line.startswith("<<<<<<<"):
                in_conflict = True
                problems.append(f"merge-conflict marker at {path.relative_to(ROOT)}:{number}")
            elif in_conflict and line.startswith("|||||||"):
                problems.append(f"merge-conflict marker at {path.relative_to(ROOT)}:{number}")
            elif in_conflict and line.rstrip() == "=======":
                problems.append(f"merge-conflict marker at {path.relative_to(ROOT)}:{number}")
            elif line.startswith(">>>>>>>"):
                in_conflict = False
                problems.append(f"merge-conflict marker at {path.relative_to(ROOT)}:{number}")


def check_gitignore(problems: list[str]) -> None:
    path = ROOT / ".gitignore"
    if not path.is_file():
        problems.append(".gitignore is missing")
        return
    lines = {
        line.strip()
        for line in path.read_text(encoding="utf-8").splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    }
    for pattern in REQUIRED_IGNORE_PATTERNS:
        if pattern not in lines:
            problems.append(f".gitignore is missing {pattern!r}")


def check_ignored_files_not_tracked(problems: list[str]) -> None:
    result = capture_command(
        ("git", "ls-files", "--ignored", "--exclude-standard", "--cached")
    )
    if result.returncode:
        problems.append(
            "could not inspect tracked-but-ignored files: "
            + (result.stderr.strip() or f"git exited {result.returncode}")
        )
        return
    for relative in result.stdout.splitlines():
        if relative.strip():
            problems.append(f"tracked file is ignored by .gitignore: {relative.strip()}")


def check_package_manager(problems: list[str]) -> None:
    package_path = ROOT / "package.json"
    if not package_path.is_file():
        return
    try:
        package = read_json(package_path)
    except ValueError as error:
        problems.append(f"package.json is not valid JSON: {error}")
        return

    manager = package.get("packageManager")
    if not isinstance(manager, str) or not manager.startswith("pnpm@"):
        problems.append("package.json must pin pnpm in its packageManager field")

    scripts = package.get("scripts", {})
    if isinstance(scripts, dict):
        for name, command in scripts.items():
            if isinstance(command, str) and re.search(r"\b(npm|yarn)\b", command):
                problems.append(f"package.json script {name!r} uses npm or yarn; use pnpm")

    for lockfile in ALTERNATE_LOCKFILES:
        if (ROOT / lockfile).exists():
            problems.append(f"{lockfile} conflicts with pnpm-lock.yaml")


def check_manifest_versions(problems: list[str]) -> None:
    package_path = ROOT / "package.json"
    cargo_path = ROOT / "src-tauri" / "Cargo.toml"
    tauri_path = ROOT / "src-tauri" / "tauri.conf.json"
    try:
        package_version = read_json(package_path).get("version")
        tauri_version = read_json(tauri_path).get("version")
        cargo_text = cargo_path.read_text(encoding="utf-8")
    except (OSError, ValueError) as error:
        problems.append(f"could not read package versions: {error}")
        return

    package_block = re.search(r"(?ms)^\[package\]\s*$(.*?)(?=^\[|\Z)", cargo_text)
    cargo_version = None
    if package_block:
        version = re.search(r'(?m)^version\s*=\s*"([^"]+)"', package_block.group(1))
        if version:
            cargo_version = version.group(1)

    versions = {
        "package.json": package_version,
        "src-tauri/Cargo.toml": cargo_version,
        "src-tauri/tauri.conf.json": tauri_version,
    }
    if any(not isinstance(version, str) or not version for version in versions.values()):
        missing = ", ".join(name for name, version in versions.items() if not version)
        problems.append(f"could not read the version from {missing}")
        return
    if len(set(versions.values())) != 1:
        details = ", ".join(f"{name}={version}" for name, version in versions.items())
        problems.append(f"manifest versions disagree: {details}")
        return
    version = next(iter(versions.values()))
    if not CALVER.fullmatch(version):
        problems.append(
            f"application version {version!r} is not CalVer YYYY.MM.MICRO"
        )


def check_changelog(problems: list[str]) -> None:
    path = ROOT / "CHANGELOG.md"
    if not path.is_file():
        return
    try:
        changelog = path.read_text(encoding="utf-8")
    except OSError as error:
        problems.append(f"could not read CHANGELOG.md: {error}")
        return
    if not re.search(r"^##\s+\[Unreleased\]\s*$", changelog, re.MULTILINE):
        problems.append("CHANGELOG.md has no '## [Unreleased]' section")
    try:
        version = read_json(ROOT / "package.json").get("version")
    except (OSError, ValueError):
        return
    if isinstance(version, str) and version and not re.search(
        rf"^##\s+\[{re.escape(version)}\]", changelog, re.MULTILINE
    ):
        problems.append(f"CHANGELOG.md has no section for the current version {version}")


def repo_gate() -> int:
    problems: list[str] = []
    check_required_files(problems)
    check_conflict_markers(problems)
    check_gitignore(problems)
    check_ignored_files_not_tracked(problems)
    check_package_manager(problems)
    check_manifest_versions(problems)
    check_changelog(problems)

    if problems:
        print("Repository checks failed:", file=sys.stderr)
        for problem in problems:
            print(f"  - {problem}", file=sys.stderr)
        return 1
    print("Repository checks passed.")
    return 0


# ---------------------------------------------------------------------------
# Gate map and runner
# ---------------------------------------------------------------------------

GATES: dict[str, Callable[[], int]] = {
    "diff": lambda: run_command(("git", "diff", "--check")),
    "staged": lambda: run_command(("git", "diff", "--cached", "--check")),
    "repo": repo_gate,
    "audit": lambda: run_command(pnpm_command("audit", "--audit-level", "low")),
    "rust-audit": cargo_audit_gate,
    "web-typecheck": lambda: run_command(pnpm_command("typecheck")),
    "web-lint": lambda: run_command(pnpm_command("lint")),
    "web-tests": lambda: run_command(pnpm_command("test:web")),
    "web-build": lambda: run_command(pnpm_command("build")),
    "rust-fmt": lambda: run_command(
        ("node", "scripts/cargo.mjs", "fmt", "--manifest-path", "src-tauri/Cargo.toml", "--check")
    ),
    "rust-clippy": lambda: run_command(
        (
            "node", "scripts/cargo.mjs", "clippy",
            "--manifest-path", "src-tauri/Cargo.toml",
            "--all-targets", "--", "-D", "warnings",
        )
    ),
    "rust-tests": lambda: run_command(
        ("node", "scripts/cargo.mjs", "test", "--manifest-path", "src-tauri/Cargo.toml")
    ),
}


def run_checks(checks: Sequence[Check]) -> int:
    """Stream gate output and report timings, failure and unrun gates."""
    results: list[tuple[str, float]] = []
    for index, check in enumerate(checks):
        print(f"\n[{index + 1}/{len(checks)}] {check.name}", flush=True)
        started = time.monotonic()
        try:
            code = GATES[check.gate]()
        except RuntimeError as error:
            print(f"FAIL: {check.name}: {error}", file=sys.stderr)
            return 2
        elapsed = time.monotonic() - started
        if code:
            print(
                f"FAIL: {check.name} (exit {code}, {elapsed:.1f}s).",
                file=sys.stderr,
            )
            remaining = [item.name for item in checks[index + 1:]]
            if remaining:
                print("Not run: " + ", ".join(remaining), file=sys.stderr)
            return code if code > 0 else 128 - code
        results.append((check.name, elapsed))
        print(f"PASS: {check.name} ({elapsed:.1f}s)", flush=True)

    print("\nPrecheck results:", flush=True)
    for name, elapsed in results:
        print(f"  PASS  {name}: {elapsed:.1f}s", flush=True)
    print(
        f"All {len(results)} selected prechecks passed "
        f"in {sum(elapsed for _, elapsed in results):.1f}s.",
        flush=True,
    )
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument(
        "--fast",
        action="store_true",
        help="skip the frontend tests, web production build and Rust tests",
    )
    parser.add_argument(
        "--audit",
        action="store_true",
        help="also run pnpm audit and cargo audit (requires network)",
    )
    parser.add_argument("--list", action="store_true", help="list the gate sequence and exit")
    args = parser.parse_args(argv)

    checks = checks_for(fast=args.fast, audit=args.audit)
    if args.list:
        for index, check in enumerate(checks, start=1):
            print(f"{index}. {check.name}")
        return 0

    try:
        validate_environment()
        print(
            "MeloJam prechecks: " + ", ".join(check.name for check in checks) + ".\n"
            "Checks stop at the first failure; formatting is checked, not fixed.",
            flush=True,
        )
        return run_checks(checks)
    except RuntimeError as error:
        print(f"Cannot run prechecks: {error}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print("\nPrechecks interrupted.", file=sys.stderr)
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
