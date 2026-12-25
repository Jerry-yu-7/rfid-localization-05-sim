"""Synthetic XY benchmark. Regenerate scans and fit all weights from scratch."""
from pathlib import Path
import json
import numpy as np
import pandas as pd
import torch,joblib
from threadpoolctl import threadpool_limits
import candidate as c
from rfid3d.models.transformer_xy_experiment import SEEDS,fit_network,infer_network
from rfid3d.models.transformer_xy_simulation import (SimulationConfig,CONDITIONS,room_scatter,tag_positions,simulate_scene)
ROOT=Path(__file__).resolve().parent
DATA=ROOT.parent/'dataset'
CFG=SimulationConfig(rail_x_direction=1,samples_per_scan=360,echo_reference_dbm=-41)
CHANNELS=['clean','nominal','strong_noise','strong_multipath']

def make_data():
    (DATA/'demo').mkdir(parents=True,exist_ok=True)
    records,scans=[],[]
    for i in range(200):
        rng=np.random.default_rng(871000+i)
        key=CHANNELS[i%4]
        tags=tag_positions(rng,4,CFG)
        xy=tags[:,:2].copy()*100
        tags[:,0]-=.58
        tags[:,2]=CFG.antenna_height_m
        t,r,p=simulate_scene(tags,room_scatter(rng,CFG),rng,CFG,CONDITIONS[key])
        p=np.mod(-p,2*np.pi)
        for j,(x,y) in enumerate(xy):
            epc='SIM-'+'ABCD'[j]
            records.append((i+1,'train' if i<160 else 'test',key,epc,x,y,int(np.isfinite(r[j]).sum())))
            scans.append(np.stack([t[j],r[j],p[j]]))
        if i==160:
            demo=pd.DataFrame(dict(Timestamp=pd.Timestamp('2000-01-01')+pd.to_timedelta(t.flatten(),unit='s'),
                EPC=np.repeat(['SIM-'+e for e in 'ABCD'],360),Antenna=1,RSSI=r.flatten(),Frequency=920.625,PhaseAngle=p.flatten()))
            demo.sort_values('Timestamp').to_csv(DATA/'demo/SIM-161.csv',index=False)
    rows=pd.DataFrame(records,columns=['scene','split','channel','epc','x_cm','y_cm','reads'])
    rows.to_csv(DATA/'rows.csv',index=False)
    np.savez_compressed(DATA/'scans.npz',signals=np.stack(scans))
    print('Generated',len(rows),'tags, minimum reads',rows.reads.min(),flush=True)

def metrics(pred,y):
    e=pred-y
    d=np.linalg.norm(e,axis=1)
    return dict(n=len(d),mean=float(d.mean()),p90=float(np.quantile(d,.9)),mae=np.abs(e).mean(0).tolist(),within10=float((d<=10).mean()*100))

def run():
    torch.set_num_threads(2)
    rows=pd.read_csv(DATA/'rows.csv')
    a=np.load(DATA/'scans.npz')['signals']
    pairs=[c.encode_scan(t,r,p,42) for t,r,p in a]
    assert all(x is not None for x in pairs)
    s,g=map(np.stack,zip(*pairs))
    tr=(rows.split=='train').to_numpy()
    te=~tr
    y=rows[['x_cm','y_cm']].to_numpy()
    assert not set(rows.scene[tr])&set(rows.scene[te])
    assert len(np.unique(y,axis=0))==len(rows)
    heads=c.train_heads(s[tr],g[tr],y[tr])
    print('Kernels ready',heads[0],list(heads[2]),flush=True)
    assert len(heads[2])==4
    results={}
    for name in ['without_circular','vanilla_transformer']:
        nets=[]
        for seed in SEEDS:
            nets.append(fit_network(name,s[tr],g[tr],y[tr],seed,30))
            print(name,seed,nets[-1]['parameters'],flush=True)
        pred=np.mean([infer_network(n,s[te],g[te]) for n in nets],axis=0)
        results[name]=metrics(pred,y[te])
        if name=='without_circular':
            joblib.dump((nets,heads),ROOT/'axis_candidate.joblib',compress=3)
            glob=c.predict_kernel(heads[1],c.inputs(s[te])[0])
            final=c.predict_heads(heads,s[te],g[te],pred)
            results.update(kernel=metrics(glob,y[te]),coarse=metrics(.5*(pred+glob),y[te]),full=metrics(final,y[te]))
            for key in CHANNELS:
                mask=rows.channel[te].to_numpy()==key
                results[key]=metrics(final[mask],y[te][mask])
            out=rows[te].copy()
            out[['pred_x_cm','pred_y_cm']]=final
            out.to_csv(DATA/'test_predictions.csv',index=False)
    report=json.dumps(results,indent=2)
    (ROOT/'benchmark.json').write_text(report)
    print(report)
if __name__=='__main__':
    with threadpool_limits(1,'blas'):
        make_data()
        run()

