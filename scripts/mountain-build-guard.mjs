// 构建产物对账护栏：磁盘 dist/mountain.html 与 5392 实际 HTTP 响应必须是同一份字节。
// 症状：探针「读磁盘算 gzip/sha、走 HTTP 测行为」是两条通道；5392 可能服务旧构建，
// 产出「gzip 读数来自新文件、行为来自旧文件」的自相矛盾全绿。
//
// 用法：node scripts/mountain-build-guard.mjs [baseUrl]
// 也可被探针 import { checkBuild } 作为前置断言；不匹配直接抛错/退出 1。
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

export async function checkBuild(base = "http://127.0.0.1:5392", timeoutMs = 20000) {
  const file = resolve(ROOT, "dist/mountain.html");
  if (!existsSync(file)) throw new Error("missing build: " + file);
  const diskBytes = readFileSync(file);
  const disk = {
    file,
    rawBytes: diskBytes.length,
    gzipLevel6Bytes: gzipSync(diskBytes, { level: 6 }).length,
    sha256: sha256(diskBytes),
    mtime: statSync(file).mtime.toISOString(),
  };
  const url = `${base.replace(/\/$/, "")}/mountain.html?nocache=${Date.now()}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), cache: "no-store" });
  const httpBytes = Buffer.from(await res.arrayBuffer());
  const http = {
    url,
    status: res.status,
    rawBytes: httpBytes.length,
    sha256: sha256(httpBytes),
  };
  return {
    ok: res.ok && http.sha256 === disk.sha256,
    base,
    match: http.sha256 === disk.sha256,
    disk,
    http,
    checkedAt: new Date().toISOString(),
  };
}

export function assertBuild(result) {
  if (!result.ok) {
    throw new Error(`build mismatch: disk ${result.disk.sha256.slice(0, 12)} (${result.disk.rawBytes} B) vs http ${result.http.sha256.slice(0, 12)} (${result.http.status}, ${result.http.rawBytes} B) @ ${result.base}; restart/repoint the static server before trusting any probe evidence`);
  }
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] ?? process.env.MOUNTAIN_URL ?? "http://127.0.0.1:5392";
  try {
    const r = assertBuild(await checkBuild(base));
    console.log(JSON.stringify({ ok: true, base: r.base, diskSha256: r.disk.sha256, httpSha256: r.http.sha256, raw: r.disk.rawBytes, gzip6: r.disk.gzipLevel6Bytes, checkedAt: r.checkedAt }, null, 1));
  } catch (e) {
    console.error(String(e?.message ?? e));
    process.exit(1);
  }
}
