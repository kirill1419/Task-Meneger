import {test} from 'node:test';
import assert from 'node:assert/strict';
import {filterTaskByTags} from '../lib.js';
import {filterTaskByTags as pagesFilter} from '../github-pages/lib.js';

for(const [version,filter] of [['local',filterTaskByTags],['pages',pagesFilter]]){
  const main={id:'main',tags:[],done:false};
  const second={id:'alt',tags:['second'],done:false};
  const event={status:'active',tags:['game'],subtasks:[main,second]};
  const match=(task,include=[],exclude=[])=>filter(task,include,new Set(exclude));
  test(version+' filters each child with inherited tags without changing the task',()=>{
    const result=match(event,['game','second']);
    assert.deepEqual(result.subtasks,[second]);
    assert.deepEqual(result.tags,['game']);
    assert.equal(result.hiddenUnfinished,1);
    assert.deepEqual(match(event,['game'],['second']).subtasks,[main]);
    assert.deepEqual(match(event,['game']).subtasks,[main,second]);
    assert.equal(match(event,[],['game']),null);
    assert.equal(match({...event,subtasks:[{...main,tags:['first']},second]},['first','second']),null);
    assert.deepEqual(event.subtasks,[main,second]);
  });
  test(version+' ignores completed children only when filtering active tasks',()=>{
    const task={...event,subtasks:[{...main,done:true},second]};
    assert.equal(match(task,[],['second']),null);
    assert.equal(match(task,['game'],['second']),null);
    assert.equal(match(task,['second']).hiddenUnfinished,0);
    assert.deepEqual(match(task,['game']).subtasks,[second]);
    assert.equal(match(task),task);
    assert.equal(match({...task,status:'completed'},[],['second']).subtasks[0].id,'main');
  });
  test(version+' still matches ordinary tasks by their own tags',()=>{
    const task={tags:['game'],status:'active'};
    assert.equal(match(task,['game'],['second']),task);
    assert.equal(match(task,['second']),null);
    assert.equal(match({...task,subtasks:[]},[],['game']),null);
  });
}
