"""Original secondary acting shared by editable Blender actions and the offline GLB baker.

Inputs are the exact catalogue clips, their normalised, unshifted time, and a
bone's LOCAL frame. Additions are rotations only: do not retime attacks, drive
the root, move sockets or introduce extra clips/joints. game rules never call this.
"""
from math import cos, sin, pi, tau


def channels(clip):
    if clip == "step":
        return ("thigh.L", "thigh.R", "shin.L", "shin.R")
    if clip == "idle":
        return ("head", "spine", "upper.L", "upper.R", "fore.L", "fore.R")
    return ("head", "spine", "upper.L", "fore.L", "upper.R", "fore.R")


def bell(t, left, centre, right):
    if not left < t < right:
        return 0.
    if t < centre:
        return (1 - cos(pi * (t - left) / (centre - left))) * .5
    return (1 + cos(pi * (t - centre) / (right - centre))) * .5


def secondary(clip, bone, t):
    if t <= 0 or t >= 1:
        return (0., 0., 0.)
    if clip == "idle":
        breath = .5 - .5 * cos(tau*t)
        sway = sin(tau*t)
        left = 1 if bone.endswith(".L") else -1
        if bone == "spine": return (.026*breath, .046*sway, -.019*breath)
        if bone == "head":  return (-.018*breath, -.071*sway, .026*breath)
        if bone.startswith("upper"): return (-.035*breath, left*.058*breath, left*.017*sway)
        return (.045*breath, left*.024*sway, 0.)
    if clip == "step":
        # A little knee fold on pickup and settle on the following pass. At 0
        # the feet use exactly the neutral pose (the game's stationary gait).
        left = bone.endswith(".L")
        pickup = bell(t,.02,.205,.45) if left else bell(t,.52,.705,.95)
        settle = bell(t,.43,.56,.78) if left else bell(t,.0,.095,.25)
        if bone.startswith("shin"): return (.146*pickup - .038*settle, 0., 0.)
        return (-.056*pickup + .019*settle, 0., (1 if left else -1)*.018*pickup)
    apex, end, direction = {
        "sword_cut": (.23,.48,1.), "spear_thrust": (.21,.46,-.60),
        "whip_cast": (.20,.45,.90), "bow_draw": (.36,.56,-.50),
        "sword_parry": (.19,.52,-.83), "hit": (.11,.38,.80)
    }[clip]
    look = bell(t,0.,apex,end)
    settle = bell(t,apex,end,min(.98,end+.38))
    if bone == "head": return (-.04*look+.032*settle, direction*(.118*look-.076*settle), -.038*settle)
    if bone == "spine": return (.021*settle, -.035*direction*look, .025*settle)
    if bone == "upper.L": return (-.075*look+.068*settle, .045*direction*look, .064*settle)
    if bone == "fore.L": return (.083*look-.046*settle, 0., -.039*direction*look)
    return (0.,0.,0.)


def angle_offset(clip, bone, t):
    # A shared asymmetric rest pose avoids parallel, level fists on the stop
    # frame. Fade the rest pose during a gesture; never retime/bias its climax.
    secondary_angles=secondary(clip,bone,t)
    relaxed={
        "upper.L":(.23,.025,-.15),"fore.L":(-.18,-.035,.25),
        "upper.R":(-.065,.04,-.03),"fore.R":(.065,-.04,.055),
    }
    if bone not in relaxed or clip=="step":
        return secondary_angles
    if clip=="idle": amount=1.
    elif t<.20: amount=.5+.5*cos(pi*t/.20)
    elif t>.70: amount=.5-.5*cos(pi*(t-.70)/.30)
    else: amount=0.
    return tuple(x+amount*y for x,y in zip(secondary_angles,relaxed[bone]))


def delta_quat(clip,bone,t):
    """XYZ Euler to glTF local quaternion, [x,y,z,w], same as Blender XYZ."""
    xx,yy,zz = (a*.5 for a in angle_offset(clip,bone,t))
    x,y,z=sin(xx),sin(yy),sin(zz)
    a,b,c=cos(xx),cos(yy),cos(zz)
    return (x*b*c-a*y*z,a*y*c+x*b*z,a*b*z-x*y*c,a*b*c+x*y*z)


def refine_blender(clip, first, last, rig, scene):
    # Sample original Beziers BEFORE adding keys. This also works on Blender 5
    # layered actions; it does not depend on the deprecated action.fcurves API.
    from mathutils import Quaternion
    names=channels(clip)
    original={}
    for frame in range(first,last+1):
        scene.frame_set(frame)
        for name in names:
            original[frame,name]=rig.pose.bones[name].rotation_euler.to_quaternion()
    previous={}
    for frame in range(first,last+1):
        for name in names:
            x,y,z,w=delta_quat(clip,name,(frame-first)/(last-first))
            q=original[frame,name] @ Quaternion((w,x,y,z))
            rot=q.to_euler("XYZ",previous[name]) if name in previous else q.to_euler("XYZ")
            bone=rig.pose.bones[name]
            bone.rotation_euler=rot
            bone.keyframe_insert(data_path="rotation_euler",frame=frame,group=name)
            previous[name]=rot
    scene.frame_set(first)
