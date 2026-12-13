"""The size rules of backend/docs/CODING_STYLE.md section 7, enforced (QUAL-010, QUAL-011).

Functions under 20 lines and classes under 200, counted over ``src/``. A
function is measured from its first statement after the docstring to its last,
so documentation never counts against it; a class from ``class`` to its end.
pylint's ``max-statements`` counts statements, which lets a long expression
through; this counts lines, which is what the rule says.
"""

import ast
from pathlib import Path

import pytest

SOURCE_ROOT = Path(__file__).resolve().parents[1] / "src"
MAX_FUNCTION_LINES = 20
MAX_CLASS_LINES = 200


def _sources() -> list[Path]:
    return sorted(SOURCE_ROOT.rglob("*.py"))


def _body_lines(node: ast.FunctionDef | ast.AsyncFunctionDef) -> int:
    """Lines from the first statement after any docstring to the end of the function."""
    body = node.body
    first = body[0]
    if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant):
        if isinstance(first.value.value, str):
            body = body[1:]
    if not body:
        return 0
    end = body[-1].end_lineno or body[-1].lineno
    return end - body[0].lineno + 1


def _oversized(path: Path) -> list[str]:
    """Every function and class in one file that breaks its limit."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    found = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if (lines := _body_lines(node)) > MAX_FUNCTION_LINES:
                found.append(f"{path.name}:{node.lineno} {node.name}() is {lines} lines")
        elif isinstance(node, ast.ClassDef):
            lines = (node.end_lineno or node.lineno) - node.lineno + 1
            if lines > MAX_CLASS_LINES:
                found.append(f"{path.name}:{node.lineno} class {node.name} is {lines} lines")
    return found


@pytest.mark.parametrize("path", _sources(), ids=lambda path: str(path.relative_to(SOURCE_ROOT)))
def test_functions_and_classes_stay_within_the_limits(path: Path) -> None:
    assert _oversized(path) == []


def test_the_check_sees_the_source_tree() -> None:
    assert len(_sources()) > 40
