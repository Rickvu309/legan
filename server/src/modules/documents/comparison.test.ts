import { test } from 'node:test'
import * as a from './earlier.ts'
import * as b from './current.ts'
import * as old from './earlierPictures.ts'
import * as now from './pictureWords.ts'
import { parseDocumentBody } from './model.ts'
import { exportDocx } from './docx.ts'
import { readWord } from './pdfWord.ts'
import { setup } from './testing/documents.ts'
import { testSignIn } from '../identity/index.ts'
import { readPdf } from './fixtures.testkit.ts'
import { exportPdf } from './pdf.ts'
const samples = ['- parent\n  - nested\n    1. one\n    2. two\n- end','3. one\n   - nested\n4. two','1. one\n2. two','- [x] yes\n- [ ] no','> words\n>\n> next','> [!NOTE]\n> alert','<div>text</div>','a <u>rich</u> word','a<br>   word','a<br>&#32; word','a<br>\u00a0word','a<br>\tword','שלום עולם **שלום**','> مرحبا\n> بالعالم','[text](https://example.org)','[word][ref]\n\n[ref]: /local','![word](img.png)','| A | B |\n|---|---|\n| a\\|b | **x** |','| A | B |\n|---|---|\n| <a href="https://example.org/a\\|b">word</a> | c |','~~~js\nlet x = 2\n~~~','    indent','---','## Title','a\n===','a  \n    word','~~strike~~','A\n\n'.repeat(4200),'X'.repeat(210000),'Y'.repeat(2100000)]
const clean = (r: ReturnType<typeof a.markdownToBlocks>)=>r.ok?r.value:r.problems
test('stored reports',async()=>{
 const report=[]
 for(const [i,src] of samples.entries()){
 const pair=[a,b].map(m=>{
 const first=m.markdownToBlocks(src,{by:'legan',reportCharts:true})
 if(!first.ok)return [false,first.problems[0]?.message]
 const parsed=parseDocumentBody(JSON.parse(JSON.stringify(first.value)))
 if(!parsed.ok)throw new Error('parse')
 const body=parsed.value
 const out=m.blocksToMarkdown(body)
 const back=m.markdownToBlocks(out,{previous:body,by:'legan',reportCharts:true})
 const edit=m.markdownToBlocks('top\n\n'+out+'\nend',{previous:body,by:'legan',reportCharts:true})
 return [body,out,clean(back),clean(edit)]
 })
 if(JSON.stringify(pair[0])!==JSON.stringify(pair[1])) report.push([i,...pair.map(row=>JSON.stringify(row.slice(0,2)).slice(0,350))])
 }
 const s=await setup()
 const browser=await testSignIn(s.app,s.platform)
 for(const [i,[body,src]] of ([
 [[{id:'a',type:'p',text:'x'}],'x\u00a0'],
 [[{id:'a',type:'p',text:'x\u00a0'}],'x'],
 [[{id:'a',type:'p',text:'x',html:'<span style="color:red">x</span>'},{id:'b',type:'p',text:'x'}],'y\n\nx'],
 [[{id:'a',type:'ol',text:'x'},{id:'b',type:'ol',text:'y',start:35}],'2. y'],
 [[{id:'a',type:'ol',text:'x'},{id:'b',type:'ol',text:'y',start:35}],'1. x\n2. y'],
 [[{id:'a',type:'p',text:'x\n  y'}],null],
 [[{id:'a',type:'p',text:'x'}],'a<br>&#32; word'],
 [[{id:'a',type:'ol',text:'x',start:7}],'3. x'],
 [[{id:'a',type:'p',text:'x'},{id:'b',type:'p',text:'x',html:'<span style="color:red">x</span>'}],'x'],
 ] as [import('./model.ts').DocumentBody,string|null][]).entries()){
 const pair=[]
 for(const m of [a,b]){
 const md=src??m.blocksToMarkdown(body)
 const result=m.markdownToBlocks(md,{previous:body,by:'legan',reportCharts:true})
 if(!result.ok){pair.push(result);continue}
 const id:string='sample-'+i+'-'+pair.length
 await s.newDocument(browser,id,{title:'Sample',body})
 await s.save(browser,id,{requestId:id,baseRev:1,body:result.value,newVersion:true})
 const saved:import('./model.ts').DocumentBody=(await s.doc(browser.accountId,id)).data['body'] as import('./model.ts').DocumentBody
 const word=(await readWord((await exportDocx({title:'Sample',body:saved})).bytes)).blocks.map(x=>x.kind==='paragraph'?[x.label]:[])
 const pdf=(await readPdf((await exportPdf({title:'Sample',body:saved},{at:new Date()})).bytes)).text
 pair.push([saved,m.blocksToMarkdown(saved),word,pdf])
 }
 report.push(['save'+i,...pair])
 }
 for(const p of [old,now]){
 for(const alt of ['e\u0301','map']){
 const held=p.holdPictures([{type:'picture',id:'p',file:'f',width:2,height:2,alt},{type:'p',text:'[Picture: map]',html:'<code>[Picture: map]</code>',id:'b'}]).held
 if(alt==="map") report.push(p.heldPictures("see [Picture: map]",held))
 report.push(p.heldPictures(p.saidPictures(b.blocksToMarkdown(held)),held))
 }
 }
 throw new Error(JSON.stringify(report))
})
