"""Regression check for the actual browser GLB against the canonical skeleton template."""
from pathlib import Path
import argparse, hashlib, json, struct
import numpy as np

CLIPS={"idle":61,"step":33,"spear_thrust":39,"sword_cut":26,"sword_parry":15,"whip_cast":39,"bow_draw":44,"hit":15}
TYPES={5121:"u1",5123:"<u2",5125:"<u4",5126:"<f4"}
DIMS={"SCALAR":1,"VEC3":3,"VEC4":4,"MAT4":16}

def load(path):
    raw=Path(path).read_bytes()
    assert len(raw)==struct.unpack_from("<I",raw,8)[0] and raw[:4]==b"glTF"
    size=struct.unpack_from("<I",raw,12)[0]
    d=json.loads(raw[20:20+size]); b=raw[28+size:]
    def values(i):
        a=d["accessors"][i];v=d["bufferViews"][a["bufferView"]]
        dtype=np.dtype(TYPES[a["componentType"]]); n=DIMS[a["type"]]
        step=v.get("byteStride",dtype.itemsize*n)
        return np.ndarray((a["count"],n),dtype=dtype,buffer=b,
            offset=v.get("byteOffset",0)+a.get("byteOffset",0),strides=(step,dtype.itemsize))
    return d,values
def name(d,i):return d["nodes"][i]["name"]
def frame_count(d,a):
    return round(1+60*(max(d["accessors"][s["input"]]["max"][0] for s in a["samplers"])-
                        min(d["accessors"][s["input"]]["min"][0] for s in a["samplers"])))
def rig_signature(d):
    # Leaf and parent transforms are compared independent of node ordering.
    parents={name(d,c):nd["name"] for nd in d["nodes"] for c in nd.get("children",[])}
    return {nd["name"]:(parents.get(nd["name"]),nd.get("translation",[0,0,0]),
                        nd.get("rotation",[0,0,0,1]),nd.get("scale",[1,1,1]))
            for nd in d["nodes"] if nd["name"] in {name(d,j) for j in d["skins"][0]["joints"]}|
                                                 {"weapon_socket_l","weapon_socket_r"}}

def verify(base,model):
    d,arr=load(model); b,source=load(base)
    assert len(d["skins"])==1 and len(d["skins"][0]["joints"])==14
    assert not d.get("images") and not d.get("textures")
    assert rig_signature(d)==rig_signature(b)
    assert np.array_equal(arr(d["skins"][0]["inverseBindMatrices"]),source(b["skins"][0]["inverseBindMatrices"]))
    assert {a["name"]:frame_count(d,a) for a in d["animations"]}==CLIPS
    for a in d["animations"]:
        for c in a["channels"]:
            s=a["samplers"][c["sampler"]];times=arr(s["input"])[:,0]; q=arr(s["output"])
            assert np.all(np.diff(times)>0) and len(times)==len(q)
            if c["target"]["path"]=="rotation":
                assert np.allclose(np.linalg.norm(q,axis=1),1,atol=1e-5)
    pos=[]; faces=0;vtx=0; meshstats=[]
    for m in d["meshes"]:
        for p in m["primitives"]:
            at=p["attributes"]; verts=arr(at["POSITION"]);j=arr(at["JOINTS_0"]);w=arr(at["WEIGHTS_0"])
            assert np.max(arr(p["indices"]))<len(verts)
            assert j.max()<14 and d["accessors"][at["WEIGHTS_0"]]["normalized"] and np.all(w.sum(axis=1)==255)
            assert np.isfinite(verts).all() and np.isfinite(arr(at["NORMAL"])).all()
            n=len(arr(p["indices"]))//3; meshstats.append((m["name"],n))
            pos.append(verts);faces+=n;vtx+=len(verts)
    pts=np.vstack(pos); lo=pts.min(axis=0);hi=pts.max(axis=0)
    assert abs(lo[1]-.012)<.002 and abs(hi[1]-1.677)<.005
    assert faces<30000 and Path(model).stat().st_size<1_200_000
    return {"bytes":Path(model).stat().st_size,"sha256":hashlib.sha256(Path(model).read_bytes()).hexdigest(),
      "trianglesAllLayers":faces,"trianglesCourier":sum(n for k,n in meshstats if "role-rival-" not in k),
      "trianglesRival":sum(n for k,n in meshstats if "role-courier-" not in k),
      "verticesAllLayers":vtx,"materialBatchesStored":len(meshstats),"textureCount":0,"boundsMetres":[lo.tolist(),hi.tolist()],
      "jointCount":14,"socketNames":["weapon_socket_l","weapon_socket_r"],"bindPoseMatchesBaseline":True,
      "allWeightBytesSumTo255":True,"clipsFramesInclusive":CLIPS}
if __name__=="__main__":
    ap=argparse.ArgumentParser();ap.add_argument("base",nargs="?",default="public/assets/v2/traveller-base.glb");ap.add_argument("glb",nargs="?",default="public/assets/v2/traveller.glb");args=ap.parse_args()
    print(json.dumps(verify(args.base,args.glb),indent=2))
