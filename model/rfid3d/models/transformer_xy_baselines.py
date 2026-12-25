"""同一份扫描序列上的二维定位网络对照。"""

import math

import torch
from torch import nn
from torch.nn import functional


def sinusoidal_positions(steps, width):
    """生成相位时序论文使用的正弦和余弦位置编码。"""
    position = torch.arange(steps, dtype=torch.float32).unsqueeze(1)
    inverse_scale = torch.exp(torch.arange(0, width, 2) * (-math.log(10000) / width))
    encoding = torch.empty(1, steps, width)
    encoding[0, :, 0::2] = torch.sin(position * inverse_scale)
    encoding[0, :, 1::2] = torch.cos(position * inverse_scale)
    return encoding


def encoder(width, heads, depth):
    """统一对照网络的注意力层和前馈层实现。"""
    layer = nn.TransformerEncoderLayer(
        d_model=width,
        nhead=heads,
        dim_feedforward=width * 2,
        dropout=0.1,
        batch_first=True,
    )
    return nn.TransformerEncoder(layer, num_layers=depth)


class SequenceTransformer(nn.Module):
    """逐读数编码的标准 Transformer 及相位和时间论文结构改编。"""

    def __init__(self, channels, steps, *, wang_style):
        super().__init__()
        width = 32
        self.wang_style = wang_style
        self.project = nn.Linear(2 if wang_style else channels, width)
        self.register_buffer("position", sinusoidal_positions(steps, width))
        self.encoder = encoder(width, heads=4, depth=4 if wang_style else 2)
        if wang_style:
            self.regressor = nn.Sequential(
                nn.Linear(width, width),
                nn.Softmax(dim=-1),
                nn.Linear(width, 64),
                nn.ReLU(),
                nn.Linear(64, 32),
                nn.ReLU(),
                nn.Linear(32, 2),
            )
        else:
            self.regressor = nn.Sequential(nn.Linear(width, 32), nn.ReLU(), nn.Linear(32, 2))

    def forward(self, sequence, geometry):
        """相位和时间对照只使用相对展开相位及归一化扫描位置。"""
        if self.wang_style:
            sequence = sequence[..., [3, 7]]
        tokens = self.project(sequence) + self.position
        return self.regressor(self.encoder(tokens).mean(dim=1))


class PatchTransformer(nn.Module):
    """PatchTST 思路改编。各通道分别分块，编码器在通道间共享。"""

    def __init__(self, channels, steps):
        super().__init__()
        channels = int(channels)
        self.patch_size = min(8, steps)
        self.stride = max(1, self.patch_size // 2)
        width = 16
        patch_count = (steps - self.patch_size) // self.stride + 1
        self.project = nn.Linear(self.patch_size, width)
        self.position = nn.Parameter(torch.zeros(1, patch_count, width))
        self.encoder = encoder(width, heads=4, depth=2)
        self.regressor = nn.Sequential(
            nn.Linear(channels * patch_count * width, 32), nn.ReLU(), nn.Linear(32, 2)
        )

    def forward(self, sequence, geometry):
        """用位置编码区分扫描片段，融合所有通道并连续回归 XY。"""
        patches = sequence.transpose(1, 2).unfold(-1, self.patch_size, self.stride)
        batch, channels, count, width = patches.shape
        tokens = self.project(patches.reshape(batch * channels, count, width)) + self.position
        return self.regressor(self.encoder(tokens).reshape(batch, -1))


class DLinear(nn.Module):
    """DLinear 思路改编。分别投影移动平均趋势和波动，再融合为 XY。"""

    def __init__(self, channels, steps):
        super().__init__()
        self.window = 25
        self.trend = nn.Linear(steps, 2)
        self.remainder = nn.Linear(steps, 2)
        self.regressor = nn.Linear(channels * 2, 2)

    def forward(self, sequence, geometry):
        """用端点复制维持原时间长度，分解后沿时序维做两组线性投影。"""
        samples = sequence.transpose(1, 2)
        half_window = (self.window - 1) // 2
        extended = functional.pad(samples, (half_window, half_window), mode="replicate")
        trend = functional.avg_pool1d(extended, kernel_size=self.window, stride=1)
        projection = self.trend(trend) + self.remainder(samples - trend)
        return self.regressor(projection.flatten(1))


class SimpleBaseline(nn.Module):
    """共享输入输出约定的全连接、卷积或循环网络。"""

    def __init__(self, name, channels, steps):
        super().__init__()
        self.name = name
        if name == "mlp":
            self.model = nn.Sequential(
                nn.Flatten(),
                nn.Linear(channels * steps, 64),
                nn.ReLU(),
                nn.Dropout(0.1),
                nn.Linear(64, 32),
                nn.ReLU(),
                nn.Linear(32, 2),
            )
        elif name == "cnn":
            self.model = nn.Sequential(
                nn.Conv1d(channels, 24, kernel_size=7, padding=3),
                nn.ReLU(),
                nn.Conv1d(24, 32, kernel_size=5, stride=2, padding=2),
                nn.ReLU(),
                nn.Conv1d(32, 16, kernel_size=3, stride=2, padding=1),
                nn.ReLU(),
                nn.AdaptiveAvgPool1d(8),
                nn.Flatten(),
                nn.Linear(16 * 8, 32),
                nn.ReLU(),
                nn.Linear(32, 2),
            )
        else:
            recurrent = nn.GRU if name == "gru" else nn.LSTM
            self.model = recurrent(channels, 32, batch_first=True)
            self.regressor = nn.Sequential(nn.Linear(32, 24), nn.ReLU(), nn.Linear(24, 2))

    def forward(self, sequence, geometry):
        """返回当前批次在训练目标尺度下的连续坐标。"""
        if self.name == "mlp":
            return self.model(sequence)
        if self.name == "cnn":
            return self.model(sequence.transpose(1, 2))
        encoding, _ = self.model(sequence)
        return self.regressor(encoding[:, -1])


def build_baseline(name, channels=8, steps=64):
    """创建以单标签信号序列为输入的二维回归对照。"""
    if name in {"wang_transformer", "vanilla_transformer"}:
        return SequenceTransformer(channels, steps, wang_style=name == "wang_transformer")
    if name == "patchtst":
        return PatchTransformer(channels, steps)
    if name == "dlinear":
        return DLinear(channels, steps)
    if name in {"mlp", "cnn", "gru", "lstm"}:
        return SimpleBaseline(name, channels, steps)
    raise ValueError(f"未知二维神经网络对照：{name}")
