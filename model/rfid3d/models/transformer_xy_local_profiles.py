from __future__ import annotations
import numpy as np
MAX_MISSING_STEPS=6
RANGE_SHARE=.50


def spatial_boundaries(xy):
    return np.median(xy,axis=0)

def apply_range_when_observed(state, sequence, geometry, coordinates):
    """存在连续饱和读数缺口时，沿用局部模型坐标。"""
    from rfid3d.models.transformer_xy_adaptive_kernel import predict_range_correction

    gaps = sequence[:, :, 6] >= 0.99
    windows = np.lib.stride_tricks.sliding_window_view(gaps, MAX_MISSING_STEPS, axis=1)
    usable = ~windows.all(axis=-1).any(axis=-1)
    corrected = coordinates.copy()
    if usable.any():
        corrected[usable] = predict_range_correction(
            state, sequence[usable], geometry[usable], coordinates[usable], share=RANGE_SHARE
        )
    return corrected
