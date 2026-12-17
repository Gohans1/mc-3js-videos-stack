const closedZipFiles = new WeakSet();

export function trackZipClose(zipFile) {
  zipFile.once("close", () => {
    closedZipFiles.add(zipFile);
  });
}

export async function awaitZipClose(zipFile, timeoutMs = 2000) {
  if (zipFile.isOpen) zipFile.close();
  if (closedZipFiles.has(zipFile)) return;
  await new Promise((done) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      zipFile.off("close", finish);
      zipFile.off("error", finish);
      done();
    };
    const timer = setTimeout(finish, timeoutMs);
    timer.unref?.();
    zipFile.once("close", finish);
    zipFile.once("error", finish);
    if (closedZipFiles.has(zipFile)) finish();
  });
}
