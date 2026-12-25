"""单天线滑轨的二维定位信号仿真，训练、验证和测试使用独立房间。"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
from scipy.special import expit

SPEED_OF_LIGHT_M_S = 299_792_458.0
SPLITS = {"train": 11, "validation": 23, "test": 37}


@dataclass(frozen=True)
class SimulationConfig:
    """米、秒和赫兹为物理模型单位，输出标签坐标转换为厘米。"""

    rail_length_m: float = 0.84
    rail_speed_m_s: float = 0.02
    rail_x_direction: int = -1
    antenna_height_m: float = 0.7
    frequency_hz: float = 920_625_000.0
    x_bounds_m: tuple[float, float] = (0.25, 1.75)
    y_bounds_m: tuple[float, float] = (0.25, 1.75)
    z_bounds_m: tuple[float, float] = (0.45, 1.05)
    samples_per_scan: int = 121
    scatterers_per_room: int = 6
    echo_reference_dbm: float = -48.0
    activation_threshold_dbm: float = -18.0
    activation_reference_dbm: float = -7.0
    receive_threshold_dbm: float = -73.0
    decode_snr_db: float = 6.0
    phase_flip_probability: float = 0.025
    phase_levels: int = 4096
    rssi_quantum_db: float = 0.5
    inventory_rounds: int = 2
    min_tag_spacing_m: float = 0.16


@dataclass(frozen=True)
class ChannelCondition:
    """噪声以1 m标称直达回波为参考，多径系数作用在一程复场。"""

    echo_snr_db_at_1m: float
    rssi_noise_sd_db: float
    floor_amplitude: float
    diffuse_amplitude: float
    independent_loss_probability: float
    burst_entry_probability: float
    inventory_load: int = 1
    ideal_readout: bool = False


CONDITIONS = {
    "clean": ChannelCondition(55.0, 0.05, 0.0, 0.0, 0.0, 0.0, ideal_readout=True),
    "nominal": ChannelCondition(27.0, 0.6, 0.28, 0.12, 0.04, 0.018),
    "strong_noise": ChannelCondition(16.0, 1.9, 0.28, 0.12, 0.04, 0.018),
    "strong_multipath": ChannelCondition(27.0, 0.6, 0.62, 0.34, 0.04, 0.018),
    "both_strong": ChannelCondition(16.0, 1.9, 0.62, 0.34, 0.04, 0.018),
    "heavy_inventory": ChannelCondition(27.0, 0.6, 0.28, 0.12, 0.10, 0.05, 4),
}


def tag_positions(rng, count, config):
    """在连续坐标范围内抽取同一布置的标签位置。"""
    bounds = np.asarray([config.x_bounds_m, config.y_bounds_m, config.z_bounds_m], dtype=float)
    points = []
    for _ in range(1000):
        point = rng.uniform(bounds[:, 0], bounds[:, 1])
        if all(
            np.linalg.norm(point[:2] - previous[:2]) >= config.min_tag_spacing_m
            for previous in points
        ):
            points.append(point)
            if len(points) == count:
                return np.asarray(points)
    raise ValueError("指定平面范围内无足够的标签间隔")


def room_scatter(rng, config):
    """每个房间的静态散射体在该房间的不同布置中复用。"""
    points = rng.uniform(
        [min(-2.4, config.x_bounds_m[0] - 0.7), 0.2, 0.1],
        [max(2.4, config.x_bounds_m[1] + 0.7), max(config.y_bounds_m[1] + 0.7, 2.0), 1.9],
        size=(config.scatterers_per_room, 3),
    )
    coefficients = np.exp(1j * rng.uniform(-np.pi, np.pi, len(points))) / np.sqrt(len(points))
    return points, coefficients, rng.normal(np.pi, 0.28)


def reciprocal_field(antenna, tags, scatter, config, condition):
    """包含直达、地面镜像和静态散射路径的一程复场。"""
    wave_number = 2 * np.pi * config.frequency_hz / SPEED_OF_LIGHT_M_S
    delta = tags[:, None, :] - antenna[None, :, :]
    distance = np.linalg.norm(delta, axis=-1)
    gain = np.clip(delta[..., 1] / distance, 0, 1) ** 0.65
    direct = gain * np.exp(1j * wave_number * distance) / distance

    images = tags * np.array([1.0, 1.0, -1.0])
    image_length = np.linalg.norm(images[:, None, :] - antenna[None, :, :], axis=-1)
    image_gain = np.clip(delta[..., 1] / image_length, 0, 1) ** 0.65
    scatter_points, reflection_coefficients, floor_phase = scatter
    floor = (
        condition.floor_amplitude
        * image_gain
        * np.exp(1j * (wave_number * image_length + floor_phase))
        / image_length
    )
    first = np.linalg.norm(antenna[None, :, :] - scatter_points[:, None, :], axis=-1)
    second = np.linalg.norm(tags[:, None, :] - scatter_points[None, :, :], axis=-1)
    scatter_length = second[:, :, None] + first[None, :, :]
    spread = np.maximum(second[:, :, None] * first[None, :, :], 0.20)
    diffuse = condition.diffuse_amplitude * np.sum(
        np.exp(1j * wave_number * scatter_length) * reflection_coefficients[None, :, None] / spread,
        axis=1,
    )
    return direct + floor + diffuse


def collision_free(active, rng, condition, rounds):
    """同一个盘点轮内活跃标签随机占槽，背景标签加入负载条件。"""
    tags, samples = active.shape
    # 负载增大时模拟有限的Q自适应，避免固定极小帧产生完全崩溃条件。
    n_slots = max(4, 2 ** int(np.ceil(np.log2(tags * np.sqrt(condition.inventory_load)))))
    background = tags * (condition.inventory_load - 1)
    competing = np.vstack((active, np.ones((background, samples), dtype=bool)))
    success = np.zeros_like(active)
    for _ in range(rounds):
        chosen = rng.integers(0, n_slots, competing.shape)
        for tag in range(tags):
            occupy = np.sum((chosen == chosen[tag]) & competing, axis=0)
            success[tag] |= active[tag] & (occupy == 1)
    return success


def simulate_scene(tags, scatter, rng, config, condition):
    """以互易一程复场的平方生成往返回波，并施加读写器漏读。"""
    duration = config.rail_length_m / config.rail_speed_m_s
    grid_time = np.linspace(0.0, duration, config.samples_per_scan)
    time_indices = np.arange(config.samples_per_scan)
    times = np.broadcast_to(grid_time, (len(tags), grid_time.size)).copy()
    jitter = rng.uniform(-0.30, 0.30, times.shape) * grid_time[1]
    times[:, 1:-1] += jitter[:, 1:-1]
    # 先在各标签的真实时间点生成信号，避免将时间扰动误当作导轨位置误差。
    clean = np.empty(times.shape, dtype=np.complex128)
    gain = rng.normal(0.0, 2.0, len(tags))
    phase_offset = rng.uniform(-np.pi, np.pi, len(tags))
    antenna_x = times * (config.rail_x_direction * config.rail_speed_m_s)
    for tag, positions in enumerate(antenna_x):
        antenna = np.column_stack(
            (positions, np.zeros_like(positions), np.full_like(positions, config.antenna_height_m))
        )
        one_way = reciprocal_field(antenna, tags[tag : tag + 1], scatter, config, condition)[0]
        clean[tag] = one_way**2 * 10 ** (gain[tag] / 20) * np.exp(1j * phase_offset[tag])

    shape = clean.shape
    noise_amplitude = 10 ** (-condition.echo_snr_db_at_1m / 20)
    complex_noise = (rng.normal(size=shape) + 1j * rng.normal(size=shape)) / np.sqrt(2)
    received = clean + noise_amplitude * complex_noise
    amplitude = np.maximum(np.abs(clean), 1e-12)
    clean_dbm = config.echo_reference_dbm + 20 * np.log10(amplitude)
    forward_dbm = config.activation_reference_dbm + 10 * np.log10(amplitude)
    rssi = config.echo_reference_dbm + 20 * np.log10(np.maximum(np.abs(received), 1e-12))
    rssi += condition.rssi_noise_sd_db * rng.normal(size=shape)
    phase_drift = rng.normal(0.0, 0.10, (len(tags), 1)) * (times / duration - 0.5)
    phase = np.angle(received) + phase_drift
    flip_probability = 0.0 if condition.ideal_readout else config.phase_flip_probability
    phase += np.pi * (rng.random(shape) < flip_probability)

    actual_snr = clean_dbm - config.echo_reference_dbm + condition.echo_snr_db_at_1m
    activation = rng.random(shape) < expit((forward_dbm - config.activation_threshold_dbm) / 1.8)
    decode = rng.random(shape) < (
        expit((clean_dbm - config.receive_threshold_dbm) / 2.0)
        * expit((actual_snr - config.decode_snr_db) / 2.0)
    )
    packet = rng.random(shape) >= condition.independent_loss_probability
    burst_draw = rng.random(shape)
    bad = np.zeros(len(tags), dtype=bool)
    for sample in time_indices:
        draw = burst_draw[:, sample]
        bad = np.where(bad, draw >= 0.33, draw < condition.burst_entry_probability)
        packet[:, sample] &= ~bad
    observed = (
        np.ones_like(packet)
        if condition.ideal_readout
        else collision_free(activation, rng, condition, config.inventory_rounds) & decode & packet
    )
    phase_quantum = (2 * np.pi) / config.phase_levels
    phase = np.mod(np.rint(phase / phase_quantum), config.phase_levels) * phase_quantum
    rssi = np.rint(rssi / config.rssi_quantum_db) * config.rssi_quantum_db
    rssi[~observed] = np.nan
    phase[~observed] = np.nan
    return times, rssi, phase


