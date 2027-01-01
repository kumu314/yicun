"""Author 《一寸》's station from meter-space forms (Y-up). No textures, downloads or third-party meshes.
Run 'node art/build-station.mjs'; Blender can also call build(path, yard_contract) directly.
The camera and collision-reference mesh names are part of the game interface.
"""
import json
import math
import struct
from pathlib import Path

TAU = math.tau

def rgb(hexcode):
    return tuple(int(hexcode[i:i+2], 16) for i in (0, 2, 4))

def mix(a, b, v):
    return tuple(round(x + (y-x)*v) for x,y in zip(a,b))

def col(v):
    return rgb(v) if isinstance(v, str) else v

def tint(color, value):
    return tuple(min(255,max(0,round(n*value))) for n in col(color))

def unit(v):
    length=math.sqrt(sum(n*n for n in v))
    return tuple(n/length for n in v) if length else (0,1,0)

def sub(a,b): return tuple(x-y for x,y in zip(a,b))
def cross(a,b): return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def linear8(n):
    x=n/255
    return round(255*(x/12.92 if x<=.04045 else ((x+.055)/1.055)**2.4))

class Batch:
    def __init__(self,name):
        self.name=name; self.pos=[]; self.norm=[]; self.color=[]; self.ind=[]; self.unique={}
    def face(self,points,shade,vertex_shades=None):
        if len(points)<3: return
        normal=tuple(round(x,6) for x in unit(cross(sub(points[1],points[0]),sub(points[2],points[0]))))
        c=tuple(linear8(x) for x in col(shade))+(255,)
        ids=[]
        for ordinal,pt in enumerate(points):
            if vertex_shades is not None:
                c=tuple(linear8(x) for x in col(vertex_shades[ordinal]))+(255,)
            p=tuple(round(x,5) for x in pt)
            key=(p,normal,c); i=self.unique.get(key)
            if i is None:
                i=len(self.pos);self.unique[key]=i; self.pos.append(p);self.norm.append(normal);self.color.append(c)
            ids.append(i)
        for i in range(1,len(ids)-1): self.ind.extend((ids[0],ids[i],ids[i+1]))
    def box(self,lo,hi,c,top=True):
        x,y,z=lo;X,Y,Z=hi
        q=[(x,y,z),(X,y,z),(X,y,Z),(x,y,Z),(x,Y,z),(X,Y,z),(X,Y,Z),(x,Y,Z)]
        for ids in [(0,1,2,3),(4,7,6,5),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)]:
            if top or ids!=(4,7,6,5):self.face([q[i] for i in ids],c)
    def floor(self,x0,z0,x1,z1,y,c):
        self.face([(x0,y,z0),(x0,y,z1),(x1,y,z1),(x1,y,z0)],c)
    def drum(self,x,z,levels,n,c):
        # Elliptical rings keep exact axis extrema for n divisible by 4.
        rr=[[(x+rx*math.cos(TAU*i/n),y,z+rz*math.sin(TAU*i/n)) for i in range(n)] for y,rx,rz in levels]
        self.face(rr[0],c)
        for j,(a,b) in enumerate(zip(rr,rr[1:])):
            for i in range(n):
                k=(i+1)%n
                self.face([a[i],b[i],b[k],a[k]],tint(c,(.96,1.02,1.0,1.03)[(i+j)%4]))
        self.face(rr[-1][::-1],c)
    def slab(self,x0,x1,z0,z1,y,h,c):
        self.box((x0,y,z0),(x1,y+h,z1),c)

