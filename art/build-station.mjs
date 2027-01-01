// Standalone, offline rebuild of station.glb. Does not touch figures, scenes or props.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {yard,obstacles} from '../src/engine/yard.ts';
const source=fileURLToPath(new URL('./station_architecture.py',import.meta.url));
const out=process.argv[2]||fileURLToPath(new URL('../public/assets/v2/station.glb',import.meta.url));
const py=process.env.PYTHON|| (process.platform==='win32'?'python':'python3');
const r=spawnSync(py,['-B','-c',
  'import sys,json,runpy; n,t=runpy.run_path(sys.argv[1])["build"](sys.argv[2],json.loads(sys.argv[3]));print(f"station: {n} meshes, {t} triangles")',
  source,out,JSON.stringify({yard,obstacles})],{stdio:'inherit'});
if(r.error)throw r.error;process.exit(r.status??1);
