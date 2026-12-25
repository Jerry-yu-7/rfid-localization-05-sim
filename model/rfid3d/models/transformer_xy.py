"""从单天线扫描提取相位和读数质量，并预测连续的箱底中心XY。"""

from __future__ import annotations

import numpy as np
import torch
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import least_squares
from torch import nn

STEPS = 64
CHANNELS = 8
FREQUENCY_HZ = 920.625e6


def geometric_summary(progress, phase, quality, duration_s, travel_m, speed_mps):
    """沿扫描进度拟合孔径方向位置及到扫描直线的径向距离。"""
    keep = np.linspace(0, len(progress) - 1, min(len(progress), 112)).astype(int)
    t, observed = progress[keep], phase[keep]
    observed = observed - np.interp(0.5, t, observed)
    weight = np.sqrt(quality[keep])
    phase_per_meter = 4 * np.pi * FREQUENCY_HZ / 299792458
    results = []
    motion_fraction = min(travel_m / speed_mps / duration_s, 1.0)
    for rail_progress in (t, np.clip(t / motion_fraction, 0, 1)):
        rail_position = travel_m * rail_progress
        rail_midpoint = np.interp(0.5, t, rail_position)
        candidates = []
        for sign in (-1, 1):

            def residual(parameters, sign=sign, position=rail_position, midpoint=rail_midpoint):
                x, radius = parameters
                reference = np.hypot(midpoint - x, radius)
                return weight * (
                    sign * phase_per_meter * (np.hypot(position - x, radius) - reference) - observed
                )

            fit = least_squares(
                residual,
                [travel_m / 2, 0.9],
                bounds=([-1.5, 0.10], [3.0, 4.0]),
                loss="soft_l1",
                f_scale=0.20,
                max_nfev=48,
            )
            candidates.append((fit.cost, fit.x))
        results.extend(min(candidates, key=lambda item: item[0])[1])
    return np.asarray(results, dtype=np.float32)


def encode_scan(times, rssi, phase, duration_s, travel_m=0.84, speed_mps=0.02):
    """固定扫描窗口内形成64个时序位置，供仿真训练和推理复用。"""
    valid = np.isfinite(times) & np.isfinite(rssi) & np.isfinite(phase)
    times, first = np.unique(np.asarray(times)[valid], return_index=True)
    if len(times) < 16 or not np.isfinite(duration_s) or duration_s <= 0:
        return None
    p = np.clip(times / duration_s, 0, 1)
    strength = np.asarray(rssi)[valid][first]
    angle = np.asarray(phase)[valid][first]
    grid = np.linspace(0, 1, STEPS)
    raw_unwrapped = np.unwrap(2 * angle) / 2
    raw_unwrapped -= np.interp(0.5, p, raw_unwrapped)
    quality = np.clip(10 ** ((strength - np.quantile(strength, 0.85)) / 20), 0.12, 1)
    strength_grid = gaussian_filter1d(np.interp(grid, p, strength), 0.85)
    unwrapped = gaussian_filter1d(np.interp(grid, p, raw_unwrapped), 0.85)
    unwrapped -= np.interp(0.5, grid, unwrapped)
    phase_rate = np.clip(np.gradient(unwrapped, grid), -95, 95) / 24
    density = np.histogram(p, bins=STEPS, range=(0, 1))[0]
    density = np.clip(density / max(1, np.quantile(density, 0.80)), 0, 1)
    distance = np.min(np.abs(grid[:, None] - p[None]), axis=1) * (STEPS - 1)
    gap = np.clip(distance, 0, 4) / 4
    sequence = np.column_stack(
        (
            strength_grid,
            np.sin(2 * unwrapped),
            np.cos(2 * unwrapped),
            unwrapped,
            phase_rate,
            density,
            gap,
            grid,
        )
    ).astype(np.float32)
    geometry = geometric_summary(p, raw_unwrapped, quality, duration_s, travel_m, speed_mps)
    return sequence, geometry


ABLATIONS = {
    "rfid_transformer": (),
    "without_circular": ("circular",),
    "without_quality": ("quality",),
    "without_geometry": ("geometry",),
    "without_local_conv": ("local",),
}


class RFIDTransformer(nn.Module):
    """局部时序卷积、读数质量注意力与几何摘要共同提供二维定位特征。"""

    def __init__(self, variant="rfid_transformer"):
        super().__init__()
        disabled = ABLATIONS[variant]
        self.circular = "circular" not in disabled
        self.use_quality = "quality" not in disabled
        self.use_geometry = "geometry" not in disabled
        self.local = "local" not in disabled
        self.projection = nn.Linear(CHANNELS, 16)
        if self.local:
            self.conv = nn.Conv1d(16, 16, kernel_size=5, padding=2, groups=16)
        self.patches = nn.AvgPool1d(kernel_size=4, stride=4)
        layer = nn.TransformerEncoderLayer(
            d_model=16,
            nhead=4,
            dim_feedforward=32,
            dropout=0.10,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(layer, num_layers=2, enable_nested_tensor=False)
        self.score = nn.Linear(16, 1)
        if self.use_geometry:
            self.geometry_projection = nn.Sequential(nn.Linear(4, 12), nn.GELU())
        head_size = 28 if self.use_geometry else 16
        self.head = nn.Sequential(
            nn.LayerNorm(head_size),
            nn.Linear(head_size, 24),
            nn.GELU(),
            nn.Dropout(0.1),
            nn.Linear(24, 2),
        )

    def forward(self, sequence, geometry):
        quality = sequence[..., 5].clamp(0, 1) * (1 - sequence[..., 6].clamp(0, 1))
        if not self.circular or not self.use_quality:
            sequence = sequence.clone()
            if not self.circular:
                sequence[..., 1:3] = 0
            if not self.use_quality:
                sequence[..., 5:7] = 0
        embedded = self.projection(sequence)
        if self.local:
            embedded = embedded + self.conv(embedded.transpose(1, 2)).transpose(1, 2)
        tokens = self.encoder(self.patches(embedded.transpose(1, 2)).transpose(1, 2))
        score = self.score(tokens).squeeze(-1)
        if self.use_quality:
            quality = self.patches(quality.unsqueeze(1)).squeeze(1)
            score = score + torch.log(0.15 + 0.85 * quality)
        feature = (tokens * torch.softmax(score, dim=1).unsqueeze(-1)).sum(dim=1)
        if self.use_geometry:
            feature = torch.cat((feature, self.geometry_projection(geometry)), dim=1)
        return self.head(feature)
