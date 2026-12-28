const fs = require('fs');
const path = require('path');
const { minify } = require('terser');

const distRoot = path.resolve(__dirname, '../dist');
const esmRoot = path.join(distRoot, 'esm');

function filesIn(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? filesIn(file) : entry.name.endsWith('.js') ? [file] : [];
  });
}

function addJsExtensionsToEsm(code) {
  // Append `.js` to relative ESM import/export specifiers so Node ESM, Metro, Expo, and Vite resolve identically.
  return code
    .replace(/((?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"])(\.\.?\/[^'"]+)(['"])/g, (match, pre, spec, post) => {
      if (spec.endsWith('.js') || spec.endsWith('.mjs') || spec.endsWith('.json')) return match;
      return `${pre}${spec}.js${post}`;
    });
}

async function run() {
  if (fs.existsSync(esmRoot)) {
    fs.writeFileSync(path.join(esmRoot, 'package.json'), JSON.stringify({ type: 'module' }, null, 2) + '\n');
  }

  const allFiles = filesIn(distRoot);
  await Promise.all(allFiles.map(async file => {
    const isEsm = file.startsWith(esmRoot + path.sep);
    let source = fs.readFileSync(file, 'utf8');
    if (isEsm) {
      source = addJsExtensionsToEsm(source);
    }
    const output = await minify(source, {
      module: isEsm,
      compress: { passes: 2, toplevel: true },
      mangle: { toplevel: true },
      format: { comments: false },
    });
    if (!output.code) throw new Error(`Terser produced no output for ${file}`);
    fs.writeFileSync(file, output.code);
  }));
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
