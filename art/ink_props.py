#!/usr/bin/env python3
"""Ink ornament pass for Yicun's four fictional screen props, not simulation data.

This is an asset-space paint/cut-paper pass on an existing Yicun arms GLB.
No runtime, gameplay, external image, Blender installation or other package
is needed to run it. The names, root transforms and outline extents are a
contract; the source glTF can be rebuilt with the project's Blender generator.
"""
from __future__ import annotations
import argparse
import copy
import json
import math
import struct
from pathlib import Path

ASSET = 'public/assets/v2/arms.glb'
ART_PASS = 'yicun.cut-paper-ink.1'
ROOTS = {'sword', 'spear', 'bow', 'whip'}
# Artist palette in sRGB. glTF COLOR_0 contains normalized *linear* RGB.
PIGMENT = dict(ink='283338', night='37474a', lichen='708a7c', pine='476a61',
               jade='93ab98', moon='d1d5bf', paper='d6c7a0', bamboo='b09e68',
               brass='ba9966', timber='785e49', tea='9c7756', seal='a65747',
               rouge='bf705b', mulberry='743e3a', rind='b7bc94', wash='95a79a')


def color(name):
    return tuple(int(PIGMENT.get(name, name)[i:i + 2], 16) / 255 for i in (0, 2, 4))


def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def linear8(rgb):
    return tuple(max(0, min(255, round((c / 12.92 if c < .04045 else ((c + .055) / 1.055)**2.4) * 255))) for c in rgb) + (255,)


def normal(a, b, c):
    u, v = [b[i]-a[i] for i in range(3)], [c[i]-a[i] for i in range(3)]
    n = [u[(i+1)%3]*v[(i+2)%3]-u[(i+2)%3]*v[(i+1)%3] for i in range(3)]
    l = math.sqrt(sum(i*i for i in n))
    return tuple(i/l for i in n) if l > 2e-10 else None


def decode(raw):
    if len(raw) < 28 or struct.unpack_from('<4sII', raw) != (b'glTF', 2, len(raw)):
        raise ValueError('not a complete GLB 2.0 file')
    size, typ = struct.unpack_from('<I4s', raw, 12)
    bsize, btyp = struct.unpack_from('<I4s', raw, 20+size)
    if typ != b'JSON' or btyp != b'BIN\x00' or 28 + size + bsize != len(raw):
        raise ValueError('expected one JSON and one BIN chunk')
    doc = json.loads(raw[20:20+size])
    b = raw[28+size:]
    return doc, b


