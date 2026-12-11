"""Model the mountain courier in Blender space (forward -Y, up Z)."""
import math

from mathutils import Vector


def build_traveller(art, rig, mesh, skin, pigment, coat, fold, ink, linen, red):
    skin_tone = pigment("warm-ochre-skin", "C49473")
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
        for z, radius, depth, gap in [(.46,.277,.178,.32),(.53,.254,.167,.23),
                                      (.70,.214,.145,.12),(.83,.177,.12,.035),(.87,.174,.12,.035)]:
            loop = []
            for j in range(25):
                angle = gap + (math.pi - gap + .09)*j/24
                wave = 1 + .047*math.cos(7*angle + .8*side)
                hem = .035 * math.cos(angle*2+side*.4) if z < .5 else 0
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
        for row, weight in enumerate((.66,.48,.21,.04,0)):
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
        ribbon("linen collar "+tag,rows,linen,"spine")
        edging("piped lapel "+tag,[row[1] for row in rows],.006,fold,"spine")

        x = .13 * side
        thigh, shin = "thigh."+tag, "shin."+tag
        loft("gathered trousers "+tag,[(x,0,.325,.061,.069),(x,.006,.37,.080,.084),
             (x,.005,.46,.096,.097),(x,-.006,.58,.107,.100),(x,-.003,.69,.110,.110),
             (x,0,.765,.090,.094)],pants,thigh,32,.065)
        loft("cloth gaiter "+tag,[(x,0,.082,.061,.066),(x,0,.14,.062,.068),
             (x,-.004,.265,.071,.086),(x,.005,.377,.077,.088),(x,0,.397,.070,.080)],ink,shin)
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
        stroke("draped sleeve "+tag,[(*shoulder,.097,.092),(side*.246,-.006,1.172,.105,.113),
            (side*.267,.010,1.125,.098,.110),(side*.294,.028,1.066,.094,.094),
            (side*.309,.051,1.030,.099,.102)],coat,arm,28)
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

    # The seal on the left breast: the character cun taken apart into its blade
    # stroke and its blood drop, cut in a cinnabar patch. The patch is subdivided
    # into rings and wrapped onto the jacket's own parametric surface, so the
    # pleats and the torso curve carry through instead of a decal hovering over
    # them. Geometry is used rather than a texture decal because every character
    # material is flat pigment with no UV layout to hang one on.
    jacket_rings = [(.78,0,.171,.111),(.85,.002,.176,.120),(.96,0,.165,.115),
                    (1.07,.001,.195,.129),(1.16,.001,.216,.138),(1.20,-.004,.221,.129),
                    (1.245,-.005,.160,.104),(1.272,0,.078,.074)]

    def jacket_ring(z):
        for (za,fa,wa,da),(zb,fb,wb,db) in zip(jacket_rings, jacket_rings[1:]):
            if za <= z <= zb:
                t = (z-za)/(zb-za)
                return fa+(fb-fa)*t, wa+(wb-wa)*t, da+(db-da)*t
        return jacket_rings[0][1:]

    FACE = tau / 36  # the jacket shell's own facet width

    def jacket_point(angle, z):
        # Row of the jacket's faceted shell at this angle and height. The patch
        # has to sit on the flat facets themselves, not on the ideal ellipse,
        # or the ripple of the shell pokes through it.
        front, width, depth = jacket_ring(z)
        base = math.floor(angle / FACE) * FACE
        s = (angle - base) / FACE
        ends = []
        for a in (base, base + FACE):
            pleat = 1 + .025*math.cos(7*a + z*2)
            ends.append((width*math.sin(a)*pleat, front + depth*math.cos(a)*pleat))
        return (ends[0][0] + (ends[1][0] - ends[0][0])*s,
                ends[0][1] + (ends[1][1] - ends[0][1])*s, z)

    # 6 cm on the left breast, as specified for the cloth artwork. The model frame
    # is (right, forward, up), so the left side is negative; SEAL_YAW is the angle
    # around the torso and SEAL_Z the height of the patch centre.
    SEAL_BOX, SEAL_Z, SEAL_YAW = .060, 1.100, -.50
    _, _w, _d = jacket_ring(SEAL_Z)
    ARC = math.hypot(_w*math.cos(SEAL_YAW), _d*math.sin(SEAL_YAW))

    def on_chest(dx, dz, lift):
        # dx across the chest and dz up, both in metres, then wrapped onto the shell.
        z = SEAL_Z + dz
        angle = SEAL_YAW + dx / ARC
        x, front, _ = jacket_point(angle, z)
        _, width, depth = jacket_ring(z)
        nx, nf = math.sin(angle)/width, math.cos(angle)/depth
        norm = math.hypot(nx, nf)
        return (x + nx/norm*lift, front + nf/norm*lift, z)

    def chest_pt(u, v, lift, scale=1.0, shift=0.0):
        # Mark coordinates are a 100-unit box with v running down; the seal art
        # sets the glyph at 74% inside a rounded square that fills the box.
        return on_chest((u - 50)/100*SEAL_BOX*scale,
                        (50 - v)/100*SEAL_BOX*scale + shift, lift)

    def wound(points):
        # The chest faces +Y of the model frame. Which way round the outline has
        # to run for the surface normal to point out of the body depends on the
        # side: wrapping runs toward +X on the right breast and toward -X on the
        # left, which flips the tangent's forward component, so the winding rule
        # flips with SEAL_YAW.
        area = sum(p[0]*q[1] - q[0]*p[1] for p, q in zip(points, points[1:] + points[:1]))
        return points[::-1] if (area > 0) == (SEAL_YAW > 0) else points

    def seal_patch():
        loop = [(13.0, 0.0), (87.0, 0.0)]
        for cx, cy, a0 in ((87, 13, -90), (87, 87, 0), (13, 87, 90), (13, 13, 180)):
            for k in range(1, 9):
                a = math.radians(a0 + 90*k/8)
                loop.append((cx + 13*math.cos(a), cy + 13*math.sin(a)))
        loop = wound(loop)
        n = len(loop)
        TOP, FOOT = .0035, .0010
        scales = (.24, .48, .72, 1.0)
        coords = [chest_pt(50, 50, TOP)]
        for s in scales:
            coords += [chest_pt(u, v, TOP, s) for u, v in loop]
        foot = len(coords)
        # A rim down to the cloth makes the patch read as sewn on, not floating.
        coords += [chest_pt(u, v, FOOT) for u, v in loop]
        faces = [(0, 1 + (i + 1) % n, 1 + i) for i in range(n)]
        for band in range(len(scales) - 1):
            a0, b0 = 1 + band*n, 1 + (band + 1)*n
            for i in range(n):
                j = (i + 1) % n
                faces.append((a0 + i, a0 + j, b0 + j))
                faces.append((a0 + i, b0 + j, b0 + i))
        a0 = 1 + (len(scales) - 1)*n
        for i in range(n):
            j = (i + 1) % n
            faces.append((a0 + i, foot + i, foot + j))
            faces.append((a0 + i, foot + j, a0 + j))
        return part("seal patch", coords, faces, red, "spine", False)

    def bezier(p0, p1, p2, p3, steps=7):
        out = []
        for i in range(1, steps + 1):
            t = i / steps
            u = 1 - t
            out.append((u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0],
                        u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1]))
        return out

    def seal_glyph(name, outline):
        pts = [(13 + .74*u, 13 + .74*(v + 3)) for u, v in outline]
        coords = [chest_pt(u, v, .0055) for u, v in wound(pts)]
        centre = tuple(sum(c[k] for c in coords)/len(coords) for k in range(3))
        faces = [(0, (i+1) % len(coords) + 1, i+1) for i in range(len(coords))]
        return part(name, [centre] + coords, faces, linen, "spine", False)

    blade = [(8.6, 29.4), (10.0, 29.1)]
    for hook in (((28, 28.4), (48, 29.2), (63, 30.3)),
                 ((73, 31.1), (85, 32.5), (93, 34.6)),
                 ((85, 36.7), (73, 38.05), (63, 38.85)),
                 ((48, 39.9), (28, 40.7), (10, 41.3))):
        blade += bezier(blade[-1], *hook)
    blade.append((8.6, 41.0))

    drop = [(56.0, 48.4)]
    drop += bezier((56, 48.4), (57.95, 51.84), (62.1, 58.03), (62.1, 59.5), 5)
    drop += [(56 + 6.1*math.cos(math.pi*i/12), 59.5 + 6.1*math.sin(math.pi*i/12))
             for i in range(1, 12)]
    drop += bezier((49.9, 59.5), (49.9, 58.03), (54.05, 51.84), (56, 48.4), 5)

    seal_patch()
    seal_glyph("seal blade", blade)
    seal_glyph("seal drop", drop)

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
    for level,radius in [(0,.99),(.12,1.025),(.28,1.025),(.42,1.01),(.67,.95),(.88,.65),(1,.20)]:
        loop=[]
        for i in range(48):
            a=tau*i/48
            edge_h=1.399+.087*math.cos(a)+.007*math.sin(3*a)
            h=edge_h+(1.587-edge_h)*level
            front_edge = math.cos(a)
            hairline = -.010+.116*radius*front_edge-.025*level
            if front_edge > 0 and level < .60:
                hairline += (.070+.014*front_edge)*(1-level/.60)*front_edge
                if .18 < math.sin(a) < .82 and level < .42:
                    hairline += .020*(1-level/.42)*front_edge
                if level < .30:
                    h += .008*front_edge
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
                height=1.390+.087*math.cos(a)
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

