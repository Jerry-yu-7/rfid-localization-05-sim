from __future__ import annotations
import numpy as np
from dataclasses import asdict,dataclass
from scipy.linalg import solve
from scipy.spatial.distance import cdist
from sklearn.preprocessing import StandardScaler


@dataclass(frozen=True)
class KernelConfiguration:
    features: str
    scales: tuple[float, ...]
    bandwidth: float = 1.0
    alpha: float = 0.25
    additive: float = 0.0
    linear: float = 0.0
    position_exponent: float = 1.0


def _range_blocks(sequence, geometry):
    rssi = sequence[..., 0].astype(float)
    phase = sequence[..., 3].astype(float)
    radial = geometry[:, [1, 3]].mean(1)
    amplitude = np.column_stack(
        (rssi.mean(1), np.quantile(rssi, 0.9, axis=1), rssi.std(1), np.ptp(rssi, axis=1))
    )
    edge = phase[:, -8:].mean(1) - phase[:, :8].mean(1)
    bow = phase[:, -8:].mean(1) + phase[:, :8].mean(1) - 2 * phase[:, 28:36].mean(1)
    progress = np.linspace(0, 1, sequence.shape[1])
    peak_weights = np.exp((rssi - rssi.max(1, keepdims=True)) / 4)
    peak = peak_weights @ progress / peak_weights.sum(1)
    return amplitude, radial, edge, bow, peak


def _range_features(sequence, geometry, feature_name):
    amplitude, radial, edge, bow, peak = _range_blocks(sequence, geometry)
    block = (amplitude, radial) if feature_name == "range" else (amplitude, radial, edge, bow, peak)
    return (np.column_stack(block),)


def _kernels_from_views(first, second, scales, bandwidth, additive, linear):
    weights = np.asarray(scales, dtype=float)
    weights /= weights.sum()
    keys = [(x, y, weight) for x, y, weight in zip(first, second, weights, strict=True) if weight]
    distance = np.zeros((len(first[0]), len(second[0])))
    separate = np.zeros_like(distance)
    linear_kernel = np.zeros_like(distance)
    for x, y, weight in keys:
        part = cdist(x, y, metric="sqeuclidean") / (x.shape[1] * bandwidth)
        distance += weight * part
        if additive:
            separate += weight * (np.exp(-part) + np.exp(-0.15 * part))
        if linear:
            linear_kernel += weight * (x @ y.T) / x.shape[1]
    combined = np.exp(-distance) + np.exp(-0.15 * distance)
    return (1 - additive) * combined + additive * separate + linear * linear_kernel


def _weight_positions(xy, exponent):
    _, rows, counts = np.unique(xy, axis=0, return_inverse=True, return_counts=True)
    frequency = counts[rows].astype(float)
    penalty = frequency**exponent
    return penalty / penalty.mean()


def _project_views(blocks, scalers):
    return tuple(scaler.transform(block) for block, scaler in zip(blocks, scalers, strict=True))


def _fit_blocks(blocks, xy, config):
    scalers = tuple(StandardScaler().fit(block) for block in blocks)
    standardized = _project_views(blocks, scalers)
    return _fit_standardized(standardized, xy, config, scalers)


def _fit_standardized(blocks, xy, config, scalers):
    kernel = _kernels_from_views(
        blocks, blocks, config.scales, config.bandwidth, config.additive, config.linear
    )
    penalty = _weight_positions(xy, config.position_exponent)
    center = np.average(xy, axis=0, weights=1 / penalty)
    kernel[np.diag_indices_from(kernel)] += config.alpha * penalty
    coefficients = solve(kernel, xy - center, assume_a="pos")
    return {
        "config": asdict(config),
        "scalers": scalers,
        "blocks": blocks,
        "center": center,
        "coefficients": coefficients,
    }


def _predict_standardized(state, blocks):
    config = KernelConfiguration(**state["config"])
    kernel = _kernels_from_views(
        blocks, state["blocks"], config.scales, config.bandwidth, config.additive, config.linear
    )
    return kernel @ state["coefficients"] + state["center"]


def fit_range_correction(sequence, geometry, xy, *, expanded=True, bandwidth=3.0, alpha=0.02):
    """用 RSSI 分布和相位几何拟合 Y，按训练 XY 位置等权。"""
    feature_name = "range_shape" if expanded else "range"
    config = KernelConfiguration(feature_name, (1,), bandwidth=bandwidth, alpha=alpha)
    state = _fit_blocks(_range_features(sequence, geometry, feature_name), xy, config)
    state["center"] = state["center"][1:]
    state["coefficients"] = state["coefficients"][:, 1:]
    return state


def predict_range_correction(state, sequence, geometry, coarse_xy, *, share):
    """只融合 Y 坐标，X 坐标直接沿用输入预测。"""
    if not 0 <= share <= 1:
        raise ValueError("Y 融合权重须介于 0 和 1")
    values = _range_features(sequence, geometry, state["config"]["features"])
    corrected = np.array(coarse_xy, dtype=float, copy=True)
    y = _predict_standardized(state, _project_views(values, state["scalers"]))[:, 0]
    corrected[:, 1] = (1 - share) * corrected[:, 1] + share * y
    return corrected
