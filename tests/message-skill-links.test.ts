import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {Root} from 'mdast';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import {unified} from 'unified';
import {VFile} from 'vfile';
import {remarkMessageSkills} from '../ui/message-skill-links.js';

test('message Skill links use the whole name and keep surrounding punctuation',()=>{
  const cases:[string,string[],string[]][]=[
    ['Use $check+extra.', ['check+extra'], ['$check+extra']],
    ['Use $check+extra', ['check'], []],
    ['Use $check+', ['check'], []],
    ['Use $check+extra', ['check','check+extra'], ['$check+extra']],
    ['Use $plugin:check.test+extra。', ['plugin:check.test+extra'], ['$plugin:check.test+extra']],
    ['Use ($check).', ['check'], ['$check']],
    ['Use $check.test', ['check'], []],
    ['Use $check.test.', ['check.test'], ['$check.test']],
    ['Use `$check+extra`', ['check+extra'], []],
    ['Use $check+extra$', ['check+extra'], []],
    ['Use $check+extra and $check+extra', ['check+extra'], []],
  ];
  for(const [source,names,expected] of cases){
    const file=new VFile(source);
    const processor=unified().use(remarkParse).use(remarkMath)
      .use(remarkMessageSkills,names.map(name=>({name,path:'/synthetic/SKILL.md'})));
    const tree=processor.runSync(processor.parse(file),file) as Root;
    const paragraph=tree.children[0];
    assert.equal(paragraph?.type,'paragraph',source);
    const cards=paragraph.children.flatMap(node=>node.type==='link'
      ?node.children.flatMap(child=>child.type==='text'?[child.value]:[]):[]);
    assert.deepEqual(cards,expected,source);
  }
});
