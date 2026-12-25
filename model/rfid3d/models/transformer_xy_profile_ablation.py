from __future__ import annotations
import numpy as np
from rfid3d.models.transformer_xy import STEPS


def profile_features(sequence, endpoints=False):
    """提取48个时序采样值，可附加相位和RSSI的12个全程统计量。"""
    sequence = np.asarray(sequence)
    if sequence.ndim != 3 or sequence.shape[1] != STEPS or sequence.shape[2] < 5:
        raise ValueError("序列须包含64个等距采样点及RSSI、展开相位和相位变化率")
    rssi, phase, phase_rate = (sequence[..., channel] for channel in (0, 3, 4))
    features = [rssi[:, ::4], phase[:, ::4], phase_rate[:, ::4]]
    if endpoints:
        window_sizes = (1, 2, 4, 8)
        first = np.column_stack([phase[:, :size].mean(1) for size in window_sizes])
        last = np.column_stack([phase[:, -size:].mean(1) for size in window_sizes])
        features.extend(
            [
                last - first,
                last + first - 2 * phase[:, [STEPS // 2]],
                rssi.mean(1),
                rssi.std(1),
                np.ptp(rssi, axis=1),
                rssi[:, -12:].mean(1) - rssi[:, :12].mean(1),
            ]
        )
    return np.column_stack(features)
