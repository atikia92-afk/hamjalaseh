// Keep the GitHub Pages root entry in sync with the standalone app in dist/.
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;
const html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8')
 .replace('href="styles.css"','href="dist/styles.css"')
 .replace('src="app.js"','src="dist/app.js"');
fs.writeFileSync(path.join(root,'index.html'),html);
console.log('Synced GitHub Pages entry point.');
