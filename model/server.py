"""Local-only RF simulator and anonymous signal-to-XYZ inference service."""
import json
import axis_api
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.request import urlopen
import numpy as np
from rf3d import generate,predict,HEIGHTS,CENTER

ROOT=Path(__file__).resolve().parent
ADDRESS="127.0.0.1:8796"
LOCK=threading.Lock()
BOUNDS={'racks':(1,4),'levels':(1,5),'per':(1,4),'seed':(0,999999),'gap':(26,40),
        'rail':(84,150),'speed':(20,25),'noise':(0,6),'echo':(0,.95),'loss':(0,98)}


def simulation(c):
    for k,(lo,hi) in BOUNDS.items():
        if not lo<=c[k]<=hi:raise ValueError('超出参数范围 '+k)
        if k not in ('echo','noise') and not isinstance(c[k],int):raise ValueError('整数参数 '+k)
    if c['rail'] not in (84,120,150) or c['speed'] not in (20,25):raise ValueError('轨迹配置无效')
    pos,rng=map(np.random.default_rng,np.random.SeedSequence(c['seed']).spawn(2))
    items=[];pitch=210/c['racks']
    for r in range(c['racks']):
        depth=pos.uniform(66,112)
        for l in range(c['levels']):
            for j in range(c['per']):
                span=(pitch-9)/c['per']
                x=215-r*pitch-4.5-span*(j+.5+pos.uniform(-.075,.075))
                y=depth+pos.uniform(-6,6)
                z=30+l*c['gap']+pos.uniform(-1.5,1.5)
                truth=np.round([x,y,z],3)
                tracks=generate(truth,c,rng)
                items.append(dict(name=f'{chr(65+r)}-{l+1:02}-{j+1:02}',rack=r,level=l,
                    truth=truth.tolist(),tracks=[s.tolist() for s in tracks]))
    return dict(tags=items,duration=c['rail']*10/c['speed'],heights=HEIGHTS.tolist())


def blind(body):
    if set(body)!={'rail','profiles'} or body['rail'] not in (84,120,150):
        raise ValueError('预测接口只接收轨长和匿名读数')
    profiles=body['profiles']
    if not 1<=len(profiles)<=80:raise ValueError('每次最多 80 箱')
    parsed=[]
    for pair in profiles:
        if len(pair)!=2:raise ValueError('需要两次扫描')
        item=[]
        for trace in pair:
            a=np.array(trace,dtype=float) if len(trace) else np.empty((0,4))
            if a.ndim!=2 or a.shape[1]!=4 or len(a)>500 or not np.isfinite(a).all():
                raise ValueError('无效读数')
            if len(a) and (max(abs(a[:,1]-CENTER))>body['rail']/2+.001 or (np.diff(a[:,1])>=0).any()
                          or np.abs(a).max()>1000):
                raise ValueError('无效扫描轨迹')
            item.append(a)
        parsed.append(item)
    with LOCK:return {'results':predict(parsed,body['rail'])}


class Handler(BaseHTTPRequestHandler):
    def send_body(self,b,mime,status=200):
        self.send_response(status)
        self.send_header('Content-Type',mime if mime.startswith('image') else mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(b)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.end_headers()
        self.wfile.write(b)

    def reply(self,obj,status=200):
        self.send_body(json.dumps(obj,allow_nan=False,separators=(',',':')).encode(),'application/json',status)

    def do_GET(self):
        name=self.path.split('?')[0].lstrip('/')
        if name=='positions':return self.reply(axis_api.COORDS.tolist())
        if name=='status':return self.reply({'name':'rfid-xyz-studio','xy':True,'reader':True,'training':640,'simulation_only':True})
        if not name:name='index.html'
        if name in ('twin.html','warehouse'):name='warehouse.html'
        if name in ('axis.png','compare.png'):return self.send_body((ROOT/name).read_bytes(),'image/png')
        files={'index.html':'text/html','warehouse.html':'text/html','axis.js':'text/javascript','axis.css':'text/css','twin.css':'text/css','THREE-LICENSE.txt':'text/plain',
               'validation.json':'application/json',**{f+'.js':'text/javascript' for f in ['twin','twin-world','three.module.min']}}
        if name not in files:return self.send_error(404)
        self.send_body((ROOT/name).read_bytes(),files[name])

    def do_POST(self):
        if (self.path not in ('/simulate','/predict','/xy/simulate','/xy/parse','/xy/predict') or self.headers.get('Host')!=ADDRESS
              or self.headers.get('Origin')!='http://'+ADDRESS or self.headers.get_content_type()!='application/json'):
            return self.send_error(403)
        try:
            n=int(self.headers.get('Content-Length',0))
            if not 0<n<=8*1024*1024:raise ValueError('无效请求大小')
            body=json.loads(self.rfile.read(n))
            if self.path=='/xy/simulate':return self.reply(axis_api.simulate(body))
            if self.path=='/xy/parse':return self.reply(axis_api.parse_reader(body))
            if self.path=='/xy/predict':
                with LOCK:result=axis_api.predict(body)
                return self.reply(result)
            self.reply(simulation(body) if self.path=='/simulate' else blind(body))
        except (ValueError,TypeError,KeyError,IndexError,OverflowError) as exc:
            self.reply({'error':'请检查输入数据 '+str(exc)[:90]},400)
        except Exception:
            import traceback
            traceback.print_exc()
            self.reply({'error':'后端运行失败，请检查模型权重与运行环境'},500)


if __name__=='__main__':
    url='http://'+ADDRESS
    try:
        server=ThreadingHTTPServer(('127.0.0.1',8796),Handler)
    except OSError:
        if not json.load(urlopen(url+'/status',timeout=2)).get('simulation_only'):raise RuntimeError('8796 已被其他服务占用，请先关闭旧服务')
        webbrowser.open(url)
    else:
        print(url)
        if '--open' in sys.argv:webbrowser.open(url)
        try:server.serve_forever()
        except KeyboardInterrupt:server.server_close()
