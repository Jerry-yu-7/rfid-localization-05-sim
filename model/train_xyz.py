"""Train the optional residual network only on independent synthetic continuous XYZ."""
from rf3d import Correction,extract,generate,WEIGHT
import numpy as np
import torch
from torch import nn
import json


def samples(n,seed):
    rng=np.random.default_rng(seed)
    rows=[]
    while len(rows)<n:
        xyz=rng.uniform([5,40,18],[215,150,195])
        c=dict(rail=rng.choice([84,120,150]),speed=rng.choice([20,25]),
               noise=rng.uniform(.3,3.8),echo=rng.uniform(.05,.87),loss=rng.uniform(0,45))
        f=extract(generate(xyz,c,rng),c['rail'])
        if f is not None:
            rows.append((*f,xyz))
    return [torch.tensor(np.array(s),dtype=torch.float32) for s in zip(*rows)]


def metrics(res):
    norm=torch.linalg.norm(res,dim=1)
    return dict(mean=norm.mean().item(),mae=res.abs().mean(0).tolist(),p90=norm.quantile(.9).item())


if __name__=='__main__':
    torch.manual_seed(5301)
    x,b,y=samples(3600,4731)
    vx,vb,vy=samples(450,4732)
    net=Correction()
    opt=torch.optim.AdamW(net.parameters(),lr=.002)
    best=1e9
    for epoch in range(32):
        net.train()
        for ix in torch.randperm(len(x)).split(96):
            residual=y[ix]-b[ix]
            loss=nn.functional.smooth_l1_loss(net(x[ix],b[ix]),residual,beta=1)
            opt.zero_grad();loss.backward()
            nn.utils.clip_grad_norm_(net.parameters(),2)
            opt.step()
        net.eval()
        with torch.no_grad():
            e=metrics(vb+net(vx,vb)-vy)['mean']
            if e<best:
                best=e
                torch.save(net.state_dict(),WEIGHT)
            if epoch%5==0:print(epoch,e,flush=True)
    net.load_state_dict(torch.load(WEIGHT,weights_only=True))
    sx,sb,sy=samples(600,4733)
    with torch.no_grad():
        score={'fit':metrics(sb-sy),'hybrid':metrics(sb+net(sx,sb)-sy),
               'seeds':[4731,4732,4733],'valid_counts':[3600,450,600],'selected_validation_mean':best}
    print(score)
    WEIGHT.with_name('validation.json').write_text(json.dumps(score,indent=2))
