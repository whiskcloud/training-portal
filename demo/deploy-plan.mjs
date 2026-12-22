export const readTarget = (target) => {
  const m = /^([a-z0-9][a-z0-9-]*)\/([a-z0-9][a-z0-9-]*)$/.exec(target);
  return m ? { org: m[1], app: m[2] } : undefined;
};

export const targetProblem = (target) =>
  target
    ? `WHISK_DEMO_APP is "${target}", which is not <org>/<app>. Set it like WHISK_DEMO_APP=examples/training.`
    : "WHISK_DEMO_APP is not set. Set it to the demo app as <org>/<app>, like WHISK_DEMO_APP=examples/training npm run deploy:demo.";

export const shippedFiles = (listed) => listed.split("\0").filter((f) => f && !f.startsWith(".whisk/"));

export const replacedFiles = (cloned) => cloned.filter((f) => f !== ".git" && f !== ".whisk");

export const demoManifest = (manifest, app) => manifest.replace(/^name: .*$/m, `name: ${app}`);
