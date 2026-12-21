"""Model the mountain courier in Blender space (forward -Y, up Z).

Procedural, texture-free geometry. The figure is authored in model space
(right, forward, up) and mapped into Blender's frame. Every part is skinned to
the 14-bone baseline rig: torso to `spine`, skirt to `hips` + `thigh.*`,
sleeves to `upper.*`, forearms to `fore.*`, palms to `hand.*`, boots to
`shin.*`, head and hair to `head`.

Design goals for this pass: a leaner courier silhouette (no balloon sleeves),
a clean cross-collar instead of intersecting trim, layered split skirt with
hem piping, a red waist sash with hanging streamers, a cloth headband and
swept topknot, and two courier props (a bamboo message tube across the lower
back, a small leather satchel on the left hip). All colours stay PBR factors.
"""
import math

from mathutils import Vector


def build_traveller(art, rig, mesh, skin, pigment, coat, fold, ink, linen, red):
    skin_tone = pigment("warm-ochre-skin", "D2A27E", .62)
    shade = pigment("cheek-and-lips", "A1665A", .64)
    hair = pigment("brush-black-hair", "242529", .52)
    hair_light = pigment("hair-reflection", "3A3B3C", .50)
    eye = pigment("eye-ivory", "DCC0A8", .38)
    sole = pigment("hemp-sole", "9A8063", .92)
    seam = pigment("storm-grey-thread", "7E958F", .86)
    pants = pigment("slate-trousers", "565D66", .88)
    brass = pigment("antique-brass", "B49458", .35, .30)
    leather = pigment("worn-leather", "5B4837", .72)
    leather_dark = pigment("dark-leather", "43352A", .74)
    bamboo = pigment("split-bamboo", "A68F63", .78)
    coat = pigment("dyed-indigo", "3D6A66", .93)
    fold = pigment("dark-indigo", "274A4A", .93)
    ink = pigment("lamp-black", "272D2A", .84)
    linen = pigment("unbleached-linen", "CDB792", .94)
    red = pigment("cinnabar-lacquer", "A34833", .86)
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

    def grid(name, rows, finish, joint, smooth=True):
        count = len(rows[0])
        faces = [(i * count + j, i * count + j + 1, (i + 1) * count + j + 1, (i + 1) * count + j)
                 for i in range(len(rows) - 1) for j in range(count - 1)]
        return part(name, [p for row in rows for p in row], faces, finish, joint, smooth)

    def loft(name, rings, finish, joint, count=24, wrinkle=0, smooth=True):
        loops = []
        for x, front, z, width, depth in rings:
            loop = []
            for col in range(count):
                angle = tau * col / count
                pleat = 1 + wrinkle * math.cos(7 * angle + z * 2)
                loop.append((x + width * math.sin(angle) * pleat,
                             front + depth * math.cos(angle) * pleat, z))
            loops.append(loop)
        return shell(name, loops, finish, joint, smooth)

    def stroke(name, route, finish, joint, count=10, smooth=True):
        # Elliptical cross-sections follow the tangent; route ends may taper.
        points = [Vector(row[:3]) for row in route]
        loops = []
        previous = None
        for idx, (_, _, _, wide, deep) in enumerate(route):
            axis = (points[min(idx + 1, len(points) - 1)] - points[max(idx - 1, 0)]).normalized()
            basis = Vector((0, 1, 0)) if previous is None else previous
            if abs(axis.dot(basis)) > .98:
                basis = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
            front = (basis - axis * axis.dot(basis)).normalized()
            previous = front
            right = front.cross(axis).normalized()
            loops.append([tuple(points[idx] + right * (wide * math.sin(tau * j / count)) +
                                front * (deep * math.cos(tau * j / count))) for j in range(count)])
        return shell(name, loops, finish, joint, smooth)

    def edging(name, points, radius, finish, joint):
        return stroke(name, [(*p, radius, radius) for p in points], finish, joint, 8)

    def ribbon(name, rows, finish, joint, thickness=.005):
        # Rows run bottom-to-top so the raised centre faces +forward.
        loops = []
        for left, right in rows:
            mid = tuple((a + b) / 2 for a, b in zip(left, right))
            loops.append([left, (mid[0], mid[1] + thickness, mid[2]), right,
                          (right[0], right[1] - thickness, right[2]),
                          (left[0], left[1] - thickness, left[2])])
        return shell(name, loops, finish, joint, False)

    # ---------------------------------------------------------------- coat body
    # Tailored jacket: narrow waist, modest chest, shoulder line under the sleeve.
    COAT_RINGS = [
        (0, 0, .818, .150, .104), (0, 0, .855, .146, .101),
        (0, .001, .900, .140, .099), (0, .002, .950, .133, .095),
        (0, .002, .995, .137, .097), (0, .003, 1.050, .152, .105),
        (0, .004, 1.105, .170, .113), (0, .004, 1.155, .184, .117),
        (0, .002, 1.195, .188, .112), (0, 0, 1.228, .168, .102),
        (0, -.002, 1.252, .126, .084), (0, -.004, 1.270, .082, .070),
        (0, -.003, 1.282, .064, .060),
    ]
    loft("cross-collar jacket", COAT_RINGS, coat, "spine", 40, .018)

    def coat_at(z):
        rings = COAT_RINGS
        if z <= rings[0][2]:
            return rings[0][3], rings[0][4]
        if z >= rings[-1][2]:
            return rings[-1][3], rings[-1][4]
        for lo, hi in zip(rings, rings[1:]):
            if lo[2] <= z <= hi[2]:
                t = (z - lo[2]) / (hi[2] - lo[2])
                return lo[3] + (hi[3] - lo[3]) * t, lo[4] + (hi[4] - lo[4]) * t
        return rings[-1][3], rings[-1][4]

    def coat_front(x, z):
        w, d = coat_at(z)
        q = max(0.02, 1 - (x / w) ** 2)
        return d * math.sqrt(q)

    # Cross collar: an off-white under-collar makes the V, the teal lapel crosses
    # left-over-right and runs to the right waist. Both sit a few mm above cloth.
    under = [(0.0, 1.148), (.016, 1.188), (.033, 1.228), (.045, 1.262)]
    under_rows = []
    for x, z in under:
        front = coat_front(x, z) + .006
        under_rows.append(((x - .014, front, z), (x + .014, front, z)))
    ribbon("linen under-collar", under_rows, linen, "spine", .004)

    lapel = [(.118, .986), (.096, 1.012), (.070, 1.042), (.043, 1.078),
             (.018, 1.114), (-.004, 1.150), (-.021, 1.190), (-.034, 1.232),
             (-.041, 1.262)]
    lapel_rows = []
    lapel_edge = []
    for x, z in lapel:
        front = coat_front(x, z)
        # Band runs bottom-to-top; keep its width across the chest surface.
        dx, dz = .0, .0
        lapel_rows.append(((x - .017, front + .011, z), (x + .017, front + .011, z)))
        lapel_edge.append((x + .019, front + .014, z))
    ribbon("crossed lapel", lapel_rows, fold, "spine", .006)
    edging("lapel piping", lapel_edge, .0035, linen, "spine")

    # Three brass frog studs down the lapel's lower run.
    for idx, t in enumerate((.14, .27, .40)):
        x = .118 - .056 * t
        z = .986 + .092 * t
        front = coat_front(x, z) + .018
        loft("frog stud " + str(idx), [(x, front, z - .008, .004, .004),
             (x, front + .002, z, .010, .009), (x, front, z + .007, .004, .004)],
             brass, "spine", 12)

    # ------------------------------------------------------------------ sleeves
    for side in (-1, 1):
        tag = "R" if side > 0 else "L"
        arm, fore, hand = "upper." + tag, "fore." + tag, "hand." + tag
        x = side
        stroke("draped sleeve " + tag, [
            (x * .148, -.004, 1.188, .044, .048),
            (x * .180, .000, 1.184, .050, .054),
            (x * .210, .006, 1.166, .052, .056),
            (x * .240, .016, 1.134, .049, .053),
            (x * .265, .028, 1.096, .046, .050),
            (x * .283, .038, 1.056, .045, .049),
            (x * .292, .042, 1.036, .046, .050),
        ], coat, arm, 26)
        stroke("sleeve cuff " + tag, [
            (x * .292, .042, 1.036, .052, .056),
            (x * .298, .049, 1.035, .050, .054),
        ], fold, fore, 22, False)
        stroke("linen cuff " + tag, [
            (x * .299, .050, 1.035, .046, .050),
            (x * .304, .055, 1.034, .044, .048),
        ], linen, fore, 20, False)
        stroke("forearm " + tag, [
            (x * .302, .057, 1.033, .042, .046),
            (x * .300, .100, 1.032, .038, .042),
            (x * .295, .155, 1.032, .034, .037),
            (x * .290, .200, 1.032, .031, .033),
            (x * .288, .215, 1.032, .028, .030),
        ], skin_tone, fore, 20)
        stroke("bracer " + tag, [
            (x * .300, .095, 1.032, .046, .050),
            (x * .298, .115, 1.032, .046, .049),
            (x * .293, .170, 1.032, .040, .042),
            (x * .291, .198, 1.032, .037, .039),
        ], leather_dark, fore, 22)
        stroke("wrist binding " + tag, [
            (x * .291, .196, 1.032, .039, .041),
            (x * .290, .207, 1.032, .038, .040),
        ], seam, fore, 18, False)
        # Relaxed fist around the weapon socket: broader palm, knuckle ridge, jointed fingers.
        loft("palm " + tag, [
            (x * .288, .226, 1.064, .024, .024),
            (x * .288, .238, 1.046, .038, .034),
            (x * .288, .245, 1.020, .041, .037),
            (x * .288, .240, 1.000, .033, .030),
            (x * .288, .230, .991, .018, .018),
        ], skin_tone, hand, 20)
        stroke("knuckle ridge " + tag, [
            (x * .254, .246, 1.026, .008, .007),
            (x * .274, .252, 1.030, .010, .009),
            (x * .298, .253, 1.031, .010, .009),
            (x * .322, .247, 1.026, .008, .007),
        ], skin_tone, hand, 12)
        for j in range(4):
            off = (j - 1.5) * .011
            long = .004 if j in (1, 2) else 0.0
            stroke("curled finger " + tag + str(j), [
                (x * (.288 + off), .252, 1.028, .0085, .0085),
                (x * (.288 + off), .262, 1.018 + long, .0102, .0096),
                (x * (.290 + off), .265, 1.004, .0092, .0090),
                (x * (.286 + off), .259, .992, .0076, .0076),
                (x * (.284 + off), .247, .994, .0050, .0055),
            ], skin_tone, hand, 10)
        stroke("thumb base " + tag, [
            (x * .266, .228, 1.052, .016, .016),
            (x * .258, .240, 1.044, .015, .015),
        ], skin_tone, hand, 12)
        stroke("thumb " + tag, [
            (x * .258, .240, 1.044, .013, .013),
            (x * .252, .254, 1.036, .012, .012),
            (x * .258, .267, 1.026, .010, .010),
            (x * .266, .270, 1.018, .007, .008),
        ], skin_tone, hand, 12)

    # -------------------------------------------------------------------- skirt
    def skirt_panel(name, t0, t1, finish, rows, expand=0, under=False):
        loops, leg = [], []
        w0, w1 = (.136, .216) if under else (.168, .230)
        d0, d1 = (.098, .158) if under else (.108, .168)
        g0, g1 = (.16, .50) if under else (.10, .42)
        z0, z1 = .905, (.410 if under else .448)
        cols = 48 if not under else 38
        for i in range(rows, -1, -1):
            t = t0 + (t1 - t0) * i / rows
            w = (w0 + (w1 - w0) * t) + expand
            d = (d0 + (d1 - d0) * t) + expand
            gap = g0 + (g1 - g0) * t
            z = z0 + (z1 - z0) * t + (t ** 2) * .012 * math.cos(.4)
            amp = .016 + .055 * t
            loop = []
            for j in range(cols + 1):
                angle = gap + (tau - 2 * gap) * j / cols
                wave = 1 + amp * math.cos(6 * angle + .7) + .006 * math.cos(14 * angle + 1.1)
                x = w * math.sin(angle) * wave
                front = d * math.cos(angle) * wave
                # Front hem rides a touch higher than the back, like a walking coat.
                zz = z + (t ** 2) * (.014 * math.cos(angle + .3) + .008 * math.sin(5 * angle + .4))
                loop.append((x, front, zz))
                k = .78 * (t ** 1.15)
                side = max(-1.0, min(1.0, x / (w * .72)))
                leg.append((k * max(0.0, -side), k * max(0.0, side)))
            loops.append(loop)
        obj = grid(name, loops, finish, "hips")
        hips = obj.vertex_groups["hips"]
        right = obj.vertex_groups.new(name="thigh.R")
        left = obj.vertex_groups.new(name="thigh.L")
        for index, (wl, wr) in enumerate(leg):
            hips.add([index], max(0.0, 1 - wl - wr), "REPLACE")
            if wl > .001:
                left.add([index], wl, "REPLACE")
            if wr > .001:
                right.add([index], wr, "REPLACE")
        return obj

    skirt_panel("wind-split robe", 0, 1, coat, 12)
    skirt_panel("coat hem piping", .92, 1, fold, 4, .012)
    skirt_panel("linen under-robe", 0, 1, linen, 9, -.002, True)

    # --------------------------------------------------------------------- sash
    loft("linen under-sash", [(0, 0, .844, .145, .104), (0, 0, .856, .149, .107),
         (0, 0, .946, .146, .104), (0, 0, .958, .142, .101)], linen, "hips", 36, .010)
    loft("cinnabar waist sash", [(0, 0, .852, .146, .105), (0, 0, .866, .156, .111),
         (0, 0, .898, .160, .114), (0, 0, .930, .156, .111),
         (0, 0, .952, .146, .104)], red, "hips", 40, .012)
    loft("sash cord", [(0, 0, .900, .162, .116), (0, 0, .908, .163, .117)],
         linen, "hips", 36, .004)
    loft("sash knot", [(-.150, .092, .884, .010, .010), (-.156, .104, .900, .027, .021),
         (-.152, .101, .916, .014, .012)], red, "hips", 14)
    loft("sash clasp", [(-.160, .106, .898, .009, .009), (-.161, .108, .904, .012, .012),
         (-.160, .106, .910, .008, .008)], brass, "hips", 12)
    red_rows, linen_rows = [], []
    for i in range(6):
        t = i / 5
        z = .892 - .292 * t
        cx = -.098 - .030 * t
        w = .016 + .006 * t
        front = .092 + .024 * t + .004 * math.sin(t * 5)
        red_rows.append(((cx - w, front, z), (cx + w, front + .004, z - .004)))
        if t < .74:
            zz = .892 - .222 * t
            cx2 = -.072 - .020 * t
            linen_rows.append(((cx2 - .011, front - .010, zz), (cx2 + .011, front - .006, zz - .004)))
    ribbon("sash streamer", red_rows, red, "hips", .005)
    ribbon("linen streamer", linen_rows, linen, "hips", .004)

    # --------------------------------------------------------------------- legs
    for side in (-1, 1):
        tag = "R" if side > 0 else "L"
        x = .13 * side
        thigh, shin = "thigh." + tag, "shin." + tag
        loft("gathered trousers " + tag, [
            (x, 0, .330, .046, .052), (x, .003, .380, .052, .058),
            (x, .004, .450, .058, .064), (x, 0, .530, .062, .068),
            (x, -.002, .620, .060, .066), (x, 0, .700, .056, .062),
            (x, 0, .740, .052, .058),
        ], pants, thigh, 28, .035)
        loft("boot shaft " + tag, [
            (x, .003, .082, .043, .049), (x, .003, .140, .045, .051),
            (x, 0, .220, .048, .054), (x, .002, .300, .051, .057),
            (x, 0, .340, .053, .059),
        ], ink, shin, 26)
        loft("boot cuff " + tag, [
            (x, 0, .332, .058, .064), (x, .002, .350, .062, .068),
            (x, 0, .372, .055, .061),
        ], fold, shin, 28, .012, False)
        for j in range(4):
            h = .132 + .052 * j
            front = .054 + .001 * j
            edging("cross wrap " + tag + str(j), [
                (x - .038, front * .78, h + .028), (x, front + .006, h + .007),
                (x + .042, front * .80, h - .013),
            ], .006, seam, shin)
        loft("sandwich sole " + tag, [
            (x, .040, .006, .054, .110), (x, .045, .018, .058, .116),
            (x, .043, .030, .054, .110),
        ], sole, shin, 28, 0, False)
        loft("stitched shoe " + tag, [
            (x, .040, .026, .054, .112), (x, .050, .044, .056, .108),
            (x, .056, .064, .053, .094), (x, .042, .082, .047, .072),
            (x, .018, .096, .041, .050), (x, .002, .106, .037, .038),
        ], ink, shin, 28)
        loft("heel block " + tag, [
            (x, -.028, .008, .040, .036), (x, -.030, .024, .043, .038),
            (x, -.028, .036, .039, .034),
        ], sole, shin, 20, 0, False)

    # ---------------------------------------------------------------- courier kit
    # Bamboo message tube lashed across the lower back, brass caps and a red seal.
    stroke("message tube", [
        (-.132, -.126, .904, .024, .024), (-.060, -.136, .910, .027, .027),
        (.050, -.138, .917, .027, .027), (.136, -.128, .924, .024, .024),
    ], bamboo, "hips", 16)
    for sign in (-1, 1):
        cx = .136 * sign
        stroke("tube cap " + str(sign), [
            (cx, -.128, .924 if sign > 0 else .904, .027, .027),
            (cx + .012 * sign, -.127, .925 if sign > 0 else .903, .026, .026),
        ], brass, "hips", 14)
    stroke("tube seal", [
        (.014, -.138, .913, .030, .030), (.026, -.138, .914, .030, .030),
    ], red, "hips", 14)
    edging("seal tassel", [(.020, -.139, .906), (.017, -.141, .876), (.024, -.144, .850)],
           .0035, red, "hips")

    # Small leather satchel on the left hip, hung from the sash by two loops.
    loft("hip satchel", [
        (-.172, .055, .786, .020, .032), (-.176, .062, .804, .040, .048),
        (-.176, .064, .834, .043, .050), (-.172, .060, .862, .034, .042),
    ], leather, "hips", 24, .012)
    flap_rows = []
    for i in range(4):
        t = i / 3
        z = .812 + .050 * t
        front = .112 + .004 * t
        flap_rows.append(((-.208, front, z), (-.144, front, z)))
    ribbon("satchel flap", flap_rows, leather_dark, "hips", .005)
    loft("satchel stud", [(-.176, .116, .832, .004, .004), (-.176, .119, .836, .009, .008),
         (-.176, .116, .841, .004, .004)], brass, "hips", 12)
    for idx, lx in enumerate((-.150, -.202)):
        stroke("satchel strap " + str(idx), [
            (lx, .050, .928, .007, .007), (lx - .004, .058, .890, .007, .007),
            (lx - .002, .066, .860, .006, .006),
        ], leather, "hips", 10)

    # ---------------------------------------------------------------- head / face
    loft("neck", [(0, -.004, 1.204, .052, .048), (0, 0, 1.258, .055, .052),
         (0, 0, 1.300, .062, .058), (0, -.002, 1.336, .066, .062)], skin_tone, "head", 26)

    head_rings = [(1.298, .020, .052, .036), (1.318, .046, .074, .048),
                  (1.345, .062, .084, .062), (1.375, .072, .088, .074),
                  (1.403, .078, .090, .082), (1.430, .082, .092, .088),
                  (1.455, .083, .095, .093), (1.482, .082, .098, .097),
                  (1.516, .080, .090, .094), (1.545, .068, .068, .084),
                  (1.565, .028, .036, .052)]
    loops = []
    for h, w, front, back in head_rings:
        loop = []
        for i in range(40):
            a = tau * i / 40
            xx = w * math.sin(a)
            depth = math.cos(a) * (front if math.cos(a) > 0 else back)
            if math.cos(a) > 0:
                cheek = math.exp(-((abs(xx) - .056) / .028) ** 2)
                depth += cheek * (.012 * math.exp(-((h - 1.404) / .020) ** 2)
                                  - .005 * math.exp(-((h - 1.434) / .013) ** 2)) * math.cos(a)
            loop.append((xx, depth, h))
        loops.append(loop)
    shell("jaw and cheek planes", loops, skin_tone, "head")
    loft("nose bridge", [(0, .092, 1.382, .010, .006), (0, .100, 1.392, .017, .010),
         (0, .108, 1.399, .014, .015), (0, .101, 1.416, .009, .011),
         (0, .094, 1.444, .007, .006), (0, .092, 1.452, .005, .004)], skin_tone, "head", 18)
    loft("nose tip", [(0, .104, 1.389, .013, .010), (0, .110, 1.395, .016, .012),
         (0, .106, 1.402, .013, .010)], skin_tone, "head", 18)
    for s in (-1, 1):
        loft("nostril " + str(s), [(s * .009, .099, 1.389, .004, .003),
             (s * .011, .102, 1.392, .006, .004)], shade, "head", 12)
        loft("ear " + str(s), [(s * .083, -.004, 1.382, .005, .008),
             (s * .086, -.006, 1.398, .010, .014), (s * .087, -.011, 1.420, .011, .015),
             (s * .084, -.012, 1.436, .007, .010)], skin_tone, "head", 16)
        points = [(s * .015, .096, 1.423), (s * .044, .094, 1.435),
                  (s * .072, .074, 1.434), (s * .048, .091, 1.421),
                  (s * .036, .096, 1.420)]
        faces = [tuple(range(5)) if s > 0 else tuple(reversed(range(5)))]
        obj = part("almond eye " + str(s), points, faces, eye, "head")
        obj.data.materials[0].use_backface_culling = False
        loft("iris " + str(s), [(s * .043, .097, 1.423, .003, .002),
             (s * .043, .098, 1.427, .006, .003), (s * .043, .097, 1.432, .005, .003)],
             hair, "head", 12)
        edging("upper eyelid " + str(s), points[:3], .0024, hair, "head")
        stroke("ink brow " + str(s), [(s * .012, .101, 1.447, .003, .002),
            (s * .030, .101, 1.450, .005, .004), (s * .054, .089, 1.453, .005, .004),
            (s * .078, .069, 1.450, .001, .002)], hair, "head")
    loft("chin", [(0, .070, 1.302, .014, .006), (0, .078, 1.312, .018, .010),
         (0, .080, 1.324, .016, .008)], skin_tone, "head", 16)
    edging("mouth line", [(-.030, .086, 1.361), (-.012, .094, 1.363), (0, .097, 1.362),
            (.012, .094, 1.363), (.030, .086, 1.361)], .0016, shade, "head")
    stroke("lower lip", [(-.020, .090, 1.358, .001, .001), (0, .097, 1.355, .004, .005),
                          (.020, .090, 1.358, .001, .001)], shade, "head")

    # --------------------------------------------------------------- hair / band
    # Cloth headband hides the hairline; the hair is swept up into a bound bun.
    band_loops = []
    for z, lift in ((1.500, 0), (1.512, .002), (1.526, 0)):
        loop = []
        for i in range(40):
            a = tau * i / 40
            w, front, back = .099 + lift, .101 + lift, .106 + lift
            loop.append((w * math.sin(a), (front if math.cos(a) > 0 else back) * math.cos(a) - .002, z))
        band_loops.append(loop)
    shell("cinnabar headband", band_loops, red, "head")
    loft("headband knot", [(-.045, -.102, 1.498, .006, .006), (-.048, -.110, 1.510, .019, .013),
         (-.046, -.108, 1.522, .014, .010), (-.043, -.103, 1.530, .006, .005)],
         red, "head", 12)
    stroke("headband tail a", [(-.056, -.112, 1.512, .011, .004), (-.070, -.120, 1.470, .009, .004),
         (-.062, -.126, 1.428, .005, .003)], red, "head", 8)
    stroke("headband tail b", [(-.036, -.113, 1.508, .010, .004), (-.027, -.123, 1.468, .008, .003),
         (-.039, -.128, 1.424, .004, .002)], red, "head", 8)

    hair_loops = []
    for z, w, front, back in ((1.492, .088, .090, .092), (1.522, .099, .103, .104),
                              (1.548, .099, .102, .103), (1.572, .092, .094, .096),
                              (1.592, .077, .079, .082), (1.606, .054, .056, .060),
                              (1.615, .030, .032, .036)):
        loop = []
        for i in range(44):
            a = tau * i / 44
            loop.append((w * math.sin(a), (front if math.cos(a) > 0 else back) * math.cos(a) - .002, z))
        hair_loops.append(loop)
    shell("swept hair cap", hair_loops, hair, "head")
    # Back hair: wraps the rear of the skull from the headband down to the nape.
    back_rows = []
    for z, w, back in ((1.528, .101, .109), (1.502, .097, .106), (1.472, .095, .103),
                       (1.442, .093, .099), (1.408, .089, .092), (1.376, .082, .084),
                       (1.348, .073, .075), (1.326, .056, .064), (1.312, .040, .050)):
        row = []
        for i in range(15):
            a = math.radians(104 + 152 * i / 14)
            wobble = .003 * math.sin(i * 1.7 + z * 40)
            row.append((w * math.sin(a), (back + wobble) * math.cos(a) - .002, z))
        back_rows.append(row)
    grid("back hair", back_rows, hair, "head")
    for s in (-1, 1):
        stroke("temple lock " + str(s), [(s * .090, .028, 1.506, .012, .006),
            (s * .094, .036, 1.472, .010, .005), (s * .091, .042, 1.442, .007, .004),
            (s * .089, .044, 1.416, .002, .002)], hair, "head", 8)
    loft("knotted hair", [(.004, -.038, 1.610, .032, .032), (.004, -.042, 1.624, .050, .048),
         (.006, -.046, 1.640, .058, .054), (.005, -.044, 1.658, .051, .047),
         (.004, -.040, 1.674, .037, .035), (.003, -.036, 1.686, .016, .016)],
         hair, "head", 28, .035)
    loft("knot wrapping", [(.004, -.038, 1.608, .048, .046), (.004, -.040, 1.616, .053, .051),
         (.004, -.042, 1.624, .048, .046)], red, "head", 24, .02)
    stroke("hair pin", [(-.072, -.032, 1.624, .004, .004), (.078, -.048, 1.641, .004, .004)],
           brass, "head", 8)
    loft("pin head", [(.079, -.048, 1.640, .005, .005), (.084, -.049, 1.642, .010, .009),
         (.089, -.048, 1.641, .004, .004)], brass, "head", 12)
