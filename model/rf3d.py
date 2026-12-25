"""Synthetic UHF observations and blind dual-height coordinate regression. Units cm, s."""
from pathlib import Path
import numpy as np
from scipy.optimize import least_squares
import torch
from torch import nn
torch.set_num_threads(2)
FREQ=920.625
K=4*np.pi*FREQ*1e6/299792458/100
HEIGHTS=np.array([45.,155.])
CENTER=110.
WEIGHT=Path(__file__).with_name('dual_height.pt')


def generate(xyz,cfg,rng):
    """Noisily backscatter from a tag during two passes. Downlink and return share a path."""
    x,y,z=xyz
    length=cfg['rail']
    duration=length*10/cfg['speed']
    t=np.arange(int(duration*6)+1)/6
    a=CENTER+length*(.5-t/duration)
    bias=rng.normal(0,1.6)
    phase0=rng.uniform(-np.pi,np.pi)
    traces=[]
    wall=rng.choice([-20,240])
    offset=rng.uniform(-np.pi,np.pi,2)
    for h in HEIGHTS:
        d=np.sqrt((x-a)**2+y*y+(z-h)**2)
        side=np.sqrt((2*wall-x-a)**2+y*y+(h-z)**2)
        ground=np.sqrt((x-a)**2+y*y+(z+h)**2)
        field=np.exp(-1j*K*d)
        for j,r in enumerate((side,ground)):
            field+=cfg['echo']*(.78,.62)[j]*(d/r)**1.4*np.exp(1j*(offset[j]-K*r))
        level=-44-40*np.log10(d/100)+bias+20*np.log10(abs(field)+1e-7)
        rssi=level+rng.normal(0,cfg['noise'],len(t))
        phase=(np.angle(field)+phase0+rng.normal(0,.05+.032*cfg['noise'],len(t)))%(2*np.pi)
        read=(1-cfg['loss']/100)*.985/(1+np.exp(-(level+66)/3))
        ok=rng.random(len(t))<read
        traces.append(np.column_stack((t,a,rssi,phase))[ok].round(6))
    return traces


def extract(traces,rail):
    # All information below derives from receiver samples and calibrated antenna axes.
    seq=[]; xs=[]; phase=[]; rss=[]; hh=[]; weights=[]
    for h,trace in zip(HEIGHTS,traces):
        if len(trace)<20:
            return None
        tt,a,r,p=trace.T
        if np.ptp(a)<rail*.55:
            return None
        grid=CENTER+rail*np.linspace(.5,-.5,48)
        rel=np.unwrap(p)
        ref=np.interp(-CENTER,-a,rel)
        u=np.interp(-grid,-a,rel)-ref
        rr=np.interp(-grid,-a,r)
        gap=np.min(abs(grid[:,None]-a),axis=1)
        seq.append(np.stack([(grid-CENTER)/80,(rr+50)/12,u/20,
                             np.gradient(u),np.sin(u),np.cos(u),
                             np.minimum(1,gap/5),np.full(48,(h-100)/55)],1))
        take=np.linspace(0,len(a)-1,min(100,len(a))).astype(int)
        xs.append(a[take]);phase.append(rel[take]);rss.append(r[take])
        hh.append(np.full(len(take),h))
        weights.append(np.clip(10**((r[take]-np.percentile(r,65))/30),.35,1))
    a=np.concatenate(xs);h=np.concatenate(hh);r=np.concatenate(rss);p=np.concatenate(phase)
    w=np.concatenate(weights)
    # Fit two phase offsets independently, one common RSSI power bias. Remove offsets
    # at each trial point, then attenuate outliers via the soft-L1 objective.
    n=len(xs[0])
    def residual(v):
        x,y,z=v
        d=np.sqrt((x-a)**2+y*y+(z-h)**2)
        q=p+K*d
        q[:n]-=q[:n].mean();q[n:]-=q[n:].mean()
        power=r+40*np.log10(d/100)
        return np.concatenate([q*w,(power-power.mean())*.095])
    v=least_squares(residual,[110,85,100],bounds=([-30,10,-20],[250,260,240]),
                    loss='soft_l1',f_scale=.38,max_nfev=35).x
    # RF phase curvature under the fitted range model, and relative signal strength.
    x,y,z=v
    for block,H in zip(seq,HEIGHTS):
        d=np.sqrt((x-(block[:,0]*80+CENTER))**2+y*y+(z-H)**2)
        block[:,4]=np.sin(block[:,2]*20+K*(d-np.hypot(np.hypot(x-CENTER,y),z-H)))
        block[:,5]=(block[:,1]*12+40*np.log10(d/100))/8
    return np.vstack(seq).astype('float32'),v


class Correction(nn.Module):
    """RFID residual encoder. Each of the two ordered passes contributes 12 tokens."""
    def __init__(self):
        super().__init__()
        self.stem=nn.Sequential(nn.Linear(8,24),nn.GELU())
        self.pos=nn.Parameter(torch.randn(1,24,24)*.05)
        layer=nn.TransformerEncoderLayer(24,4,48,dropout=.05,batch_first=True,
                                         norm_first=True,activation='gelu')
        self.encoder=nn.TransformerEncoder(layer,2,enable_nested_tensor=False)
        self.head=nn.Sequential(nn.Linear(24*4+3,48),nn.GELU(),nn.Linear(48,3))

    def forward(self,s,base):
        a=self.stem(s).reshape(-1,24,4,24).mean(2)
        z=self.encoder(a+self.pos).reshape(-1,4,6,24).mean(2).flatten(1)
        return self.head(torch.cat((z,(base-100)/80),dim=1))


_model=None
@torch.inference_mode()
def predict(profiles,rail):
    """Only accept anonymous (t, antenna X, RSSI, phase) arrays, ordered low/high."""
    global _model
    outputs=[]
    for traces in profiles:
        features=extract(traces,rail)
        if features is None:
            outputs.append({'xyz':None,'base':None,'reason':'至少一轨有效读数不足 20 条或覆盖不足 55%'})
            continue
        if _model is None:
            net=Correction()
            net.load_state_dict(torch.load(WEIGHT,map_location='cpu',weights_only=True))
            _model=net.eval()
        seq,base=features
        delta=_model(torch.tensor(seq[None]),torch.tensor(base[None],dtype=torch.float32))[0].numpy()
        outputs.append({'xyz':(base+delta).tolist(),'base':base.tolist()})
    return outputs
