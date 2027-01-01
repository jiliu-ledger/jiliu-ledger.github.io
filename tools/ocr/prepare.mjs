// Materialize only pinned, same-origin browser assets. build-shell --check
// verifies every output against the reviewed release before publication.
import {readFile,writeFile} from 'node:fs/promises'
const source=name=>readFile(new URL('node_modules/'+name,import.meta.url))
const write=(name,data)=>writeFile(new URL('../../app/'+name,import.meta.url),data)
for(const [target,path] of Object.entries({
  'ocr-engine.mjs':'tesseract.js/dist/tesseract.esm.min.js',
  'ocr-worker.js':'tesseract.js/dist/worker.min.js',
  'ocr-core.js':'tesseract.js-core/tesseract-core-lstm.wasm.js',
  'chi_sim.traineddata.gz':'@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz'
})) await write(target,await source(path))
const notices=['Tesseract.js, Tesseract.js-core and Tesseract chi_sim trained data · Apache 2.0',
  'https://github.com/naptha/tesseract.js · https://github.com/tesseract-ocr/tessdata_fast']
for(const path of ['tesseract.js/LICENSE.md','tesseract.js/dist/worker.min.js.LICENSE.txt','tesseract.js/dist/tesseract.min.js.LICENSE.txt'])notices.push(String(await source(path)))
await write('ocr-notices.txt',notices.join('\n\n'))
