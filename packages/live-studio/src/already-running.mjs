export const exitAlreadyRunning = (name, existing, logFile, lan, portArg) => {
  const url = `http://localhost:${existing.port}`;
  if (lan && !existing.lan) {
    console.error(
      `this film's ${name} already runs at ${url}: stop it first (bun run ${name} --stop), then start it with --lan`,
    );
    process.exit(1);
  }
  console.log(`${name} already running at ${url}`);
  if (portArg && Number(portArg) !== existing.port)
    console.log(
      `it stays on port ${existing.port}: to move it to ${portArg}, bun run ${name} --stop, then start it again`,
    );
  for (const link of Array.isArray(existing.tailscale) ? existing.tailscale : [])
    console.log(`creator's link: ${link}`);
  if (existing.pid) console.log(`pid: ${existing.pid}`);
  console.log(`log: ${logFile}`);
  process.exit(0);
};
