export const exitAlreadyRunning = (name, existing, logFile, lan) => {
  const url = `http://localhost:${existing.port}`;
  if (lan && !existing.lan) {
    console.error(
      `this film's ${name} already runs at ${url}: stop it first (bun run ${name} --stop), then start it with --lan`,
    );
    process.exit(1);
  }
  console.log(`${name} already running at ${url}`);
  for (const link of Array.isArray(existing.tailscale) ? existing.tailscale : [])
    console.log(`creator's link: ${link}`);
  if (existing.pid) console.log(`pid: ${existing.pid}`);
  console.log(`log: ${logFile}`);
  process.exit(0);
};
