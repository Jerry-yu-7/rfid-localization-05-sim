from __future__ import annotations
import io
import pandas as pd


def reader_frame(content: bytes) -> pd.DataFrame:
    """解析Impinj原始CSV，自动找到注释表头，保留EPC身份和实际时间。"""
    text = content.decode("utf-8-sig")
    lines = text.splitlines()
    header = next(
        (index for index, line in enumerate(lines) if "Timestamp" in line and "PhaseAngle" in line),
        None,
    )
    if header is None:
        raise ValueError("CSV没有Timestamp/PhaseAngle表头")
    frame = pd.read_csv(io.StringIO("\n".join(lines[header:])))
    frame.columns = [name.strip().lstrip("/").strip() for name in frame.columns]
    required = {"Timestamp", "EPC", "Antenna", "RSSI", "Frequency", "PhaseAngle"}
    if not required <= set(frame.columns):
        raise ValueError(f"缺少CSV字段：{sorted(required - set(frame.columns))}")
    frame["Timestamp"] = pd.to_datetime(frame["Timestamp"], format="mixed", errors="raise")
    frame["EPC"] = frame["EPC"].str.strip()
    for name in ["RSSI", "Frequency", "PhaseAngle", "Antenna"]:
        frame[name] = pd.to_numeric(frame[name], errors="raise")
    return frame
