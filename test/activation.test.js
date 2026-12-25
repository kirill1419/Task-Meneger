import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../lib.js';

test('counts full days until activation at the end of the selected date',()=>{
  const task={status:'active',due:'2027-01-03',activeBeforeDays:2};
  for(const [date,expected] of [['2026-12-29',4],['2026-12-31',2],['2027-01-01',1],['2027-01-02',0],['2027-01-04',0]]){
    assert.equal(lib.daysUntilActivation(task,date),expected);
    assert.equal(lib.isWaiting(task,date),expected>0);
  }
  assert.equal(lib.daysUntilActivation({...task,activeBeforeDays:1},'2027-01-02'),1);
  assert.equal(lib.daysUntilActivation({...task,activeBeforeDays:1},'2027-01-03'),0);
  for(const overrides of [{due:null},{activeBeforeDays:null},{status:'completed'},{status:'cancelled'}]){
    assert.equal(lib.daysUntilActivation({...task,...overrides},'2026-12-29'),0);
  }
});

test('counts down to the activation time with the same units as the deadline',()=>{
  const task={status:'active',due:'2027-01-03',dueTime:'21:00',activeBeforeDays:1};
  const start=Date.parse('2027-01-02T21:00:00');
  const minute=60000,hour=60*minute;
  for(const [remaining,days,label] of [
    [71*hour,2,'2 дня'],[24*hour,1,'1 день'],[23*hour,0,'23 часа'],
    [9*hour+55*minute,0,'9ч 55м'],[32*minute,0,'32 мин'],
    [9*minute+47000,0,'9м 47с'],[27000,0,'27 сек'],[1,0,'1 сек']
  ]){
    const now=start-remaining;
    assert.equal(lib.isWaiting(task,now),true);
    assert.equal(lib.daysUntilActivation(task,now),days);
    assert.equal(lib.countdown(lib.activationAt(task)-now).label,label);
  }
  assert.equal(lib.isWaiting(task,start),false);
  assert.equal(lib.countdown(lib.dueAt(task)-start).label,'1 день');
});
