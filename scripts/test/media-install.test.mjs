import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../media/install.py", import.meta.url));
const prefix =
  "import runpy,sys,zipfile,hashlib; from pathlib import Path; m=runpy.run_path(sys.argv[1]); root=Path(sys.argv[2]); ";

test("extract_verified rejects traversal and bad hashes before writing, and resumes interrupted extraction", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-install-extract-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const code =
    prefix +
    "sentinel=root/'keep'; sentinel.write_bytes(b'kept'); " +
    "bad=root/'bad.zip'; z=zipfile.ZipFile(bad,'w'); z.writestr('../keep',b'evil'); z.close(); " +
    "bsha=hashlib.sha256(bad.read_bytes()).hexdigest()\n" +
    "for cs in ['0'*64, bsha]:\n" +
    " try: m['extract_verified'](bad,root/'out_bad',cs,bad.stat().st_size)\n" +
    " except ValueError: pass\n" +
    " else: raise AssertionError('unsafe archive accepted')\n" +
    "assert sentinel.read_bytes()==b'kept' and not (root/'out_bad').exists()\n" +
    "archive=root/'asset.zip'; dest=root/'out'; payload=b'a'*3000000\n" +
    "with zipfile.ZipFile(archive,'w') as z: z.writestr('runtime.dll',payload)\n" +
    "sha=hashlib.sha256(archive.read_bytes()).hexdigest(); size=archive.stat().st_size\n" +
    "orig=zipfile.ZipExtFile.read; calls=0\n" +
    "def intr(self,*a,**kw):\n global calls; calls+=1\n if calls==2: raise KeyboardInterrupt('stop')\n return orig(self,*a,**kw)\n" +
    "zipfile.ZipExtFile.read=intr\n" +
    "try: m['extract_verified'](archive,dest,sha,size)\n" +
    "except KeyboardInterrupt: pass\n" +
    "finally: zipfile.ZipExtFile.read=orig\n" +
    "assert not (dest/'runtime.dll').exists()\n" +
    "m['extract_verified'](archive,dest,sha,size)\n" +
    "assert (dest/'runtime.dll').read_bytes()==payload";
  const r = spawnSync("python", ["-c", code, script, root], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
});

test("fresh and interrupted source clones check out files when HEAD equals their pin", (t) => {
  const root = mkdtempSync(join(tmpdir(), "media-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const code =
    prefix +
    "import subprocess; repo=root/'origin'; repo.mkdir(); subprocess.run(['git','init',str(repo)],check=True,capture_output=True); (repo/'CMakeLists.txt').write_text('project(test)'); subprocess.run(['git','-C',str(repo),'add','.'],check=True); subprocess.run(['git','-C',str(repo),'-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','fixture'],check=True,capture_output=True); pin=subprocess.check_output(['git','-C',str(repo),'rev-parse','HEAD'],text=True).strip()\nfor name in ['fresh','resumed']:\n source=root/name\n if name=='resumed': subprocess.run(['git','clone','--no-checkout',str(repo),str(source)],check=True,capture_output=True)\n m['prepare_source'](str(repo),pin,source)\n assert (source/'CMakeLists.txt').read_text()=='project(test)'";
  const r = spawnSync("python", ["-c", code, script, root], { encoding: "utf8", timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
});
