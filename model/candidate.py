"""RFID XY candidate. Requires the project rfid3d package. Run with a new raw CSV path."""
import sys
from pathlib import Path
import numpy as np
import pandas as pd
import torch, joblib
from scipy.special import softmax
from scipy.fft import dct
from scipy.spatial.distance import cdist
from scipy.linalg import solve
from sklearn.preprocessing import StandardScaler
from rfid3d.models.transformer_xy_experiment import infer_network
from rfid3d.models.transformer_xy import encode_scan
from rfid3d.models.transformer_xy_adaptive_kernel import fit_range_correction
from rfid3d.models.transformer_xy_local_profiles import apply_range_when_observed,spatial_boundaries
from rfid3d.models.transformer_xy_profile_ablation import profile_features
from rfid3d.single_scan import reader_frame

def inputs(s):
    r,p=s[:,:,0].astype(float),s[:,:,3].astype(float)
    stats=profile_features(s,endpoints=True)[:,-12:]
    chunks=np.column_stack([np.median(p[:,i:i+8],1) for i in range(0,64,8)])
    shape=np.column_stack([dct(a,axis=1,norm='ortho')[:,:6] for a in (r,p)]+[
       chunks[:,4:]-chunks[:,:4],np.quantile(r,[.1,.5,.9],axis=1).T,r.std(1),np.ptp(r,axis=1),
       softmax((r-r.mean(1,keepdims=True))/4,axis=1)@np.linspace(-1,1,64)])
    return (np.column_stack([s[:,::2,i] for i in [0,3,4]]+[stats]),
            np.column_stack([s[:,::32,0],s[:,::32,3],stats]),stats,shape)
def rbf(a,b,global_model):
    d=cdist(a,b,'sqeuclidean')/a.shape[1]
    return np.exp(-.15*d)+(np.exp(-d) if global_model else 0)
def train_kernel(x,y,wide=False):
    sc=StandardScaler().fit(x)
    a=sc.transform(x)
    _,ix,n=np.unique(y,axis=0,return_inverse=True,return_counts=True)
    f=n[ix].astype(float).ravel()
    center=np.average(y,axis=0,weights=1/f)
    k=rbf(a,a,wide)
    k[np.diag_indices_from(k)]+=(.25 if wide else .1)*f/f.mean()
    return sc,a,wide,center,solve(k,y-center,assume_a='pos')
def predict_kernel(state,x):
    sc,a,wide,center,beta=state
    return center+rbf(sc.transform(x),a,wide)@beta
def train_heads(s,g,y):
    bounds=spatial_boundaries(y)
    area=(y>=bounds)@np.array([1,2])
    glob,*xs=inputs(s)
    local={}
    for i in np.unique(area):
        m=area==i
        if len(np.unique(y[m],axis=0))>=3:
            local[i]=[train_kernel(x[m],y[m]) for x in xs]
    return bounds,train_kernel(glob,y,True),local,fit_range_correction(s,g,y)
def predict_heads(heads,s,g,h,trace=None):
    bounds,global_model,local,yr=heads
    glob,*xs=inputs(s)
    coarse=.5*(h+predict_kernel(global_model,glob))
    region=(coarse>=bounds)@np.array([1,2])
    result=coarse.copy()
    for i,models in local.items():
        m=region==i
        if not m.any():continue
        sparse,stats,shape=[predict_kernel(model,x[m]) for model,x in zip(models,xs)]
        joint=np.column_stack([.5*(sparse[:,0]+stats[:,0]),.5*(sparse[:,1]+shape[:,1])])
        result[m]=.65*coarse[m]+.35*joint
    if trace is not None:
        trace.update(globalXY=predict_kernel(global_model,glob)[0].tolist(),coarse=coarse[0].tolist(),
                     region=int(region[0])+1,local=joint[0].tolist(),fused=result[0].tolist())
    return apply_range_when_observed(yr,s,g,result)
def predict(csv):
    torch.set_num_threads(1)
    networks,heads=joblib.load(Path(__file__).with_name('axis_candidate.joblib'))
    frame=reader_frame(Path(csv).read_bytes())
    if not frame.EPC.str.fullmatch('SIM-[A-Za-z0-9]+').fillna(False).all():raise ValueError('仅接受 SIM- 仿真标签')
    frame=frame[frame.Antenna.eq(1)]
    if frame.empty or not np.allclose(frame.Frequency,920.625,rtol=0):raise ValueError('核对端口1与频率920.625 MHz')
    start=frame.Timestamp.min()
    duration=(frame.Timestamp.max()-start).total_seconds()
    if duration<40:raise ValueError('采集时间不足40秒')
    for epc,r in frame.groupby('EPC'):
        encoded=encode_scan((r.Timestamp-start).dt.total_seconds().to_numpy(),r.RSSI.to_numpy(),r.PhaseAngle.to_numpy(),duration)
        if encoded is None:
            print(epc,'未获得足够读数')
            continue
        s,g=[v[None] for v in encoded]
        h=np.mean([infer_network(st,s,g) for st in networks],axis=0)
        x,y=predict_heads(heads,s,g,h)[0]
        print(epc, f'X={x:.3f} cm  Y={y:.3f} cm')
if __name__=='__main__':predict(sys.argv[1])
