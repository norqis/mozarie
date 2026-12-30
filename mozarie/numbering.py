"""Output basenames for a batch, in the user's selected catalogue order."""
import os
from pathlib import Path
import re

from .core import ClientError, output_relative_path


def _mixed_parents(records, numbering):
    parents = numbering.get("directoryParents", {})
    probes = numbering.get("directoryProbes", {})
    if not isinstance(parents, dict) or not isinstance(probes, dict):
        raise ClientError("連番の設定が正しくありません。", "input_invalid")
    if not parents and not probes:
        return {}, set()

    native = {record.path.parent for record in records if record.source_kind == "filesystem"}
    keys = {parent.as_posix().casefold() for parent in native}
    matched = {}
    for group, value in parents.items():
        if not isinstance(value, str) or not Path(value).is_absolute():
            raise ClientError("保存先フォルダーを特定できません。", "input_invalid")
        key = Path(os.path.normpath(value)).as_posix().casefold()
        if key in keys:
            matched[group] = key

    # Probe only selected native parents. Never open a path supplied by the browser.
    markers = {}
    for group, probe in probes.items():
        if (not isinstance(probe, dict) or not isinstance(probe.get("name"), str)
                or not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
                                    str(probe.get("id")))):
            raise ClientError("保存先フォルダーを特定できません。", "input_invalid")
        markers.setdefault(probe["name"].casefold(), {})[f".mozarie-{probe['id']}"] = group
    for parent in native:
        candidates = markers.get(parent.name.casefold())
        if not candidates:
            continue
        if len(candidates) == 1:
            marker, group = next(iter(candidates.items()))
            found = [group] if (parent / marker).is_dir() else []
        else:
            with os.scandir(parent) as entries:
                found = [candidates[e.name] for e in entries if e.name in candidates and e.is_dir()]
        for group in found:
            if group in matched:
                raise ClientError("保存先フォルダーを特定できません。", "output_name_conflict")
            matched[group] = parent.as_posix().casefold()
    sources = {(r.path.parent.as_posix().casefold(), r.path.name.casefold())
               for r in records if r.source_kind == "filesystem"} if matched else set()
    return matched, sources


def _check_count(count, digits):
    if count >= 100000:
        raise ClientError("連番で保存できる枚数を超えています。", "numbering_limit", {"count": count})
    if count >= 10 ** digits:
        raise ClientError("指定桁数では保存できません。", "numbering_overflow",
                          {"count": count, "digits": digits, "required": len(str(count))})


def numbered_filenames(records, numbering, output_format="original", *, copy_to_default=False, preserve=True):
    if numbering is None:
        return {}
    if (not isinstance(numbering, dict) or type(numbering.get("digits")) is not int
            or numbering["digits"] not in range(2, 6)
            or not isinstance(numbering.get("perDirectory", False), bool)
            or numbering.get("placement") not in {"only", "prefix", "suffix"}):
        raise ClientError("連番の設定が正しくありません。", "input_invalid")
    digits = numbering["digits"]
    separate = numbering.get("perDirectory", False) and (not copy_to_default or preserve)
    if not separate:
        _check_count(len(records), digits)
    groups = numbering.get("directoryGroups", {})
    matched, sources = ({}, set()) if copy_to_default else _mixed_parents(records, numbering)
    counts = {}
    names = {}
    for index, record in enumerate(records, 1):
        original = output_relative_path(record)
        if separate or matched:
            if copy_to_default:
                group = original.parent.as_posix().casefold()
            elif record.source_kind == "filesystem":
                group = record.path.parent.as_posix().casefold()
            else:
                group = groups.get(record.image_id) if isinstance(groups, dict) else None
                if type(group) is not int or group < 0:
                    raise ClientError("保存先フォルダーを特定できません。", "input_invalid")
                group = matched.get(str(group), group)
                if sources and (group, Path(record.relative_path).name.casefold()) in sources:
                    raise ClientError("同じ元画像が複数の保存対象に含まれています。", "output_name_conflict")
        if separate:
            index = counts[group] = counts.get(group, 0) + 1
        extension = original.suffix if output_format == "original" else f".{output_format}"
        number = str(index).zfill(digits)
        stem = number if numbering["placement"] == "only" else (
            f"{number}_{original.stem}" if numbering["placement"] == "prefix" else f"{original.stem}_{number}")
        names[record.image_id] = f"{stem}{extension}"
    if counts:
        _check_count(max(counts.values()), digits)
    return names