FORMATS = {5121:'B', 5123:'H', 5125:'I', 5126:'f'}
SIZES = {'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}


def values(doc, buf, i):
    a = doc['accessors'][i]
    bv = doc['bufferViews'][a['bufferView']]
    fmt = struct.Struct('<' + SIZES[a['type']] * FORMATS[a['componentType']])
    offset = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
    stride = bv.get('byteStride', fmt.size)
    return [fmt.unpack_from(buf, offset + k * stride) for k in range(a['count'])]


class Writer:
    def __init__(self, doc):
        self.doc, self.buf = doc, bytearray()
        doc['bufferViews'], doc['accessors'] = [], []

    def add(self, vals, typ, dtype, target, bounds=False, normalized=False):
        fmt = struct.Struct('<' + SIZES[typ] * FORMATS[dtype])
        self.buf.extend(b'\x00' * (-len(self.buf) % 4))
        start = len(self.buf)
        for val in vals:
            self.buf.extend(fmt.pack(*val))
        bv = self.doc['bufferViews']
        bv.append(dict(buffer=0, byteOffset=start, byteLength=len(self.buf)-start, target=target))
        a = dict(bufferView=len(bv)-1, componentType=dtype, count=len(vals), type=typ)
        if bounds:
            a.update(min=list(map(min, zip(*vals))), max=list(map(max, zip(*vals))))
        if normalized:
            a['normalized'] = True
        ac = self.doc['accessors']
        ac.append(a)
        return len(ac)-1

    def encode(self):
        self.doc['buffers'] = [{'byteLength':len(self.buf)}]
        self.buf.extend(b'\x00' * (-len(self.buf) % 4))
        j = json.dumps(self.doc, ensure_ascii=True, separators=(',', ':'), allow_nan=False).encode()
        j += b' ' * (-len(j) % 4)
        return struct.pack('<4sIII4s', b'glTF', 2, 28+len(j)+len(self.buf), len(j), b'JSON') + j + struct.pack('<I4s', len(self.buf), b'BIN\x00') + self.buf


class Brush:
    """One material and one primitive per original mesh, regardless of ink bands."""
    def __init__(self):
        self.positions, self.normals, self.colors, self.indices, self.seen = [], [], [], [], {}

    def tri(self, points, norms=None, inks=None):
        auto = normal(*points)
        if auto is None:
            return
        for i, pos in enumerate(points):
            # Round to actual binary32 before storing accessor min/max metadata.
            pos = struct.unpack('<3f', struct.pack('<3f', *pos))
            n = tuple(round(v, 6) for v in (norms[i] if norms else auto))
            c = linear8(inks[i])
            k = (pos, n, c)
            index = self.seen.get(k)
            if index is None:
                index = len(self.positions)
                self.seen[k] = index
                self.positions.append(pos); self.normals.append(n); self.colors.append(c)
            self.indices.append((index,))

    def face(self, coords, inks):
        if isinstance(inks, str):
            inks = [color(inks)] * len(coords)
        for i in range(1, len(coords)-1):
            self.tri([coords[0],coords[i],coords[i+1]], inks=[inks[0],inks[i],inks[i+1]])

    def emit(self, writer):
        return {'attributes': {'POSITION':writer.add(self.positions,'VEC3',5126,34962,True),
                               'NORMAL':writer.add(self.normals,'VEC3',5126,34962),
                               'COLOR_0':writer.add(self.colors,'VEC4',5121,34962,normalized=True)},
                'indices':writer.add(self.indices,'SCALAR',5123,34963), 'material':0}


def split(poly, measure):
    """Bisect a triangle/poly in its own plane. Never overlay coplanar decals."""
    positive, negative = [], []
    prev, a = poly[-1], measure(poly[-1][0])
    for cur in poly:
        b = measure(cur[0])
        if (a > 1e-9 and b < -1e-9) or (a < -1e-9 and b > 1e-9):
            t = a/(a-b)
            x = tuple(mix(prev[i],cur[i],t) for i in (0,1))
            positive.append(x); negative.append(x)
        if b >= -1e-9: positive.append(cur)
        if b <= 1e-9: negative.append(cur)
        prev, a = cur, b
    return positive, negative


def stamp(polys, outline, uv, pigment):
    # A convex, counter-clockwise paper shape. Reject its bbox first; unchanged
    # faces do not acquire extra subdivisions behind a distant decoration.
    if sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(outline,outline[1:]+outline[:1])) < 0:
        outline = list(reversed(outline))
    xlim, ylim = zip(*outline); stamped=[]
    for poly, under in polys:
        ux,uy = zip(*(uv(v[0]) for v in poly))
        if min(ux)>=max(xlim)-1e-8 or max(ux)<=min(xlim)+1e-8 or min(uy)>=max(ylim)-1e-8 or max(uy)<=min(ylim)+1e-8:
            stamped.append((poly,under));continue
        inside=poly; outside=[]
        for (x,y),(nx,ny) in zip(outline,outline[1:]+outline[:1]):
            def side(p):
                u,v=uv(p); return (nx-x)*(v-y)-(ny-y)*(u-x)
            if max(side(t[0]) for t in inside) <= 1e-8:
                inside=[];break
            if min(side(t[0]) for t in inside) >= -1e-8: continue
            inside, edge=split(inside,side)
            if len(edge)>=3: outside.append((edge,under))
            if len(inside)<3: break
        if len(inside)>=3:
            stamped.extend(outside); stamped.append((inside,pigment))
        else:
            stamped.append((poly,under))
    return stamped


def contour(lo, hi):
    def map_point(p): return tuple(lo[i]+(hi[i]-lo[i])*c for i,c in enumerate(p))
    def unit(p): return tuple((c-lo[i])/max(hi[i]-lo[i],1e-12) for i,c in enumerate(p))
    return map_point,unit


