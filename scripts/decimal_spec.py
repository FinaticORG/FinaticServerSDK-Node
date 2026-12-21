#!/usr/bin/env python3
"""COV15-04: type every decimal field as a string before code generation.

usage: decimal_spec.py <in.json> <out.json>

The field names come from the DECIMAL_FIELDS block of src/core/decimal.ts (shared with the runtime parser, so the
generated types and the lossless parse can never disagree). A property with that name whose type is `number`
(directly or as an anyOf member) becomes `string`; an anyOf that already offers a decimal string pattern simply
loses its `number` member. The committed spec/curated files are not changed; only the generator input is.
"""
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent


def names() -> set[str]:
    src = (ROOT / "src/core/decimal.ts").read_text()
    block = src.split("// DECIMAL_FIELDS:begin", 1)[1].split("// DECIMAL_FIELDS:end", 1)[0]
    return {n.replace("_", "").lower() for n in re.findall(r"'([A-Za-z0-9_]+)'", block)}


def fix(prop: dict) -> None:
    for key in ("anyOf", "oneOf"):
        if key in prop:
            members = prop[key]
            has_string = any(m.get("type") == "string" and "format" not in m for m in members)
            if has_string:
                prop[key] = [m for m in members if m.get("type") != "number"]
            else:
                for m in members:
                    if m.get("type") == "number":
                        convert(m)
    if prop.get("type") == "number":
        convert(prop)


def convert(node: dict) -> None:
    for k in ("minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"):
        node.pop(k, None)
    node["type"] = "string"
    node["format"] = "decimal"


def main() -> None:
    wanted = names()
    spec = json.loads(pathlib.Path(sys.argv[1]).read_text())
    for schema in spec.get("components", {}).get("schemas", {}).values():
        for name, prop in (schema.get("properties") or {}).items():
            if name.replace("_", "").lower() in wanted and isinstance(prop, dict):
                fix(prop)
    pathlib.Path(sys.argv[2]).write_text(json.dumps(spec, indent=2, sort_keys=True) + "\n")


if __name__ == "__main__":
    main()
