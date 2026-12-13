import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function build() {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, 'src/game.js')],
    bundle: true,
    minify: true,
    format: 'iife',
    write: false,
    target: ['es2020'],
  });

  const jsCode = result.outputFiles[0].text;
  const tpl = fs.readFileSync(path.join(__dirname, 'src/template.html'), 'utf8');
  // 必须使用函数回调避免 JS 代码中的 $& / $' / $$ 触发 String.prototype.replace 特殊替换语义
  const safeJs = jsCode.replace(/<\/script>/gi, '<\\/script>');
  const finalHtml = tpl.replace(
    '<!-- INLINE_BUNDLE_PLACEHOLDER -->',
    () => `<script>\n${safeJs}\n</script>`
  );

  const outDir = path.join(__dirname, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, 'corridor-1998.html');
  fs.writeFileSync(outPath, finalHtml, 'utf8');
  fs.writeFileSync(path.join(outDir, 'index.html'), finalHtml, 'utf8');

  // 同时在根目录写一份 index.html 供 GitHub Pages (main 分支根目录) 与本地双击打开
  fs.writeFileSync(path.join(__dirname, 'index.html'), finalHtml, 'utf8');

  const kb = (Buffer.byteLength(finalHtml, 'utf8') / 1024).toFixed(1);
  console.log(`Build success -> ${outPath} & dist/index.html (${kb} KB, 100% self-contained single HTML)`);
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