def write_glb(path, batches):
    buf=bytearray(); views=[]; access=[]; meshes=[]; nodes=[]
    def attr(vals,typ,arity,kind,target,normalized=False,bounds=False):
        while len(buf)%4:buf.append(0)
        off=len(buf); form={'f':5126,'B':5121,'H':5123,'I':5125}[typ]
        sb=struct.Struct('<'+str(arity)+typ)
        for row in vals: buf.extend(sb.pack(*row))
        views.append({'buffer':0,'byteOffset':off,'byteLength':len(buf)-off,'target':target})
        a={'bufferView':len(views)-1,'componentType':form,'count':len(vals),'type':kind}
        if normalized: a['normalized']=True
        if bounds:
            a['min']=list(map(min,zip(*vals)));a['max']=list(map(max,zip(*vals)))
        access.append(a);return len(access)-1
    for b in batches:
        if not b.ind:continue
        pos=attr(b.pos,'f',3,'VEC3',34962,bounds=True); normals=attr(b.norm,'f',3,'VEC3',34962)
        colors=attr(b.color,'B',4,'VEC4',34962,True); idx=attr([[i] for i in b.ind], 'H' if len(b.pos)<65536 else 'I',1,'SCALAR',34963)
        prim={'attributes':{'POSITION':pos,'NORMAL':normals,'COLOR_0':colors},'indices':idx,'material':0}
        nodes.append({'mesh':len(meshes),'name':b.name}); meshes.append({'name':b.name,'primitives':[prim]})
    f={'asset':{'version':'2.0','generator':'Yicun / Post Road, carved station geometry'},'scene':0,
       'scenes':[{'nodes':list(range(len(nodes)))}],'nodes':nodes,'meshes':meshes,'accessors':access,'bufferViews':views,
       'buffers':[{'byteLength':len(buf)}], 'materials':[{'name':'station-mineral-pigments','doubleSided':True,
       'pbrMetallicRoughness':{'baseColorFactor':[1,1,1,1],'metallicFactor':0,'roughnessFactor':.95}}]}
    raw=json.dumps(f,separators=(',',':')).encode(); raw+=b' '*((-len(raw))%4);buf.extend(b'\0'*((-len(buf))%4))
    Path(path).write_bytes(struct.pack('<4sII',b'glTF',2,28+len(raw)+len(buf))+struct.pack('<I4s',len(raw),b'JSON')+raw+struct.pack('<I4s',len(buf),b'BIN\0')+buf)
    return len(batches),sum(len(b.ind)//3 for b in batches)

def build(path,contract):
    batches=[]
    def group(name):
        g=Batch(name);batches.append(g);return g
    yard=contract['yard']
    x0,x1,z0,z1=yard['minX'],yard['maxX'],yard['minZ'],yard['maxZ']
    ground=group('mountain-road-batch');ground.box((-60,-.545,-55),(60,-.095,55),'8d9686')
    # Quiet, unbroken fighting area. Its geometry never rises above the canonical y=0 plane.
    g=group('courtyard');g.box((x0,-.17,z0),(x1,0,z1),'b9ad90',top=False)
    # Baked contact wash, not a per-frame shadow map or a layer fighting with the ground.
    # Sun direction is the in-game (-.5,-1,+.4); the longest shadow stays behind the gate.
    def wash(x,z):
        def boxshadow(cx,cz,halfX,halfZ,soft):
            d=math.hypot(max(0,abs(x-cx)-halfX),max(0,abs(z-cz)-halfZ))
            return math.exp(-(d/soft)**2)
        k=.993+.011*math.sin(x*.76+z*.21)+.010*math.sin(z*.81-x*.18)
        wt=.15*boxshadow(-1.5,5.12,2.92,.83,.58)+.19*boxshadow(-4.18,.82,.26,2.08,.36)
        for pos in [-2,2]:wt+=.10*boxshadow(pos-.31,4.18,.34,.34,.43)
        return tint(mix(rgb('c3b696'),rgb('797b69'),min(.52,wt)),k)
    nx,nz=36,24
    for ix in range(nx):
        for iz in range(nz):
            x=x0+(x1-x0)*ix/nx; X=x0+(x1-x0)*(ix+1)/nx; z=z0+(z1-z0)*iz/nz; Z=z0+(z1-z0)*(iz+1)/nz
            q=[(x,0,z),(x,0,Z),(X,0,Z),(X,0,z)]
            g.face(q,'c3b696',[wash(a,c) for a,_,c in q])
    trail=group('yard-pavement')
    flag=['b3b19b','adae98','bab8a0','b9b8a1','b2b29c']
    # Hand-laid margin stones, just a millimetre above grade, well below shadow / attack guides.
    for side in [-1,1]:
        for i in range(11):
            xa=x0+.16+i*(x1-x0-.32)/11; xb=x0+.16+(i+1)*(x1-x0-.32)/11-.026
            za=z1-.47 if side==1 else z0+.15
            trail.floor(xa,za,xb,za+.3,.0011,flag[(i*7+side)%5])
        for i in range(8):
            za=z0+.53+i*(z1-z0-1.06)/8
            xa=x0+.15 if side==-1 else x1-.45
            trail.floor(xa,za,xa+.29,za+(z1-z0-1.06)/8-.027,.0011,flag[(i*3+side)%5])
    # Two worn wheel ruts lead the eye to the gate, with no threshold or visible hazard in the central yard.
    for side in [-1,1]:
        for j in range(8):
            z=-5.7+j*1.51; x=side*(2.80+.042*math.sin(j*4+side));w=.052+.014*math.cos(j)
            zz=z+.90+.29*math.cos(j*.72+side); rut=['bcae90','bbae92','c1b296'][j%3]
            q=[(x-w,.001,z),(x-w*.75,.001,zz-.12),(x-w*.3,.001,zz),(x+w*.65,.001,zz-.04),(x+w,.001,z+.10)]
            trail.face(q,rut)
    # Fine worn limestone/soil marks toward the margins (no alpha, decals or floating stepping blocks).
    for i in range(32):
        side=(-1 if i%2 else 1); xx=side*(4.8+3.6*((i*29)%31)/31);zz=-5.6+11*((i*13)%31)/31
        le=.10+.30*((i*7)%17)/17; ww=.014+.025*(i%4)
        shade=['c0b493','c1b493','c1b697','bdb391'][i%4]
        trail.face([(xx,.0015,zz),(xx+le*.30,.0015,zz+.022+ww),(xx+le,.0015,zz+.05),(xx+le*.34,.0015,zz+.017-ww*.17)],shade)
    wood='745a44'; timber='554839';dark='423d35'; cream='bdab85'; tile='52615c'
    # Column/low-wall use the exact obstacle world extrema in the authoritative engine contract.
    for ob in contract['obstacles']:
        x,z,w,h,d=[ob[s] for s in ['x','z','width','height','depth']]; b=group(ob['id'])
        if h>2:
            b.box((x-w/2,0,z-d/2),(x+w/2,.10,z+d/2),'767e72')
            b.drum(x,z,[(.10,w*.5,d*.5),(.16,w*.46,d*.46),(.22,w*.43,d*.43)],8,'92937b')
            b.drum(x,z,[(.22,w*.41,d*.42),(.27,w*.46,d*.46),(2.45,w*.43,d*.43),(2.57,w*.44,d*.44)],8,wood)
            b.drum(x,z,[(2.33,w*.44,d*.44),(2.365,w*.46,d*.46)],8,'76684c')
            b.box((x-w*.48,2.52,z-d*.47),(x+w*.48, h,z+d*.47),timber)
            for k in range(3):
                xx=x-.10+k*.076
                b.face([(xx,.29,z-d*.405),(xx+.009,.29,z-d*.405),(xx+.008,1.28+k*.21,z-d*.406)],'634f40')
        else:
            b.box((x-w/2+.006,0,z-d/2),(x+w/2-.006,h,z+d/2),'777e72')
            # Bias the four faces (not bounds): a cut-limestone body with offset joints and an intact cap.
            for side in [-1,1]:
                xx=x+side*w*.500
                for level in range(3):
                    a=z-d/2+.012;row=0
                    while a<z+d/2-.02:
                        length=.50+.23*math.sin(level*7+row*1.8)**2
                        if level%2 and row==0:length*=.53
                        end=min(a+length,z+d/2-.012);bottom=.025+level*.23;top=bottom+.20
                        # Body is slightly recessed on vertical sides; use inset/end bevel & vertex color instead of decals.
                        pts=[(xx,bottom,a),(xx,bottom,end-.022),(xx,top-.017,end),(xx,top,a+.018)]
                        b.face(pts if side==-1 else pts[::-1],['92988a','929384','919588','8e9588','969a8a'][(row+level*2)%5]);a=end+.018;row+=1
            top=group('wall_coping-batch')
            for i in range(8):
                za=z-d/2+i*d/8+.012;zb=za+d/8-.024
                top.box((x-w/2-.034,h-.005,za),(x+w/2+.034,h+.037,zb),tint('727e71',.96+(i%3)*.026))
    # Layered crossing beam, central plaque and under-eave corbels. Prefix makes these respond to the existing camera fade.
    beam=group('portico-beam');beam.box((-2.825,2.77,3.57),(2.825,3.05,4.23),timber)
    bracket=group('portico-beam-joinery')
    for side in [-1,1]:
        x=2*side
        for i,(ww,yy,hh,depth) in enumerate([(.57,2.54,.13,.45),(.81,2.67,.10,.53),(1.02,2.77,.08,.58)]):
            bracket.box((x-ww/2,yy,3.9-depth/2),(x+ww/2,yy+hh,3.9+depth/2),tint(wood,1-i*.035))
        for dx in [-1,1]:
            p=[(x+dx*.14,2.68),(x+dx*.61,2.82),(x+dx*.61,2.91),(x+dx*.16,2.79)]
            for z in [3.59,4.21]:bracket.face([(xx,yy,z) for xx,yy in p],tint(wood,.93))
    for zz in [3.545,4.232]:
        bracket.box((-2.74,2.80,zz),(2.74,2.827,zz+.016),'a39068')
        bracket.box((-.71,2.72,zz-.02),(.71,3.045,zz+.012),'4d4539')
        bracket.box((-.69,2.742,zz-.03),(.69,2.763,zz+.015),cream)
        bracket.box((-.69,2.994,zz-.03),(.69,3.015,zz+.015),cream)
    # Original hand-cut nameplate: four main strokes of 「一寸」, built as brass inlay, not a font image.
    for zz in [3.503,4.273]:
        bracket.face([(-.42,2.868,zz),(-.15,2.870,zz),(-.10,2.898,zz),(-.39,2.892,zz)],cream)
        bracket.face([(.03,2.905,zz),(.39,2.908,zz),(.42,2.935,zz),(.05,2.931,zz)],cream)
        bracket.face([(.268,2.959,zz),(.299,2.966,zz),(.29,2.804,zz),(.25,2.78,zz),(.194,2.811,zz),(.249,2.806,zz)],cream)
        bracket.face([(.093,2.882,zz),(.122,2.881,zz),(.158,2.835,zz),(.13,2.839,zz)],cream)
    # Ridge and curving X tiles share the exact old visual envelope; faceted barrel-ribs are solid geometry.
    ridge=group('roof-ridge')
    for i in range(12):
        a=-3.13+i*(6.26/12);b=a+6.26/12
        y=3.467+.078*(abs((a+b)/6.26)**3)
        ridge.box((a,3.445,3.8),(b-(.003 if i<11 else 0),3.615 if i in (0,11) else y+.070,4.0),tint('3f4d48',.99+.03*(i%2)))
    roof=group('tiled_eave-batch')
    def roof_y(x,f):return 3.505-.405*f+.093*f*f+.10*(abs(x)/3.14)**3*f
    def coords(x,f,side,dy=0):return (x,roof_y(x,f)+dy,3.9+side*(.13+.89*f))
    for side in [-1,1]:
        for i in range(28):
            l=-3.13+i*6.26/28;r=l+6.26/28;m=(l+r)/2
            for k in range(3):
                u,v=k/3,(k+1)/3;roofc=tint(tile,[.95,1.015,1.04,.97][(i+k//2)%4])
                roof.face([coords(l,u,side),coords(r,u,side),coords(r,v,side),coords(l,v,side)],roofc)
                # Narrow raised round caps, with a three-sided transverse profile; broad planes between them stay still.
                h=.023;edge=.026
                roof.face([coords(m-edge,u,side),coords(m,u,side,h),coords(m,v,side,h),coords(m-edge,v,side)],tint(tile,1.15))
                roof.face([coords(m,u,side,h),coords(m+edge,u,side),coords(m+edge,v,side),coords(m,v,side,h)],tint(tile,1.06))
            roof.face([coords(l,1,side),coords(r,1,side),coords(r,1,side,-.067),coords(l,1,side,-.067)],'44534e')
            if i%2==0:
                roof.face([coords(m-.061,1,side,-.015),coords(m+.061,1,side,-.015),coords(m+.047,1,side,-.079),coords(m,1,side,-.094),coords(m-.051,1,side,-.074)],'4d5d56')
        for xx in [-2.9,-2.,-1.,0.,1.,2.,2.9]:
            # open timber soffit visible at eye level; no opaque solid across the gate opening
            roof.face([coords(xx-.07,0,side,-.11),coords(xx+.07,0,side,-.11),coords(xx+.06,1,side,-.075),coords(xx-.06,1,side,-.075)],timber)
    # Amber paper lanterns in a pair; blackened hoops, octagonal profile, rattan strips. No 'danger' red on the floor.
    lantern=group('lantern-batch')
    for x in [-1.54,1.54]:
        lantern.drum(x,3.55,[(2.13,.098,.088),(2.18,.153,.14),(2.39,.154,.14),(2.445,.095,.09)],8,'a76c46')
        for y,rx,rz in [(2.12,.119,.11),(2.445,.13,.12),(2.29,.157,.145)]:
            lantern.drum(x,3.55,[(y,rx,rz),(y+.023,rx,rz)],8,'514a3b')
        lantern.box((x-.015,2.46,3.538),(x+.015,2.80,3.565),timber)
        lantern.box((x-.018,2.01,3.532),(x+.018,2.13,3.568),'987052')
    # 360° wooded ravine. Deliberately asymmetric folded profiles; unlike a skyline card these contain a shoulder in depth.
    for n,(r,low,hi,shade) in enumerate([(24,1.6,8.7,'7f968c'),(35,3.2,10.7,'9baea3'),(47,6.2,13.,'b4c2b7')]):
        g=group(['ground-ink-batch','dilute-ink-batch','mist-ink-batch'][n]); count=83+n*8
        rows=[[],[],[]]
        for i in range(count):
            a=i*TAU/count
            w=.52+.16*math.sin(4*a+1.6*n)+.20*math.sin(7*a+.9*n)+.09*math.sin(12*a+1.4)+.055*math.sin(21*a+.7*n)
            h=low+(hi-low)*w
            rr=r+1.7*math.sin(5*a+n)+1.1*math.cos(3*a+.9)
            for band,(rad,yy) in enumerate([(rr-4,-.31),(rr-2+.8*math.sin(9*a),h*(.42+.12*math.sin(6*a+n))),(rr,h)]):
                rows[band].append((rad*math.sin(a),yy,rad*math.cos(a)))
        for i in range(count):
            j=(i+1)%count
            for k in [0,1]:
                light=(1.02 if k else .975)+.032*math.sin(i*.51+n)+.018*math.sin(i*1.53)
                g.face([rows[k][i],rows[k+1][i],rows[k+1][j]],tint(shade,light))
                g.face([rows[k][i],rows[k+1][j],rows[k][j]],tint(shade,light*.991))
    return write_glb(path,batches)
