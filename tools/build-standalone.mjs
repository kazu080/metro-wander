import { readFile, writeFile } from 'node:fs/promises';
const read = path => readFile(new URL('../'+path, import.meta.url),'utf8');
const [html, css, data, config, ...modules] = await Promise.all(['index.html','styles.css','data/stations.json','firebase-config.js','js/network.mjs','js/game.mjs','js/sync.mjs','js/app.mjs'].map(read));
let source=modules.join('\n').replace(/^import .* from .*;\s*$/gm,'').replace(/^export /gm,'');
source=config.replace(/^export /gm,'')+'\n'+source;
source=source.replace("    const response=await fetch(new URL('../data/stations.json',import.meta.url));\n    if(!response.ok)throw new Error('駅データを取得できませんでした。');\n    const data=await response.json();",'    const data='+data.trim()+';');
const output=html.replace(/<link rel="stylesheet" href="\.\/styles\.css(?:\?[^"]*)?">/,'<style>'+css+'</style>').replace(/<script type="module" src="\.\/js\/app\.mjs(?:\?[^"]*)?"><\/script>/,'<script type="module">'+source.replaceAll('</script','<\\/script')+'</script>');
await writeFile(new URL('../standalone.html',import.meta.url),output);
console.log('Created standalone.html (local single-device play, no server needed)');
