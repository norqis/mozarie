"""Output basenames for a batch, in the user's selected catalogue order."""
from .core import ClientError, output_relative_path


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
    counts = {}
    names = {}
    for index, record in enumerate(records, 1):
        original = output_relative_path(record)
        if separate:
            if copy_to_default:
                group = original.parent.as_posix().casefold()
            elif record.source_kind == "filesystem":
                group = record.path.parent.as_posix().casefold()
            else:
                # Browser imports have temporary paths. Only the client knows the actual parent handles.
                group = groups.get(record.image_id) if isinstance(groups, dict) else None
                if type(group) is not int or group < 0:
                    raise ClientError("保存先フォルダーを特定できません。", "input_invalid")
            index = counts[group] = counts.get(group, 0) + 1
        extension = original.suffix if output_format == "original" else f".{output_format}"
        number = str(index).zfill(digits)
        stem = number if numbering["placement"] == "only" else (
            f"{number}_{original.stem}" if numbering["placement"] == "prefix" else f"{original.stem}_{number}")
        names[record.image_id] = f"{stem}{extension}"
    if counts:
        _check_count(max(counts.values()), digits)
    return names
