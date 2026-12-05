// Production entry: adapter-node's handler, after dropping root.
// The image's entrypoint starts us as root to give VIGIL_RUN_AS the data folder;
// switch to that user before loading the app, so nothing it writes is owned by root.
const runAs = process.env.VIGIL_RUN_AS;
if (runAs && process.getuid?.() === 0) {
	process.initgroups(runAs, runAs);
	process.setgid(runAs);
	process.setuid(runAs);
}

await import('./build/index.js');
