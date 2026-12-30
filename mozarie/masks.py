"""Mask composition helpers used by preview and file save paths."""

from __future__ import annotations

import numpy as np
import cv2


def mask_bounds(foreground: np.ndarray) -> tuple[int, int, int, int] | None:
    """Return half-open bounds of a boolean mask without per-pixel coordinates."""
    rows = np.flatnonzero(np.any(foreground, axis=1))
    if not rows.size:
        return None
    columns = np.flatnonzero(np.any(foreground, axis=0))
    return int(columns[0]), int(rows[0]), int(columns[-1]) + 1, int(rows[-1]) + 1


def union_mask(target: np.ndarray | None, mask: np.ndarray) -> np.ndarray:
    """Add non-zero mask pixels to an existing or newly allocated uint8 union."""
    if target is None:
        target = np.zeros(mask.shape, dtype=np.uint8)
    np.maximum(target, np.asarray(mask > 0, dtype=np.uint8) * 255, out=target)
    return target


def expand_mask(mask: np.ndarray, expand_px: int) -> np.ndarray:
    """Expand a binary candidate mask in source-image pixels."""
    limit = int(np.ceil(np.hypot(mask.shape[0] - 1, mask.shape[1] - 1)))
    if isinstance(expand_px, bool) or not isinstance(expand_px, int) or expand_px < 0 or expand_px > limit:
        raise ValueError("candidate expand pixels are invalid")
    binary = np.empty(mask.shape, dtype=np.uint8)
    np.greater(mask, 0, out=binary)
    binary *= 255
    if expand_px == 0:
        return binary
    x, y, width, height = cv2.boundingRect(binary)
    if not width:
        return binary
    # No source pixel can be farther than the image diagonal from a foreground
    # pixel. Avoid even the distance-map allocation once the result is known.
    if expand_px == limit:
        binary.fill(255)
        return binary
    # Pixels outside the foreground bounds plus one radius stay zero.
    region = binary[max(0, y - expand_px):y + height + expand_px,
                    max(0, x - expand_px):x + width + expand_px]
    # Small radii retain the exact OpenCV ellipse users already have.  A large
    # structuring-element matrix grows quadratically, though, so switch to a
    # per-pixel distance transform before allocating an enormous kernel.
    if expand_px <= 128:
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (expand_px * 2 + 1, expand_px * 2 + 1))
        cv2.dilate(region, kernel, dst=region)
    else:
        distance = cv2.distanceTransform(255 - region, cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
        np.less_equal(distance, expand_px, out=region)
        region *= 255
    return binary


def compose_masks(
    shape: tuple[int, int],
    apply_masks: list[np.ndarray],
    exclude_masks: list[np.ndarray],
    manual_add: np.ndarray | None = None,
    manual_exclude: np.ndarray | None = None,
    forced_exclude_masks: list[np.ndarray] | None = None,
    manual_exclude_forced: bool = True,
    exclusion_erase: np.ndarray | None = None,
) -> np.ndarray:
    """Compose automatic masks, allowing explicit removal of exclusion pixels."""

    result = np.zeros(shape, dtype=np.uint8)
    for mask in apply_masks:
        if mask.shape != shape:
            raise ValueError("apply mask dimensions do not match the source image")
        union_mask(result, mask)
    exclusions = None
    for mask in exclude_masks:
        if mask.shape != shape:
            raise ValueError("exclude mask dimensions do not match the source image")
        exclusions = union_mask(exclusions, mask)
    if manual_exclude is not None:
        if manual_exclude.shape != shape:
            raise ValueError("manual exclude mask dimensions do not match the source image")
        exclusions = union_mask(exclusions, manual_exclude)
    if exclusion_erase is not None:
        if exclusion_erase.shape != shape:
            raise ValueError("exclusion erase mask dimensions do not match the source image")
        if exclusions is not None:
            exclusions[np.asarray(exclusion_erase) > 0] = 0
    if exclusions is not None:
        result[exclusions > 0] = 0
    if manual_add is not None:
        if manual_add.shape != shape:
            raise ValueError("manual add mask dimensions do not match the source image")
        union_mask(result, manual_add)
    forced_exclusions = None
    for mask in forced_exclude_masks or []:
        if mask.shape != shape:
            raise ValueError("forced exclude mask dimensions do not match the source image")
        forced_exclusions = union_mask(forced_exclusions, mask)
    if manual_exclude is not None and manual_exclude_forced:
        forced_exclusions = union_mask(forced_exclusions, manual_exclude)
    if forced_exclusions is not None:
        if exclusion_erase is not None:
            forced_exclusions[np.asarray(exclusion_erase) > 0] = 0
        result[forced_exclusions > 0] = 0
    return result
