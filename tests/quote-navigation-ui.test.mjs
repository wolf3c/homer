import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {createElement,Fragment} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {previewQuoteText,hasMessageBody,sourceQuote,sourceMessageText} from '../src/message-quote.ts';
const require=createRequire(import.meta.url);
function component(file,name,bindings){
 const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);
 const source=ast.statements.find(n=>ts.isFunctionDeclaration(n)&&n.name?.text===name);
 const js=ts.transpileModule(source.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
 return Function('require','exports',...Object.keys(bindings),js+';return '+name)(require,{},...Object.values(bindings));
}
const ReferenceCard=component('ui/reference-card.tsx','ReferenceCard',{XIcon:'svg'});
const nodes=t=>t?.type===ReferenceCard?nodes(ReferenceCard(t.props)):!t||typeof t!=='object'?[]:Array.isArray(t)?t.flatMap(nodes):[t,...nodes(t.props?.children)];
function actions({allowed=true,disabled=false,message={id:'source',text:'**原文** [资料](https://example.com/hidden)'}}={}){
 const quotes=[],notices=[];let focused=0,cleared=0;
 const Component=component('ui/message-details.tsx','RuntimeMessageActions',{TaskMessageOriginContext:null,useContext:context=>context&&({canQuote:()=>allowed,appendQuote:q=>quotes.push(q)}),PreviewActionsContext:{},useAuiState:fn=>fn({thread:{isDisabled:disabled}}),useComposerInputFocus:()=>()=>focused++,useActionBarCopy:()=>({copy(){},isCopied:false}),previewQuoteText,hasMessageBody,sourceQuote,sourceMessageText,MessageActions:'actions',MessageTimestamp:'time',window:{getSelection:()=>({removeAllRanges(){cleared++;}})}});
 const tree=Component({message,write:async()=>{},busy:false,notice:'',onNotice:n=>notices.push(n)});
 return {bar:nodes(tree).find(n=>n.type==='actions'),quotes,notices,get focused(){return focused;},get cleared(){return cleared;}};
}
test('message quote action preserves trusted item identity and offers visible text',()=>{
 const f=actions({message:{id:'native-source',text:'',finalAnswers:[{id:'native-item',text:'**实际正文** [资料](https://example.com/hidden)',revision:1,completed:true,turnId:'turn',itemId:'item'}]}});
 assert.equal(typeof f.bar.props.onQuote,'function');f.bar.props.onQuote();
 assert.deepEqual(f.quotes,[{messageId:'native-source',text:'实际正文 资料',whole:true,itemIds:['native-item']}]);assert.equal(f.focused,1);assert.equal(f.cleared,1);
});
test('message quote action respects composer exclusion and preserves complete long text',()=>{
 const blocked=actions({allowed:false});assert.equal(typeof blocked.bar.props.onQuote,'function');blocked.bar.props.onQuote();assert.equal(blocked.quotes.length,0);
 const long=actions({message:{id:'long',text:'x'.repeat(16001)}});long.bar.props.onQuote();assert.equal(long.quotes[0].text,'x'.repeat(16001));assert.ok(!long.notices.some(Boolean));
 assert.equal(actions({disabled:true}).bar.props.quoteDisabled,true);
});
test('the grey excerpt is the source link and exposes no internal identifiers',()=>{
 const quote={messageId:'internal-message-id',itemIds:['internal-item-id'],text:'保留的灰色原文',annotation:'备注'},navigations=[];
 const Component=component('ui/homer-app.tsx','QuoteSource',{useContext:()=>q=>navigations.push(q),QuoteNavigationContext:{},window:{getSelection:()=>null}});
 const tree=Component({quote,index:0}),html=renderToStaticMarkup(tree),link=nodes(tree).find(n=>n.type==='a');
 assert.ok(link,'excerpt itself is keyboard reachable');assert.match(html,/保留的灰色原文/);assert.doesNotMatch(html.replace(/href="[^"]*"/g,''),/internal-message-id|internal-item-id/);
 link.props.onClick({currentTarget:{},preventDefault(){},stopPropagation(){}});assert.deepEqual(navigations,[quote]);
});

test('the excerpt clamp preserves the full source payload',()=>{
 const quote={messageId:'long-source',text:'长引用。'.repeat(1000),annotation:'保留批注'},navigations=[];
 const Component=component('ui/homer-app.tsx','QuoteSource',{useContext:()=>q=>navigations.push(q),QuoteNavigationContext:{},window:{getSelection:()=>null}});
 const tree=nodes(Component({quote,index:1})),text=tree.find(n=>n.props?.['data-slot']==='quote-block-text'),link=tree.find(n=>n.type==='a');
 assert.equal(text.props.children,quote.text);assert.equal(text.props.className,'annotation-clip');assert.equal(link.props.href,'#message-long-source');
 link.props.onClick({currentTarget:{},preventDefault(){},stopPropagation(){}});assert.deepEqual(navigations,[quote]);
});
test('message fragments keep adjacent notes together and whole quotes split the group',()=>{
 const QuoteSource='quote-source',AnnotationCard='annotation-card',navigations=[];
 const render=component('ui/homer-app.tsx','MessageQuotes',{Fragment,useContext:()=>q=>navigations.push(q),QuoteNavigationContext:{},ReferenceCard,QuoteSource,AnnotationCard,MessageCirclePlus:'svg'});
 const quotes=[
  {messageId:'a',text:'原文甲',annotation:'  第一段备注\n**用户原样输入**  '},
  {messageId:'a',text:'原文乙',annotation:'第二段备注'},
  {messageId:'a',text:'整条原文',whole:true,annotation:'整条备注'},
  {messageId:'a',text:'原文丙',annotation:''}
 ];
 const before=structuredClone(quotes),tree=nodes(render({quotes}));
 const cards=tree.filter(n=>n.type===AnnotationCard);
 assert.deepEqual(cards.map(c=>c.props.rows.map(row=>[row.excerpt.props.quote,row.comment])),[
  [[quotes[0],quotes[0].annotation],[quotes[1],quotes[1].annotation]],
  [[quotes[3],quotes[3].annotation]]
 ]);
 const whole=tree.find(n=>n.type==='button'&&n.props['aria-label']==='查看引用 3 的原消息');
 assert.ok(whole);whole.props.onClick();assert.deepEqual(navigations,[quotes[2]]);
 assert.equal(tree.find(n=>n.type==='p').props.children,quotes[2].annotation);
 assert.deepEqual(quotes,before);
});

test('a message bubble groups only adjacent whole references and keeps their actions and comments',()=>{
 const navigations=[];
 const render=component('ui/homer-app.tsx','MessageQuotes',{Fragment,useContext:()=>q=>navigations.push(q),QuoteNavigationContext:{},ReferenceCard,QuoteSource:'quote-source',AnnotationCard:'annotation-card',MessageCirclePlus:'svg'});
 const whole={messageId:'a',text:'整条原文',whole:true,annotation:''};
 const comment={...whole,messageId:'b',annotation:'保留整条批注'};
 const excerpt={messageId:'a',text:'片段',annotation:'片段批注'};
 const quotes=[whole,comment,excerpt,whole];
 const tree=nodes(render({quotes,inBubble:true}));
 const rows=tree.filter(n=>n.props?.role==='region');
 assert.equal(rows.length,1);
 assert.equal(rows[0].props.tabIndex,0);
 const cards=nodes(rows[0]).filter(n=>n.type==='button');
 assert.deepEqual(cards.map(card=>card.props['aria-label']),['查看引用 1 的原消息','查看引用 2 的原消息']);
 cards[1].props.onClick();
 assert.deepEqual(navigations,[comment]);
 const annotatedCard=nodes(rows[0].props.children[1]);
 assert.ok(annotatedCard.some(n=>n.type==='button'&&n.props['aria-label']===cards[1].props['aria-label']));
 assert.equal(annotatedCard.find(n=>n.type==='p')?.props.children,comment.annotation);
 assert.equal(tree.find(n=>n.type==='annotation-card')?.props.rows[0].comment,excerpt.annotation);
 assert.deepEqual(tree.filter(n=>n.type==='button').map(n=>n.props['aria-label']),['查看引用 1 的原消息','查看引用 2 的原消息','查看引用 4 的原消息']);
 assert.ok(!nodes(render({quotes})).some(n=>n.props?.role==='region'));
 assert.ok(!nodes(render({quotes:[whole],inBubble:true})).some(n=>n.props?.role==='region'));
});

test('a leading task card shares the first whole-reference row and keeps both destinations',()=>{
 const navigations=[];
 const render=component('ui/homer-app.tsx','MessageQuotes',{Fragment,useContext:()=>q=>navigations.push(q),QuoteNavigationContext:{},ReferenceCard,QuoteSource:'quote-source',AnnotationCard:'annotation-card',MessageCirclePlus:'svg'});
 const task=component('ui/homer-app.tsx','TaskReferenceSource',{ReferenceCard,ListTodoIcon:'svg',useContext:()=>((id,trigger)=>navigations.push({id,trigger})),TaskReceiptNavigationContext:{},TaskPreviewNavigationContext:{}});
 const leadingCard=createElement(task,{key:'task-reference',reference:{taskId:'target-task',title:'合成事项'}});
 const quote={messageId:'source',text:'整条原文',whole:true,annotation:'原文批注'};
 const row=nodes(render({quotes:[quote],inBubble:true,leadingCard})).find(n=>n.props?.role==='region');
 assert.ok(row,'the task and one whole quote form a scrollable row');
 const buttons=nodes([task(leadingCard.props),row.props.children[1]]).filter(n=>n.type==='button');
 assert.equal(row.props.children[0],leadingCard);
 assert.deepEqual(buttons.map(n=>n.props['aria-label']),['查看引用事项：合成事项','查看引用 1 的原消息']);
 assert.equal(nodes(row.props.children[1]).find(n=>n.type==='p')?.props.children,quote.annotation);
 const trigger={};buttons.forEach(n=>n.props.onClick({currentTarget:trigger}));
 assert.deepEqual(navigations,[{id:'target-task',trigger},quote]);
});
