"""Single-tag XY inference. Only the simulator can see the reference point."""
from pathlib import Path
import math
import numpy as np
import joblib
import candidate as model
from rfid3d.models.transformer_xy_simulation import SimulationConfig, CONDITIONS, room_scatter, simulate_scene
from rfid3d.models.transformer_xy_local_profiles import MAX_MISSING_STEPS
from threadpoolctl import threadpool_limits

ROOT = Path(__file__).resolve().parent
NETWORKS, HEADS = joblib.load(ROOT / "axis_candidate.joblib")
if len(NETWORKS) != 3 or HEADS[1][1].shape != (640,108):
    raise RuntimeError("请核对分轴模型版本")
threadpool_limits(limits=1,user_api='blas')
def require(ok, msg):
    if not ok: raise ValueError(msg)

COORDS=model.pd.read_csv(ROOT.parent/'dataset/rows.csv').query("split=='train'")[['x_cm','y_cm']].to_numpy()

def simulate(body):
    require(isinstance(body,dict) and set(body)=={'seed','condition','x','y'},'请指定仿真位置、种子和环境')
    x,y,seed,key=(body[k] for k in ('x','y','seed','condition'))
    require(type(seed) is int and 0<=seed<=999999,'随机种子应为 0 到 999999 的整数')
    require(all(type(v) in (float,int) and 25<=v<=175 for v in [x,y]),'仿真 X 和 Y 须在 25 至 175 cm 内')
    require(isinstance(key,str) and key in CONDITIONS,'请选择支持的仿真环境')
    rng=np.random.default_rng(seed)
    cfg=SimulationConfig(rail_x_direction=1,samples_per_scan=360,echo_reference_dbm=-41)
    # Centre the nominal aperture at X=100 cm on a 2 m plane. Conjugate to reader phase convention.
    tag=np.array([[x/100-0.58, y/100, cfg.antenna_height_m]])
    t,r,p=simulate_scene(tag,room_scatter(rng,cfg),rng,cfg,CONDITIONS[key])
    rows=np.column_stack([t[0],r[0],np.mod(-p[0],2*np.pi)])
    rows=rows[np.all(np.isfinite(rows),axis=1)]
    require(len(rows)>=16,'有效读数太少，请降低干扰或更换仿真坐标')
    return {'samples':rows.round(6).tolist(), 'truth':[x,y], 'duration':42}

def validated_scan(body):
    require(isinstance(body,dict) and set(body)=={'samples','duration'},'只接收单次扫描的时长与信号，不能附带真值或坐标')
    a=body['samples']
    require(isinstance(a,list) and 16<=len(a)<=5000,'单次扫描需 16 至 5000 条读数')
    require(all(isinstance(r,list) and len(r)==3 and all(type(x) in (int,float) and -1e6<x<1e6 for x in r) for r in a),'每行仅填时间、RSSI、相位三个有限数字')
    t,r,p=np.array(a,dtype=float).T
    duration=body['duration']
    require(type(duration) in (int,float) and 40<=duration<=50,'请使用 40 至 50 秒的单趟扫描窗口')
    require(t[0]>=0 and t[-1]<=duration+1e-6 and np.all(np.diff(t)>0),'时间应在扫描窗口内严格递增，单位为秒')
    require(np.ptp(t)>=duration*.5,'信号覆盖不足一半行程，请补充扫描读数')
    require((r>=-120).all() and (r<=0).all(),'RSSI 应在 −120 到 0 dBm 之间')
    require((np.abs(p)<=2*math.pi+.001).all(),'相位请使用弧度，绝对值不超过 2π')
    require(np.ptp(p)>1e-5,'相位无变化，请检查输入信号')
    return t,r,p,duration

def parse_reader(body):
    """Read a full Impinj scan with the same clock and parser as candidate.predict."""
    require(isinstance(body,dict) and isinstance(body.get('csv'),str),'请提供读写器 CSV 文本')
    try:
        frame=model.reader_frame(body['csv'].encode('utf-8'))
    except (AttributeError, TypeError, OverflowError) as exc:
        raise ValueError('请检查时间戳、EPC 和信号字段格式') from exc
    require(frame.EPC.str.fullmatch('SIM-[A-Za-z0-9]+').fillna(False).all(),'仅导入 SIM- 开头的仿真标签，请使用 SIM-161.csv')
    raw_count=len(frame)
    frame=frame.loc[frame.Antenna.eq(1)]
    require(not frame.empty,'未找到天线端口 1 的记录')
    require(np.allclose(frame.Frequency,920.625,rtol=0),'天线 1 的频率需为 920.625 MHz')
    frame=frame.dropna(subset=['Timestamp'])
    require(not frame.empty,'未找到有效的采样时间戳')
    start=frame.Timestamp.min()
    duration=(frame.Timestamp.max()-start).total_seconds()
    require(40<=duration<=50,f'扫描时长 {duration:.3f} 秒，请选择 40 至 50 秒的完整单趟扫描文件')
    valid=frame.EPC.notna() & frame.EPC.ne('') & np.isfinite(frame.RSSI) & np.isfinite(frame.PhaseAngle)
    data=frame.loc[valid].drop_duplicates(['Timestamp','EPC']).sort_values('Timestamp',kind='stable')
    groups,skipped=[],[]
    require(data.EPC.nunique()<=256,'标签过多，请检查是否为单趟扫描')
    for epc,rows in data.groupby('EPC'):
        t=(rows.Timestamp-start).dt.total_seconds().to_numpy()
        samples=np.column_stack((t,rows.RSSI,rows.PhaseAngle)).tolist()
        try:
            validated_scan(dict(samples=samples,duration=duration))
        except ValueError as exc:
            skipped.append(dict(epc=str(epc),count=len(rows),reason=str(exc)))
            continue
        groups.append(dict(epc=str(epc),samples=samples))
    require(groups,'没有符合要求的标签。'+(skipped[0]['reason'] if skipped else '请核对 EPC、RSSI 和相位列'))
    count=sum(len(g['samples']) for g in groups)
    return dict(duration=duration,groups=groups,skipped=skipped,count=count,ignored=raw_count-count)

def predict(body):
    t,r,p,duration=validated_scan(body)
    s,g=[v[None] for v in model.encode_scan(t,r,p,duration)]
    neural=np.mean([model.infer_network(st,s,g) for st in NETWORKS],axis=0)
    trace={}
    out=model.predict_heads(HEADS,s,g,neural,trace)
    require(np.isfinite(out).all(),'坐标计算失败，请检查输入信号')
    enabled=not np.lib.stride_tricks.sliding_window_view(s[0,:,6]>=.99,MAX_MISSING_STEPS).all(axis=-1).any()
    return dict(xy=out[0].tolist(),neural=neural[0].tolist(),gate=enabled,**trace)

