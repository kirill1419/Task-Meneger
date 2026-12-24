import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as local from '../lib.js';
import * as pages from '../github-pages/lib.js';

for(const [version,lib] of [['local',local],['pages',pages]]){
  test(version+' counts calendar days until activation independently of the due date',()=>{
    const task={status:'active',due:'2027-01-03',activeBeforeDays:2};
    for(const [date,expected] of [['2026-12-29',3],['2026-12-31',1],['2027-01-01',0],['2027-01-04',0]]){
      assert.equal(lib.daysUntilActivation(task,date),expected);
      assert.equal(lib.isWaiting(task,date),expected>0);
    }
    assert.equal(lib.daysUntilActivation({...task,activeBeforeDays:0},'2027-01-02'),1);
    for(const overrides of [{due:null},{activeBeforeDays:null},{status:'completed'},{status:'cancelled'}]){
      assert.equal(lib.daysUntilActivation({...task,...overrides},'2026-12-29'),0);
    }
  });
}