def cloud_fold(brush, point):
    # A cut-paper cloud silhouette, sampled across the old box only.
    rows=[(0,.38,.64),(.045,.55,.90),(.15,.44,.72),(.28,.27,.56),
          (.39,.23,.63),(.47,.06,.97),(.5,0,1),(.53,.06,.97),(.61,.23,.63),
          (.72,.27,.56),(.85,.44,.72),(.955,.55,.90),(1,.38,.64)]
    for y,s in [(1,1),(0,-1)]:
        for i,((x,a,b),(xx,aa,bb)) in enumerate(zip(rows,rows[1:])):
            for t,tt,pigm in [(0,.23,'ink'),(.23,.72,'pine'),(.72,.81,'brass'),(.81,1,'wash')]:
                def h(u,v,w):
                    return point((u,y,v+w[0]*(w[1]-v)))
                corners=[h(x,a,(t,b)),h(xx,aa,(t,bb)),h(xx,aa,(tt,bb)),h(x,a,(tt,b))]
                brush.face(corners if s<0 else corners[::-1],pigm)
    for i,((x,a,b),(xx,aa,bb)) in enumerate(zip(rows,rows[1:])):
        for side,pigm in [(0,'night'),(1,'jade')]:
            v,vv=(a,aa) if side==0 else (b,bb)
            corners=[point((x,0,v)),point((xx,0,vv)),point((xx,1,vv)),point((x,1,v))]
            brush.face(corners[::-1] if side==0 else corners,pigm)
    for x,a,b in [rows[0],rows[-1]]:
        corners=[point((x,0,a)),point((x,1,a)),point((x,1,b)),point((x,0,b))]
        brush.face(corners if x>0 else corners[::-1],'brass')


def folded_tags(brush, point):
    # Three paper slips folded in different directions. A broad strip and two
    # gaps read as a single brushstroke from the gameplay camera.
    strands=[
      ([ (.46,.98,.76,.13),(.37,.71,.69,.15),(.21,.44,.42,.14),(.16,.12,.24,.12),(.04,.04,.09,.02)], 'seal','mulberry'),
      ([ (.50,1,.78,.11),(.54,.73,.79,.15),(.60,.47,.54,.17),(.52,.21,.33,.13),(.60,0,.18,.02)], 'rouge','seal'),
      ([ (.55,.97,.75,.08),(.64,.77,.57,.12),(.78,.56,.45,.12),(.83,.39,.41,.1),(.96,.19,.26,.012)], 'brass','tea')
    ]
    for rows,light,dark in strands:
        grid=[]
        for cx,cy,cz,width in rows:
            grid.append([point((max(0,min(1,cx-width)),cy,cz)),point((cx,cy,min(1,cz+.13))),
                         point((max(0,min(1,cx+width)),cy,cz))])
        for line,(a,b) in enumerate(zip(grid,grid[1:])):
            for k,pigm in [(0,light),(1,dark)]:
                brush.face([a[k],b[k],b[k+1],a[k+1]],pigm if line!=0 else 'mulberry')


def bamboo_seal(brush, point):
    # A faceted, folded-paper seal in the old flat centre ornament's box.
    # The existing arch, virtual string and socket are deliberately untouched.
    rows=[(0,.36,'ink'),(.11,.60,'pine'),(.25,.76,'lichen'),(.35,.68,'brass'),
          (.43,.82,'jade'),(.52,1,'pine'),(.64,.71,'paper'),(.73,.77,'pine'),
          (.86,.55,'night'),(1,.30,'brass')]
    rings=[]
    for z,r,_ in rows:
        rings.append([point((.5+.5*r*math.cos(j*math.tau/8),.5+.5*r*math.sin(j*math.tau/8),z))
                      for j in range(8)])
    for i,(a,b) in enumerate(zip(rings,rings[1:])):
        c=rows[i][2]
        for j in range(8):
            k=(j+1)%8
            pigment=mix(color(c),color('night'),.28 if (j+i)%5==1 else .04)
            brush.face([a[j],a[k],b[k],b[j]],[pigment]*4)
    brush.face(list(reversed(rings[0])),'night')
    brush.face(rings[-1],'brass')


