"""Turn a character-only Blender data library into an immediately editable .blend.

Called by build_assets.py in a clean Blender process; the main file and the
other collections never enter the character project. No network, add-ons, UI
automation or external assets.
"""
import sys
from pathlib import Path
import bpy
from mathutils import Vector

source, output = map(Path, sys.argv[sys.argv.index("--")+1:])
bpy.ops.wm.read_factory_settings(use_empty=True)
empty = bpy.context.scene
with bpy.data.libraries.load(str(source), link=False) as (available, loaded):
    if "Traveller" not in available.scenes:
        raise ValueError("missing Traveller scene in character library")
    loaded.scenes = ["Traveller"]
scene=loaded.scenes[0]
bpy.context.window.scene=scene
if empty!=scene:
    bpy.data.scenes.remove(empty)
rig=scene.objects.get("traveller_rig")
if not rig or len(rig.data.bones)!=14:
    raise ValueError("active scene does not contain the 14-joint traveller")
rig.show_in_front=False
for tr in rig.animation_data.nla_tracks:
    tr.mute=tr.name!="idle"
rig["Preview"]="Idle is active. In the NLA Editor mute idle and unmute any one of the other seven tracks to audition it."
scene.frame_set(1);scene.frame_start=1;scene.frame_end=61
view=Vector((-.85,-3.1,.92));focus=Vector((0,0,.85))
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type!="VIEW_3D":continue
        v=area.spaces.active
        v.region_3d.view_distance=2.64
        v.region_3d.view_location=focus
        v.region_3d.view_rotation=(focus-view).to_track_quat("-Z","Y")
        v.shading.type="SOLID";v.shading.color_type="MATERIAL"
        v.overlay.show_overlays=False
bpy.context.preferences.filepaths.save_version=0
bpy.ops.wm.save_as_mainfile(filepath=str(output),compress=True)
