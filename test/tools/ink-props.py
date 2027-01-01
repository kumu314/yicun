"""Offline regression check for the four fictional props. Python 3 standard library."""
import hashlib
import json
import math
import runpy
from pathlib import Path

ROOT=Path(__file__).resolve().parents[2]
tool=runpy.run_path(str(ROOT/'art/ink_props.py'))
source=(ROOT/'art/reference/arms-unpainted.glb').read_bytes()
output=(ROOT/'public/assets/v2/arms.glb').read_bytes()
old,oldbytes=tool['decode'](source)
new,newbytes=tool['decode'](output)
assert tool['compile_glb'](source)==output,'nonreproducible final GLB'
assert tool['compile_glb'](source)==tool['compile_glb'](source)
try:tool['compile_glb'](output)
except ValueError as exc:assert 'already painted' in str(exc)
else:raise AssertionError('double pass unexpectedly succeeded')
for k in ('scene','scenes','nodes'):
    assert old[k]==new[k],f'{k}: names, parenting or transforms changed'
assert not any(k in new for k in ('images','textures','animations','skins','extensionsRequired'))
assert len(new['materials'])==2 and all('uri' not in b for b in new['buffers'])
assert len(old['meshes'])==len(new['meshes'])==17
assert len(new['nodes'])==21
meshes={}
totals=[0,0]
def sample(doc,buf,primitive,semantic):
    acc=primitive['attributes'][semantic] if semantic!='indices' else primitive['indices']
    return tool['values'](doc,buf,acc)

for i,(m,n) in enumerate(zip(old['meshes'],new['meshes'])):
    assert m['name']==n['name']
    assert len(m['primitives'])==len(n['primitives'])==1
    p,q=m['primitives'][0],n['primitives'][0]
    name=n['name']
    boxes=[]; areas=[]
    for j,(doc,buf,prim) in enumerate(((old,oldbytes,p),(new,newbytes,q))):
        ps=sample(doc,buf,prim,'POSITION'); ns=sample(doc,buf,prim,'NORMAL'); order=[v[0] for v in sample(doc,buf,prim,'indices')]
        assert len(order)%3==0 and min(order)>=0 and max(order)<len(ps)
        assert len(ns)==len(ps) and all(math.isfinite(x) for row in ps+ns for x in row)
        assert all(abs(math.sqrt(sum(x*x for x in v))-1)<.001 for v in ns)
        boxes.append([tuple(map(min,zip(*ps))),tuple(map(max,zip(*ps)))])
        area=0
        for a,b,c in zip(order[::3],order[1::3],order[2::3]):
            u=[y-x for x,y in zip(ps[a],ps[b])]; v=[y-x for x,y in zip(ps[a],ps[c])]
            norm=math.sqrt(sum((u[(k+1)%3]*v[(k+2)%3]-u[(k+2)%3]*v[(k+1)%3])**2 for k in range(3)))
            assert norm>1e-11,(name,'degenerate triangle')
            area+=norm/2
        areas.append(area)
        totals[j]+=len(order)//3
    if name not in ('spear_tassel','sword_guard'):
        assert boxes[0]==boxes[1],(name,'outline bounds changed')
        if name=='whip_rope':
            # Retain all original artwork landmarks; only two paint tags add area.
            assert set(sample(old,oldbytes,p,'POSITION'))<=set(sample(new,newbytes,q,'POSITION'))
            assert 1 < areas[1]/areas[0] < 1.20,(name,areas)
        elif name!='bow_grip_wrap':assert abs(areas[1]/areas[0]-1)<.0001,(name,'base surface changed')
    if name=='bow_string':
        for k in ('POSITION','NORMAL','indices'):
            assert sample(old,oldbytes,p,k)==sample(new,newbytes,q,k)
        assert old['materials'][p['material']]==new['materials'][q['material']]
    else:
        ca=q['attributes']['COLOR_0']; c=new['accessors'][ca]
        assert (c['normalized'],c['componentType'],c['count'])==(True,5121,len(ps))
        assert q['material']==0
    meshes[i]=boxes
assert {new['nodes'][r]['name'] for r in new['scenes'][0]['nodes']}==tool['ROOTS']
bbox_error={}
for r in new['scenes'][0]['nodes']:
    node=new['nodes'][r]
    children=[new['nodes'][r]['mesh'] for r in node['children']]
    b=[[tuple(map(min,zip(*(meshes[i][j][0] for i in children)))),
        tuple(map(max,zip(*(meshes[i][j][1] for i in children))))] for j in (0,1)]
    max_error=max(abs(y-x) for v,w in zip(*b) for x,y in zip(v,w))
    assert max_error<=1e-6,(node['name'],'root extent changed',max_error)
    bbox_error[node['name']]=max_error
print(json.dumps({'sourceSHA256':hashlib.sha256(source).hexdigest(),'resultSHA256':hashlib.sha256(output).hexdigest(),
                  'baselineBytes':len(source),'resultBytes':len(output),'baselineTriangles':totals[0],'resultTriangles':totals[1],
                  'nodes':len(new['nodes']),'meshBatches':len(new['meshes']),'materials':len(new['materials']),
                  'maxAbsoluteRootBoundsDeviation':bbox_error,'embeddedImages':0,'passed':True},indent=2))
