"""#71 占位人物模型：方块人。用于验证 YICUN_TRAVELLER_MODEL 替换链路，
不作为正式美术资产。签名与 art/traveller_model.py 的 build_traveller 一致，
骨骼/挂点/动作由 build_assets.py 主体创建，这里只提供几何。
"""

import math


def build_traveller(body_art, rig, mesh, skin, pigment, coat, fold, ink, cloth, cinnabar):
    def box(name, center, size, finish, joint):
        x, y, z = center
        a, b, c = [k * 0.5 for k in size]
        vertices = [(x + i * a, y + j * b, z + k * c) for k in (-1, 1)
                    for i, j in [(-1, -1), (1, -1), (1, 1), (-1, 1)]]
        faces = [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4),
                 (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
        return skin(mesh(name, vertices, faces, body_art, finish), joint)

    # 单位米，原点双脚之间，面向 -Y（与正式模型同约定）
    box("placeholder_torso", (0, 0, 1.05), (.30, .20, .55), coat, "spine")
    box("placeholder_head", (0, 0, 1.55), (.20, .20, .20), cloth, "head")
    box("placeholder_pelvis", (0, 0, .72), (.26, .18, .18), fold, "hips")
    box("placeholder_sash", (0, 0, .84), (.27, .19, .06), cinnabar, "hips")
    for sign, side in ((-1, "L"), (1, "R")):
        box(f"placeholder_upper_arm.{side}", (sign * .24, 0, 1.08), (.09, .09, .34), coat, f"upper.{side}")
        box(f"placeholder_fore_arm.{side}", (sign * .26, -.05, .90), (.08, .08, .30), fold, f"fore.{side}")
        box(f"placeholder_hand.{side}", (sign * .27, -.10, .74), (.08, .08, .10), cloth, f"hand.{side}")
        box(f"placeholder_thigh.{side}", (sign * .09, 0, .52), (.11, .11, .40), ink, f"thigh.{side}")
        box(f"placeholder_shin.{side}", (sign * .09, 0, .20), (.10, .10, .36), ink, f"shin.{side}")
