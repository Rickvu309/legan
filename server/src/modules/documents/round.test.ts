import { test } from 'node:test'
import { testSignIn } from '../identity/index.ts'
import { setup } from './testing/documents.ts'
import { blocksToMarkdown } from './markdown.ts'
import type { DocumentBody } from './model.ts'
test('text and stored pictures',async()=>{
 const s=await setup()
 const browser=await testSignIn(s.app,s.platform)
 const runner=s.runner(await s.pair(browser.accountId))
 const body:DocumentBody=[{id:'a',type:'ol',text:'x'},{id:'b',type:'ol',text:'y',start:35}]
 await s.newDocument(browser,'doc-1',{title:'Steps',body})
 await s.ask(browser,'doc-1')
 await runner.finish(await runner.claim(),{'report.md':'2. y\n'})
 const saved=(await s.doc(browser.accountId,'doc-1')).data['body'] as DocumentBody
 const pics:DocumentBody=[{type:'picture',id:'p',file:'f',width:2,height:2,alt:'map'},{type:'p',text:'[Picture: map]',html:'<code>[Picture: map]</code>',id:'b'}]
 const shown=await s.documents.markdown(browser.accountId,[pics])
 const put=await s.documents.blocks(browser.accountId,'see [Picture: map]',pics)
 const ordinary=await s.documents.blocks(browser.accountId,'see [Picture: map]',pics.slice(0,1))
 const number=await s.documents.blocks(browser.accountId,'4. y',[{id:'b',type:'ol',text:'y',start:3}])
 throw new Error(JSON.stringify({before:blocksToMarkdown(body),after:blocksToMarkdown(saved),shown,put,ordinary,number}))
})