def dry_ink_tabs(brush,point):
    # A pair of paper slivers breaks up the otherwise thin printed line. Kept
    # within the old rope's own cell, these are flat stage ornaments, not physics.
    strips=[
      ([(.066,.28,.028,.011),(.16,.36,.063,.032),(.30,.40,.086,.046),
        (.44,.38,.107,.042),(.52,.39,.139,.007)],'seal','mulberry'),
      ([(.071,.27,.033,.009),(.14,.30,.077,.023),(.22,.30,.119,.034),
        (.30,.33,.145,.027),(.36,.32,.176,.004)],'bamboo','pine')]
    for rows,light,dark in strips:
        grid=[[point((x-w,y,z)),point((x,y+.10,z)),point((x+w,y,z))]
              for x,y,z,w in rows]
        for a,b in zip(grid,grid[1:]):
            for k,c in [(0,light),(1,dark)]:brush.face([a[k],b[k],b[k+1],a[k+1]],c)


def facets(pos, norms, idx):
    """Restore a convex quad before splitting its paint: fewer redundant vertices
    along a diagonal, with exactly the same original planar surface."""
    at=0
    while at<len(idx):
        tri=idx[at:at+3]; at+=3
        if at+3<=len(idx):
            other=idx[at:at+3]; union=set(tri+other)
            if len(union)==4 and len({tuple(round(c,5) for c in norms[i]) for i in union})==1:
                edges=[(a,b) for t in (tri,other) for a,b in zip(t,t[1:]+t[:1])]
                boundary={a:b for a,b in edges if (b,a) not in edges}
                if len(boundary)==4:
                    contour=[tri[0]]
                    while len(contour)<4 and boundary.get(contour[-1]) not in contour:
                        contour.append(boundary[contour[-1]])
                    if len(contour)==4 and boundary.get(contour[-1])==contour[0]:
                        ns=[normal(*(pos[contour[(i+k)%4]] for k in (0,1,2))) for i in range(4)]
                        if ns[0] is not None and all(n is not None and sum(u*v for u,v in zip(ns[0],n))>.99999 for n in ns):
                            yield contour;at+=3;continue
        yield tri


