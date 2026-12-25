from __future__ import annotations
import numpy as np
import torch
from rfid3d.models.transformer_xy import ABLATIONS, RFIDTransformer
from rfid3d.models.transformer_xy_baselines import build_baseline
SEEDS=(1234,2026,3141)


def network(name):
    return RFIDTransformer(name) if name in ABLATIONS else build_baseline(name)


def fit_network(name, sequence, geometry, xy, seed, epochs=30):
    """固定训练轮数，归一化仅来自当前训练样本。"""
    torch.manual_seed(seed)
    rng = np.random.default_rng(seed)
    channels = slice(0, 5)
    seq_mean = sequence[..., channels].mean((0, 1))
    seq_scale = np.maximum(sequence[..., channels].std((0, 1)), 0.02)
    geo_mean, geo_scale = geometry.mean(0), np.maximum(geometry.std(0), 0.02)
    xy_mean, xy_scale = xy.mean(0), np.maximum(xy.std(0), 1)
    model = network(name)
    state = {
        "name": name,
        "seq_mean": seq_mean,
        "seq_scale": seq_scale,
        "geo_mean": geo_mean,
        "geo_scale": geo_scale,
        "xy_mean": xy_mean,
        "xy_scale": xy_scale,
    }
    ss, gg = transformed(state, sequence, geometry)
    yy = torch.as_tensor((xy - xy_mean) / xy_scale, dtype=torch.float32)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.0015, weight_decay=0.02)
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(optimizer, epochs, eta_min=0.00025)
    model.train()
    for _ in range(epochs):
        order = rng.permutation(len(yy))
        for start in range(0, len(order), 128):
            batch = order[start : start + 128]
            optimizer.zero_grad()
            prediction = model(ss[batch], gg[batch])
            loss = torch.nn.functional.smooth_l1_loss(prediction, yy[batch], beta=0.5)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            optimizer.step()
        scheduler.step()
    state["weights"] = {
        key: value.detach().numpy().copy() for key, value in model.state_dict().items()
    }
    state["parameters"] = sum(p.numel() for p in model.parameters())
    return state


def transformed(state, sequence, geometry):
    values = sequence.copy()
    values[..., :5] = (values[..., :5] - state["seq_mean"]) / state["seq_scale"]
    geometries = (geometry - state["geo_mean"]) / state["geo_scale"]
    return torch.as_tensor(values, dtype=torch.float32), torch.as_tensor(
        geometries, dtype=torch.float32
    )


def infer_network(state, sequence, geometry):
    model = network(state["name"])
    model.load_state_dict({key: torch.from_numpy(value) for key, value in state["weights"].items()})
    model.eval()
    ss, gg = transformed(state, sequence, geometry)
    with torch.inference_mode():
        prediction = model(ss, gg).numpy()
    return prediction * state["xy_scale"] + state["xy_mean"]
