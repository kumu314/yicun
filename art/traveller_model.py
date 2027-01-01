"""Model the mountain courier in Blender space (forward -Y, up Z)."""
import math

from mathutils import Vector


def build_traveller(art, rig, mesh, skin, pigment, coat, fold, ink, linen, red):
    skin_tone = pigment("warm-ochre-skin", "C99B7B", .88)
    shade = pigment("cheek-and-lips", "A56858")
    hair = pigment("brush-black-hair", "242529")
    hair_light = pigment("hair-reflection", "393A3A")
    eye = pigment("eye-ivory", "D8B9A0")
    sole = pigment("hemp-sole", "997F62")
    seam = pigment("storm-grey-thread", "79918B")
    pants = pigment("slate-trousers", "525963")
    knot = pigment("antique-brass", "B49458", .62, .30)
    tau = math.tau

    # Model points are (right, forward, up); map to Blender's right-handed frame.
    def part(name, points, faces, finish, joint, smooth=True):
        coords = [(x, -front, z) for x, front, z in points]
        obj = skin(mesh(name, coords, faces, art, finish), joint)
        # Keep the editable .blend on the player look by default. The exporter
        # batches both sets for the game's single shared rig and on/off switch.
        material_name=getattr(finish,"name","")
        if material_name.startswith(("role-courier-","role-rival-")):
            rival_only=material_name.startswith("role-rival-")
            obj["yicun_costume_layer"]="rival" if rival_only else "courier"
            if rival_only:
                obj.hide_viewport=True
                obj.hide_render=True
        for poly in obj.data.polygons:
            poly.use_smooth = smooth
        return obj

    def shell(name, loops, finish, joint, smooth=True):
        count = len(loops[0])
        faces = [tuple(reversed(range(count)))]
        for row in range(len(loops) - 1):
            for col in range(count):
                first = row * count + col
                next_col = row * count + (col + 1) % count
                faces.append((first, next_col, next_col + count, first + count))
        faces.append(tuple(range((len(loops) - 1) * count, len(loops) * count)))
        return part(name, [p for loop in loops for p in loop], faces, finish, joint, smooth)

    def loft(name, rings, finish, joint, count=24, wrinkle=0):
        loops = []
        for x, front, z, width, depth in rings:
            loop = []
            for col in range(count):
                angle = tau * col / count
                pleat = 1 + wrinkle * math.cos(7 * angle + z * 2)
                loop.append((x + width * math.sin(angle) * pleat,
                             front + depth * math.cos(angle) * pleat, z))
            loops.append(loop)
        return shell(name, loops, finish, joint)

    def stroke(name, route, finish, joint, count=10):
        # Elliptical cross-sections follow the tangent. route ends may taper to a point.
        points = [Vector(row[:3]) for row in route]
        loops = []
        previous = None
        for idx, (_, _, _, wide, deep) in enumerate(route):
            axis = (points[min(idx + 1, len(points)-1)] - points[max(idx - 1, 0)]).normalized()
            basis = Vector((0, 1, 0)) if previous is None else previous
            if abs(axis.dot(basis)) > .98:
                basis = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
            front = (basis - axis * axis.dot(basis)).normalized()
            previous = front
            right = front.cross(axis).normalized()
            loops.append([tuple(points[idx] + right * (wide * math.sin(tau*j/count)) +
                                front * (deep * math.cos(tau*j/count))) for j in range(count)])
        return shell(name, loops, finish, joint)

    def edging(name, points, radius, finish, joint):
        return stroke(name, [(*p, radius, radius) for p in points], finish, joint, 8)

    def ribbon(name, rows, finish, joint, thickness=.005):
        # Each row is the left and right folded edge; a raised centre catches light.
        loops = []
        for left, right in rows:
            mid = tuple((a + b) / 2 for a, b in zip(left, right))
            loops.append([left, (mid[0], mid[1] + thickness, mid[2]), right,
                          (right[0], right[1] - thickness, right[2]),
                          (left[0], left[1] - thickness, left[2])])
        return shell(name, loops, finish, joint, False)

    # A wrapped jacket, tailored at the waist. The skirt's open front exposes the stride.
    loft("cross-collar jacket", [
        (0,0,.78,.171,.111),(0,.002,.85,.176,.120),(0,0,.96,.165,.115),
        (0,.001,1.07,.195,.129),(0,.001,1.16,.216,.138),(0,-.004,1.20,.221,.129),
        (0,-.005,1.245,.160,.104),(0,0,1.272,.078,.074)], coat,"spine",36,.025)
    for side in (-1, 1):
        rows = []
        # Rear overlap and diagonal front opening give each panel its own silhouette.
        for z, radius, depth, gap in [(.46,.267,.179,.37),(.53,.253,.167,.27),
                                      (.70,.244,.162,.14),(.83,.193,.134,.035),(.87,.183,.13,.035)]:
            loop = []
            for j in range(25):
                angle = gap + (math.pi - gap + .09)*j/24
                wave = 1 + .047*math.cos(7*angle + .8*side)
                hem = (.045*math.cos(angle*2+side*.4) + .026*math.sin(angle*3+.65)) if z < .5 else 0
                loop.append((side*radius*math.sin(angle)*wave, depth*math.cos(angle)*wave,z+hem))
            rows.append(loop)
        count = 25
        faces = [(i*count+j, i*count+j+1, (i+1)*count+j+1, (i+1)*count+j)
                 for i in range(len(rows)-1) for j in range(count-1)]
        if side < 0:
            faces = [tuple(reversed(face)) for face in faces]
        obj = part("wind-split robe "+str(side), [p for row in rows for p in row], faces, coat, "hips")
        # Cloth follows the upper leg at the hem and hips at the belt.
        leg = obj.vertex_groups.new(name="thigh."+("R" if side>0 else "L"))
        for row, weight in enumerate((.73,.52,.22,.04,0)):
            indices = list(range(row*count,(row+1)*count))
            obj.vertex_groups["hips"].add(indices,1-weight,"REPLACE")
            if weight: leg.add(indices,weight,"REPLACE")

    for side in (-1,1):
        tag = "R" if side > 0 else "L"
        # Under-collar follows the torso; its diagonal crosses underneath the top lapel.
        rows = [((side*.040,.047,1.278),(side*.082,.040,1.276)),
                ((side*.059,.100,1.234),(side*.106,.093,1.226)),
                ((side*.030,.137,1.155),(side*.080,.129,1.148)),
                ((-side*.014,.143,1.087),(side*.037,.141,1.066))]
        if side < 0:
            rows += [((.054,.130,.987),(.109,.104,.978)),
                     ((.106,.103,.898),(.148,.078,.896))]
        rows = [tuple((x, y + .012, z) for x, y, z in row) for row in rows]
        ribbon("linen collar "+tag,rows,linen,"spine")
        edging("piped lapel "+tag,[row[1] for row in rows],.006,fold,"spine")

        x = .13 * side
        thigh, shin = "thigh."+tag, "shin."+tag
        loft("gathered trousers "+tag,[(x,0,.325,.061,.069),(x,.006,.37,.080,.084),
             (x,.005,.46,.096,.097),(side*.118,-.006,.58,.091,.096),(side*.105,-.003,.69,.083,.088),
             (side*.094,0,.765,.072,.082)],pants,thigh,32,.038)
        loft("cloth gaiter "+tag,[(x,0,.082,.061,.066),(x,0,.14,.062,.068),
             (x,-.004,.265,.071,.086),(x,.005,.377,.077,.088),(x,0,.397,.070,.080)],ink,shin)
        loft("tapered gaiter facing "+tag,[(x,.004,.337,.076,.083),
             (x,.004,.357,.079,.09),(x,.004,.377,.078,.090),
             (x,.005,.388,.075,.087)],fold,shin,22,.014)
        for j in range(4):
            h=.157+.056*j
            front=.071+.004*j
            edging("cross wrap "+tag+str(j), [(x-side*.049,front*.78,h+.033),(x,front+.006,h+.011),
                    (x+side*.053,front*.82,h-.014)],.0075,fold,shin)
        for label, rings, material in [
                ("sandwich sole",[(x,.041,.012,.078,.145),(x,.041,.028,.081,.148),
                                  (x,.040,.040,.080,.146)],sole),
                ("stitched shoe",[(x,.041,.036,.081,.145),(x,.043,.065,.084,.146),
                                  (x,.040,.088,.079,.130),(x,.001,.133,.062,.068)],ink)]:
            loft(label+" "+tag,rings,material,shin,32)

        shoulder=(side*.213,-.005,1.195)
        arm, fore, hand = "upper."+tag,"fore."+tag,"hand."+tag
        sleeve=stroke("draped sleeve "+tag,[(side*.188,-.010,1.208,.044,.055),
            (side*.200,-.010,1.207,.071,.075),(*shoulder,.091,.086),
            (side*.246,-.006,1.172,.101,.105),
            (side*.267,.010,1.125,.098,.110),(side*.294,.028,1.066,.094,.094),
            (side*.309,.051,1.030,.099,.102)],coat,arm,28)
        sleeve_spine=sleeve.vertex_groups.new(name="spine")
        for row,w in enumerate((.76,.57,.29,.10,0.,0.,0.)):
            if not w: continue
            vertices=list(range(row*28,(row+1)*28))
            sleeve.vertex_groups[arm].add(vertices,1-w,"REPLACE")
            sleeve_spine.add(vertices,w,"REPLACE")
        stroke("sleeve return "+tag,[(side*.306,.044,1.042,.091,.102),
            (side*.307,.073,1.042,.091,.103),(side*.307,.099,1.038,.080,.089)],linen,fore,24)
        stroke("forearm "+tag,[(side*.307,.088,1.039,.064,.072),(side*.309,.135,1.033,.054,.062),
              (side*.296,.192,1.032,.045,.047),(side*.290,.223,1.032,.041,.040)],skin_tone,fore,20)
        stroke("bracer "+tag,[(side*.304,.146,1.033,.055,.059),(side*.302,.161,1.032,.055,.058),
              (side*.292,.210,1.033,.045,.044)],fold,fore,22)
        for j in range(2):
            y=.165+.025*j
            stroke("wrist binding "+tag+str(j),[(side*.299,y,1.033,.054-j*.004,.055-j*.004),
                  (side*.298,y+.008,1.033,.054-j*.004,.055-j*.004)],ink,fore,18)
        loft("palm "+tag,[(side*.29,.248,.990,.030,.032),(side*.29,.247,1.005,.046,.045),
            (side*.29,.240,1.041,.047,.053),(side*.29,.230,1.066,.031,.037)],skin_tone,hand,18)
        for j in range(4):
            y=.224+.017*j
            stroke("curled finger "+tag+str(j),[(side*.314,y,1.031,.013,.014),
                (side*.324,y+.006,1.008,.014,.014),(side*.311,y+.009,.991,.012,.013),
                (side*.291,y+.009,.993,.008,.010)],skin_tone,hand,10)
        stroke("thumb "+tag,[(side*.266,.232,1.049,.021,.020),(side*.256,.255,1.035,.018,.017),
                (side*.267,.274,1.019,.014,.014)],skin_tone,hand,12)

    loft("linen under-sash",[(0,.001,.802,.184,.128),(0,.001,.821,.188,.129),
         (0,0,.913,.176,.121),(0,0,.922,.172,.119)],linen,"hips",32,.014)
    loft("cloth girdle",[(0,0,.817,.189,.130),(0,0,.835,.192,.134),
         (0,0,.885,.182,.131),(0,0,.911,.177,.124)],fold,"hips",36,.022)
    for j in range(2):
        h=.843+.031*j
        edging("belt cord "+str(j),[(.188*math.sin(tau*i/36),.136*math.cos(tau*i/36),
              h+.011*math.sin(tau*i/36+.7*j)) for i in range(37)],.0075,ink,"hips")
    loft("sash knot",[(.108,.111,.835,.018,.018),(.107,.113,.858,.038,.030),
         (.104,.111,.879,.023,.021)],fold,"hips",14)
    for j in range(2):
        rows=[]
        for h,x,y,w in [(.865,.106,.124,.020),(.80,.116,.129,.022),
                (.713,.138+.035*j,.140,.021),(.625+.04*j,.120+.077*j,.175-.051*j,.018),
                (.547+.062*j,.134+.074*j,.180-.051*j,.014)]:
            rows.append(((x-w,y,h),(x+w,y+.005,h-.007)))
        ribbon("belt streamer "+str(j),rows,fold,"hips")
    for j in range(3):
        h=.859+j*.017
        edging("frog fastening "+str(j),[(-.128,.096,h),(-.105,.111,h+.006),
               (-.084,.12,h+.003)],.0038,sole,"hips")

    # Face uses continuous jaw, cheek and brow rings; relief narrows towards the temples.
    loft("neck",[(0,-.005,1.216,.064,.059),(0,0,1.296,.063,.063),
                (0,0,1.353,.073,.068)],skin_tone,"head")
    head_rings=[(1.302,.028,.067,.043),(1.322,.061,.089,.060),(1.351,.083,.098,.081),
                (1.378,.092,.097,.094),(1.407,.101,.100,.102),(1.435,.105,.100,.108),
                (1.456,.103,.104,.112),(1.482,.101,.108,.113),(1.519,.099,.097,.108),
                (1.548,.084,.073,.096),(1.566,.039,.043,.061)]
    loops=[]
    for h,w,front,back in head_rings:
        loop=[]
        for i in range(40):
            a=tau*i/40
            xx=w*math.sin(a)
            depth=math.cos(a)*(front if math.cos(a)>0 else back)
            if math.cos(a)>0:
                cheek=math.exp(-((abs(xx)-.061)/.033)**2)
                depth += cheek*(.013*math.exp(-((h-1.406)/.023)**2)-.006*math.exp(-((h-1.435)/.013)**2))*math.cos(a)
            loop.append((xx,depth,h))
        loops.append(loop)
    shell("jaw and cheek planes",loops,skin_tone,"head")
    loft("nose bridge",[(0,.099,1.387,.015,.008),(0,.107,1.394,.023,.013),
        (0,.116,1.401,.016,.019),(0,.108,1.420,.012,.014),
        (0,.098,1.449,.009,.008),(0,.096,1.456,.008,.005)],skin_tone,"head",18)
    for s in (-1,1):
        loft("ear "+str(s),[(s*.099,-.004,1.380,.008,.012),(s*.103,-.006,1.398,.014,.019),
            (s*.104,-.011,1.424,.017,.022),(s*.100,-.012,1.438,.010,.015)],skin_tone,"head",16)
        # Matte almond eyes with upper ink line and angled eyebrows.
        points=[(s*.018,.102,1.428),(s*.046,.100,1.438),(s*.076,.079,1.437),
                (s*.052,.097,1.426),(s*.041,.102,1.425)]
        faces=[tuple(range(5)) if s>0 else tuple(reversed(range(5)))]
        obj=part("almond eye "+str(s),points,faces,eye,"head")
        obj.data.materials[0].use_backface_culling=False
        loft("iris "+str(s),[(s*.044,.103,1.427,.004,.002),(s*.044,.104,1.431,.007,.003),
             (s*.044,.103,1.436,.006,.003)],hair,"head",12)
        edging("upper eyelid "+str(s),points[:3],.0024,hair,"head")
        stroke("ink brow "+str(s),[(s*.015,.107,1.449,.003,.002),(s*.033,.107,1.451,.005,.004),
            (s*.057,.095,1.456,.005,.004),(s*.082,.074,1.453,.001,.002)],hair,"head")
    edging("mouth line",[(-.030,.092,1.365),(-.013,.100,1.367),(0,.103,1.366),
            (.013,.100,1.367),(.030,.092,1.366)],.0018,shade,"head")
    stroke("lower lip",[(-.021,.096,1.363,.001,.001),(0,.102,1.360,.003,.004),
                         (.020,.097,1.363,.001,.001)],shade,"head")

    # Swept hairline, parted locks and a silk-bound topknot, visible from the rear camera.
    loops=[]
    for level,radius in [(0,.99),(.12,1.025),(.28,1.025),(.42,1.01),(.67,.90),(.88,.65),(1,.20)]:
        loop=[]
        for i in range(48):
            a=tau*i/48
            edge_h=1.405+.087*math.cos(a)+.008*math.sin(3*a)+.006*math.sin(a)*max(0,math.cos(a))
            h=edge_h+(1.587-edge_h)*level
            front_edge = math.cos(a)
            hairline = -.010+.116*radius*front_edge-.025*level
            if front_edge > 0 and level < .54:
                hairline += (.011+.005*front_edge)*(1-level/.54)*front_edge
                h += .006 * (1-level/.54) * front_edge
            loop.append((.108*radius*math.sin(a),hairline,h))
        loops.append(loop)
    shell("swept hair cap",loops,hair,"head")
    for s in (-1,1):
        for j in range(7):
            angle=.18+j*.39
            pts=[]
            for t,w in [(0,.008),(.22,.013),(.48,.013),(.72,.010),(1,.003)]:
                a=s*(angle+(1-t)*.42)
                rad=(1-.70*t**2)
                height=1.411+.091*math.cos(a)
                pts.append((.112*rad*math.sin(a),.006+.120*rad*math.cos(a)-.028*t,
                   height+(1.59-height)*t,w,.006))
            stroke("combed lock "+str(s)+"-"+str(j),pts,hair_light if j%3==1 else hair,"head",8)
        stroke("temple lock "+str(s),[(s*.066,.081,1.500,.017,.010),
            (s*.084,.071,1.463,.015,.009),(s*.087,.066,1.423,.010,.007),
            (s*.091,.071,1.389-.012*s,.002,.002)],hair,"head")
    loft("knotted hair",[(0,-.043,1.563,.038,.037),(.004,-.049,1.587,.056,.051),
         (.010,-.060,1.616,.069,.059),(.008,-.059,1.645,.067,.055),
         (.003,-.051,1.669,.046,.043),(0,-.045,1.677,.018,.020)],hair,"head",28,.048)
    loft("knot wrapping",[(0,-.044,1.573,.053,.046),(0,-.046,1.582,.055,.048),
          (0,-.048,1.594,.052,.049)],red,"head")
    edging("hair pin",[(-.082,-.060,1.605),(.079,-.061,1.630)],.0048,knot,"head")
    for s in (-1,1):
        ribbon("hair ribbon "+str(s),[
            ((s*.021,-.079,1.585),(s*.041,-.081,1.582)),
            ((s*.042,-.131,1.542),(s*.059,-.128,1.535)),
            ((s*.039,-.155,1.460),(s*.054,-.148,1.452)),
            ((s*.063,-.158,1.408+.035*s),(s*.073,-.152,1.402+.035*s))],fold,"head")


    # -------- Pass 2: the road messenger and the inn challengers --------
    # Both costume silhouettes are skinned to the SAME rig. The game enables
    # role-courier-* only on the player and role-rival-* only on NPCs.
    # All other meshes remain common and the original chest stays unbranded.
    reed = pigment("role-courier-woven-reed", "99784B", .94)
    reedshade = pigment("role-courier-russet-cord", "776044", .99)
    reedlit = pigment("role-courier-sunlit-rush", "B49A6C", .94)
    rival = pigment("role-rival-dark-indigo", "374C47", .93)
    # Subtle split bangs, carved by broad-to-thin strokes rather than a helmet brim.
    for j in range(5):
        x=-.078 + j*.036
        q=abs(x)/.105
        stroke("swept forelock "+str(j),[(x-.008,.091-.024*q,1.548,.011,.006),
               (x+.013,.113-.028*q,1.516,.014,.007),
               (x+.019,.113-.020*q,1.491-.008*(j%2),.011,.006),
               (x+.009,.106-.020*q,1.472-.009*(j%3==1),.001,.002)],
               hair if j%2 else hair_light,"head",7)
    # A folded shoulder shawl, tapered at the breastbone. The short rear yoke
    # catches the key light even in the normal follow camera. No chest seal covered.
    rows=5; cols=31; grid=[]
    for j in range(rows):
        t=j/(rows-1)
        for i in range(cols):
            u=i/(cols-1); a=.48+(tau-.96)*u; cs, sn=math.cos(a),math.sin(a)
            spread=.97+.03*math.cos(10*a+.5)
            x=sn*((1-t)*.083+t*(.258+.018*max(0,-sn)))*spread
            front=cs*((1-t)*.073+t*(.160+.012*max(0,-cs)))*spread
            z=(1-t)*1.292+t*(1.202-.056*max(0,-cs)-.014*max(0,sn)+.009*math.sin(4*a+.7))
            grid.append((x,front,z))
    faces=[(j*cols+i,j*cols+i+1,(j+1)*cols+i+1,(j+1)*cols+i)
           for j in range(rows-1) for i in range(cols-1)]
    yoke=part("layered rain shawl",grid,faces,fold,"spine")
    # Side panels respond to shoulder motion but never move as far as a sleeve.
    for side,tag in ((-1,"L"),(1,"R")):
        g=yoke.vertex_groups.new(name="upper."+tag)
        for idx,(x,y,z) in enumerate(grid):
            if side*x<=.14: continue
            w=min(.37,(side*x-.14)*3.1)
            yoke.vertex_groups["spine"].add([idx],1-w,"REPLACE");g.add([idx],w,"REPLACE")
    # Single travel strap reads from the rear without covering the left breast.
    ribbon("courier diagonal strap",[
        ((.134,.079,1.253),(.155,.070,1.244)),
        ((.136,.129,1.188),(.160,.108,1.173)),
        ((.058,.150,1.106),(.089,.147,1.093)),
        ((-.030,.146,1.016),(.003,.144,1.004)),
        ((-.103,.120,.936),(-.077,.130,.922)),
        ((-.164,.058,.878),(-.152,.082,.859)),
    ],reedshade,"spine",.008)
    # The hanging woven hat is a shallow, ovalised reed cone tilted away from
    # the upper back. Subtle alternating ridges make the surface read as weave.
    def straw(r,a,relief=0):
        # Slung off-centre; one bent leaf of the brim, not a circular shield.
        warp=1+.025*r*r*math.sin(3*a+.3)+.016*r*r*math.sin(7*a+.7)
        u,v=r*warp*math.cos(a),r*warp*math.sin(a)
        x=-.042+.283*u-.036*v
        z=1.079+.236*v+.035*u
        front=-.185+.084*v+.060*u-.139*(1-r**1.18)-relief
        return (x,front,z)
    terr=[.014,.18,.36,.56,.75,.93,.976,1.0]
    seg=48
    hatloops=[[straw(r,tau*i/seg,.0012*(j%2)) for i in range(seg)] for j,r in enumerate(terr)]
    hull=[(j*seg+i,j*seg+(i+1)%seg,(j+1)*seg+(i+1)%seg,(j+1)*seg+i)
          for j in range(len(terr)-1) for i in range(seg)]
    hull.append(tuple(reversed(range(seg))))
    part("messenger rain hat",sum(hatloops,[]),hull,reed,"spine")
    # Slender flat bamboo tapes, rather than wheel-like spokes. These alternate
    # over/under warp 'ribs' and catch broken highlights. All are opaque 2-sided
    # strips sharing an existing draw batch rather than individual tubes.
    def tape(name, centres, finish):
        pts=[]; faces=[]
        for k,(r,a,dr,da,lift) in enumerate(centres):
            pts += [straw(r-dr,a-da,lift),straw(r+dr,a+da,lift)]
            if k: faces.append((2*k-2,2*k-1,2*k+1,2*k))
        return part(name,pts,faces,finish,"spine")
    # Five fine hoops, nearly the colour of the straw. Avoid high-contrast targets.
    for j,r in enumerate((.23,.405,.60,.80,.985)):
        tape("reed binding "+str(j),[(r,tau*i/64,.006 if j<4 else .014,0,.0016)
                                    for i in range(65)],reedshade)
    for k in range(22):
        a=tau*k/22
        # Paired shallow spirals form a woven lozenge. Skip occasional lit
        # threads to keep variation and the brush-like dry streaks, not wireframe.
        for side in (-1,1):
            steps=17
            rows=[]
            for j in range(steps):
                r=.08+.88*j/(steps-1)
                rows.append((r,a+side*(.47*r+.055*math.sin(math.pi*r)),
                             0,.012+.006*r,.0024+(.0018 if (k+j+(side+1)//2)%2 else 0)))
            tape("diagonal rush %d-%d"%(k,side),rows,reedlit if side>0 and k%3 else reedshade)
    for q in (-1,1):
        edging("hat hanger "+str(q),[(q*.103,-.062,1.262),
               (q*.146,-.112,1.217),straw(.75,1.57-q*.68)],.0065,reedshade,"spine")
    # Rivals instead wear an asymmetric dark, tiered shoulder cape with a
    # notch in the outer silhouette; no symbols or additional weapon geometry.
    for level in range(3):
        rows=[]
        for x,y,z,w in ((-.111,.056,1.273,.060),(-.203,.032,1.233,.110),
                         (-.291,.027,1.152,.120),(-.335,.031,1.086,.102)):
            off=level*.017
            rows.append(((x+off,y-w,z+.024+off),(x+off,y+w,z-.014+off)))
        if level:
            rows=rows[:4-level]
        ribbon("challenger layered shoulder "+str(level),rows,rival,"upper.L",.010)
    ribbon("challenger trailing scarf",[
        ((.041,-.103,1.272),(.088,-.089,1.260)),
        ((.101,-.164,1.174),(.163,-.149,1.180)),
        ((.136,-.192,1.044),(.208,-.168,1.080)),
        ((.149,-.177,.924),(.206,-.148,.966)),
        ((.169,-.167,.850),(.193,-.153,.916))],rival,"spine",.007)