def paint_original(name, pos, norms, idx):
    mesh=Brush()
    lo=tuple(map(min,zip(*pos)));hi=tuple(map(max,zip(*pos))); point,unit=contour(lo,hi)
    if name=='sword_guard':
        cloud_fold(mesh,point);return mesh
    if name=='bow_grip_wrap':
        bamboo_seal(mesh,point);return mesh
    if name=='spear_tassel':
        folded_tags(mesh,point);return mesh
    def uv(p):
        u,v,w=unit(p);return (u,w)
    def axis(p):
        u,v,w=unit(p)
        if name.startswith('bow') and name!='bow_grip_wrap':return v
        # The offset on grip surfaces is a decorative slanted ink print.
        if name in ('sword_grip','whip_grip'):
            return .81*w+.13*u+.06*v
        return w
    # (start, pigment) painted on existing geometry; ink remains dry and matte.
    bands={
      'spear_shaft':[(0,'pine'),(.046,'brass'),(.056,'night'),(.15,'timber'),(.60,'tea'),(.825,'night'),(.865,'brass'),(.879,'pine'),(.941,'mulberry'),(.962,'seal')],
      'sword_grip':[(0,'brass'),(.10,'ink'),(.20,'pine'),(.31,'night'),(.35,'jade'),(.39,'pine'),(.51,'night'),(.55,'jade'),(.59,'pine'),(.73,'night'),(.81,'brass'),(.85,'ink')],
      'whip_grip':[(0,'mulberry'),(.1,'brass'),(.16,'night'),(.24,'mulberry'),(.39,'seal'),(.445,'night'),(.59,'mulberry'),(.65,'brass'),(.7,'ink'),(.85,'mulberry')],
      'bow_stave':[(0,'pine'),(.09,'bamboo'),(.132,'night'),(.159,'rind'),(.18,'bamboo'),(.31,'pine'),(.335,'paper'),(.35,'lichen'),(.42,'jade'),(.58,'jade'),(.65,'lichen'),(.665,'paper'),(.689,'pine'),(.82,'bamboo'),(.841,'rind'),(.868,'night'),(.91,'bamboo'),(.974,'pine')],
      'whip_rope':[(0,'ink'),(.088,'mulberry'),(.122,'brass'),(.143,'night'),(.28,'jade'),(.314,'ink'),(.42,'seal'),(.446,'ink'),(.59,'rind'),(.626,'night'),(.754,'seal'),(.783,'night'),(.86,'jade'),(.895,'ink'),(.96,'mulberry')],
      'spear_leaf':[(0,'night'),(.14,'pine'),(.42,'jade'),(.93,'paper')],
      'whip_ferrule':[(0,'night'),(.23,'brass'),(.55,'seal')],
      'whip_pommel':[(0,'night'),(.38,'brass'),(.61,'seal')],
      'bow_nock':[(0,'night'),(.38,'brass'),(.64,'pine')],
      'bow_nock.001':[(0,'pine'),(.36,'brass'),(.62,'night')],
      'whip_tip':[(0,'paper'),(.27,'brass'),(.38,'pine')],
    }
    marks=bands.get(name,[])
    # Three brush-shaped panes and an off-centre seal. These are decorative
    # shapes, not grooves/edges. Stamping partitions existing triangles exactly.
    sword_stamps=[
      ([(0,.01),(.40,.01),(.52,.61),(.33,.77)],'lichen'),
      ([(.18,.11),(.81,.03),(.82,.053),(.26,.154)],'night'),
      ([(.20,.18),(.82,.099),(.74,.137),(.26,.21)],'paper'),
      ([(.25,.25),(.65,.204),(.56,.235)],'pine'),
      ([(.61,.28),(.78,.294),(.735,.333),(.58,.318)],'seal'),
      ([(.66,.291),(.72,.296),(.69,.32),(.63,.317)],'paper'),
      ([(.22,.78),(.49,.61),(.56,.62)],'moon'),
    ]
    for ids in facets(pos,norms,idx):
        if not normal(*(pos[i] for i in ids[:3])): continue
        tri=[(pos[i],norms[i]) for i in ids]
        polys=[(tri,marks[0][1] if marks else None)]
        if marks:
            remaining=tri;polys=[]
            for i,(t,pigm) in enumerate(marks):
                if len(remaining)<3:break
                if i+1==len(marks):
                    polys.append((remaining,pigm));break
                cut=marks[i+1][0]
                vals=[axis(v[0])-cut for v in remaining]
                if max(vals)<=1e-9:polys.append((remaining,pigm));break
                if min(vals)>=-1e-9:continue
                remaining,below=split(remaining,lambda p:axis(p)-cut)
                if len(below)>=3:polys.append((below,pigm))
        if name=='sword_forged_blade' and abs(tri[0][1][1])>.85:
            for shape,pigm in sword_stamps:polys=stamp(polys,shape,uv,pigm)
        for poly,pigm in polys:
            def tint(v):
                u,h,t=unit(v[0]); n=v[1]
                if pigm is not None:base=color(pigm)
                elif name=='sword_forged_blade':
                    base=mix(color('wash'),color('moon'),.18+.68*u)
                else:base=color('moon')
                # Lift the light side slightly; avoid metallic highlights.
                factor=max(0,min(1,.40+.25*n[0]+.15*n[1]+.12*t))
                return mix(base,color('paper'),(.02+.055*factor))
            for i in range(1,len(poly)-1):
                vertices=[poly[0],poly[i],poly[i+1]]
                mesh.tri([x[0] for x in vertices],[x[1] for x in vertices],[tint(v) for v in vertices])
    if name=='whip_rope':dry_ink_tabs(mesh,point)
    return mesh


