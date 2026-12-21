// Keep the GitHub Pages root entry in sync with the standalone app in dist/.
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const root=__dirname;
let html=fs.readFileSync(path.join(root,'dist/index.html'),'utf8');
for(const file of ['styles.css','speech.css','speech.js','meeting-runtime.js','minutes.js','learning.js','minutes-import.js','app.js','workspace.js']){
 const version=crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'dist',file))).digest('hex').slice(0,12);
 const expression=new RegExp('((?:href|src)=")'+file.replace('.', '\\.')+'(?:\\?v=[a-f0-9]+)?(")','g');
 html=html.replace(expression,(_,prefix,suffix)=>prefix+file+'?v='+version+suffix);
}
fs.writeFileSync(path.join(root,'dist/index.html'),html);
fs.writeFileSync(path.join(root,'index.html'),html.replace(/(href|src)="((?:styles\.css|speech\.(?:css|js)|meeting-runtime\.js|minutes\.js|learning\.js|minutes-import\.js|app\.js|workspace\.js)\?v=[a-f0-9]+)"/g,'$1="dist/$2"'));
console.log('Synced GitHub Pages entry point.');