def compile_glb(raw):
    doc,buf=decode(raw)
    if doc.get('asset',{}).get('extras',{}).get('inkPass')==ART_PASS:
        raise ValueError('already painted; use art/reference/arms-unpainted.glb or a fresh Blender export')
    root_names={doc['nodes'][n]['name'] for n in doc['scenes'][doc.get('scene',0)]['nodes']}
    if root_names!=ROOTS:raise ValueError(f'unexpected prop roots: {root_names!r}')
    if ('images' in doc or 'animations' in doc or 'skins' in doc or len(doc['buffers'])!=1):
        raise ValueError('unexpected inputs for prop-only pass')
    # Blender 4.x and 5.x export exactly the same named surfaces in a different
    # object order. Reindex them once, without changing any transform/hierarchy;
    # either exporter can then produce the same deterministic painted binary.
    roots=sorted(doc['scenes'][doc.get('scene',0)]['nodes'],key=lambda i:doc['nodes'][i]['name'])
    ordering=[]
    for r in roots:
        kids=sorted(doc['nodes'][r]['children'],key=lambda i:doc['nodes'][i]['name'])
        if any('children' in doc['nodes'][i] for i in kids):
            raise ValueError('unexpected nested prop hierarchy')
        ordering.extend(kids+[r])
    if sorted(ordering)!=list(range(len(doc['nodes']))):raise ValueError('unreferenced or shared prop node')
    remap={n:i for i,n in enumerate(ordering)}
    mesh_order=sorted(range(len(doc['meshes'])),key=lambda i:doc['meshes'][i]['name'])
    mesh_remap={n:i for i,n in enumerate(mesh_order)}
    out=copy.deepcopy(doc); writer=Writer(out); newmeshes=[]
    out['nodes']=[out['nodes'][idx] for idx in ordering]
    for node in out['nodes']:
        if 'children' in node:node['children']=sorted(remap[n] for n in node['children'])
        if 'mesh' in node:node['mesh']=mesh_remap[node['mesh']]
    out['scenes'][out.get('scene',0)]['nodes']=[remap[n] for n in roots]
    out['asset']['generator']='Yicun ink_props.py / cut-paper ink v1'
    out['asset'].setdefault('extras',{})['inkPass']=ART_PASS
    linen=None
    for mi in mesh_order:
        m=doc['meshes'][mi]; name=m['name']
        if len(m['primitives'])!=1:raise ValueError(f'unexpected batches: {name}')
        p=m['primitives'][0]; a=p['attributes']
        if set(a)!={'POSITION','NORMAL'}:raise ValueError(f'unexpected source attributes: {name}')
        pos=values(doc,buf,a['POSITION']);norms=values(doc,buf,a['NORMAL']);idx=values(doc,buf,p['indices'])
        if name=='bow_string':
            # The game toggles this exact mesh in favour of its dynamic line.
            linen=doc['materials'][p['material']]
            n={'attributes':{'POSITION':writer.add(pos,'VEC3',5126,34962,True),
                             'NORMAL':writer.add(norms,'VEC3',5126,34962)},
               'indices':writer.add(idx,'SCALAR',5123,34963),'material':1}
        else:n=paint_original(name,pos,norms,[i[0] for i in idx]).emit(writer)
        newmeshes.append({'name':name,'primitives':[n]})
    if linen is None:raise ValueError('missing dynamic bow_string contract')
    out['meshes']=newmeshes
    out['materials']=[{'name':'four-ink-chapters','doubleSided':True,
                       'pbrMetallicRoughness':{'baseColorFactor':[1,1,1,1],
                                               'metallicFactor':0,'roughnessFactor':.84}},
                      linen]
    return writer.encode()


def decorate_file(src, dst):
    result=compile_glb(Path(src).read_bytes())
    Path(dst).write_bytes(result)
    return len(result)


def main():
    cli=argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--input',type=Path,help='freshly exported, unpainted arms GLB')
    cli.add_argument('--output',type=Path,default=Path(ASSET))
    args=cli.parse_args()
    base=args.input or Path(__file__).resolve().with_name('reference') / 'arms-unpainted.glb'
    data=base.read_bytes()
    args.output.write_bytes(compile_glb(data))
    print(f'Wrote {args.output} ({args.output.stat().st_size:,} bytes, 4 graphic props)')


if __name__=='__main__':main()
