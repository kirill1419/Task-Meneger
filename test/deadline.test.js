import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as lib from '../lib.js';
import {validateBackup as validate} from '../backup.js';

const sunday={status:'active',due:'2027-01-03',activeBeforeDays:1};
const input={title:'Отчёт',description:'',tags:[],due:sunday.due};
const minute=60000, hour=60*minute;

test('handles both midnights and the exact completion cutoff in local time',()=>{
  for(const [dueTime,cutoff] of [
    [undefined,'2027-01-04T00:00'],['24:00','2027-01-04T00:00'],
    ['00:00','2027-01-03T00:00'],['18:00','2027-01-03T18:00'],['18:45','2027-01-03T18:45']
  ]){
    const task={...sunday,dueTime};
    const end=Date.parse(cutoff);
    assert.equal(lib.dueAt(task),end);
    assert.equal(lib.completedOnTime({...task,closedAt:new Date(end-1).toISOString()}),true);
    assert.equal(lib.completedOnTime({...task,closedAt:new Date(end).toISOString()}),false);
  }
});

test('activates exactly the configured number of days before the cutoff',()=>{
  for(const [dueTime,activeBeforeDays,start] of [
    ['18:00',1,'2027-01-02T18:00'],['00:00',1,'2027-01-02T00:00'],
    ['24:00',1,'2027-01-03T00:00'],['18:30',2,'2027-01-01T18:30'],
    ['21:00',1,'2027-01-02T21:00']
  ]){
    const task={...sunday,dueTime,activeBeforeDays};
    const at=Date.parse(start);
    assert.equal(lib.activationAt(task),at);
    assert.equal(lib.isWaiting(task,new Date(at-1)),true);
    assert.equal(lib.isWaiting(task,new Date(at)),false);
  }
  assert.equal(lib.isWaiting({...sunday,dueTime:'18:00',activeBeforeDays:null},'2026-12-01'),false);
  for(const activeBeforeDays of [-1,0,0.5,1.5]){
    assert.throws(()=>lib.taskInput({...input,activeBeforeDays},[]));
  }
  assert.equal(lib.taskInput({...input,activeBeforeDays:1},[]).activeBeforeDays,1);
  assert.equal(lib.taskInput(input,[]).activeBeforeDays,null);
});

test('preserves old activation instants across loading, saving and reimport',()=>{
  const task={...input,status:'active',closedAt:null,createdAt:'2026-12-25T10:00:00Z'};
  const original={tags:[],tasks:[
    {...task,id:'a',activeBeforeDays:0},
    {...task,id:'b',activeBeforeDays:1,dueTime:'21:00'},
    {...task,id:'c',activeBeforeDays:null},
    {...task,id:'d'}
  ]};
  const db=validate(original);
  assert.deepEqual(db.tasks.map(t=>t.activeBeforeDays),[1,2,null,undefined]);
  assert.equal(original.tasks[0].activeBeforeDays,0);
  assert.equal(lib.activationAt(db.tasks[0]),Date.parse('2027-01-03T00:00'));
  assert.equal(lib.activationAt(db.tasks[1]),Date.parse('2027-01-01T21:00'));
  assert.deepEqual(lib.migrateActivationDays(structuredClone(db)),db);
  assert.deepEqual(validate(db),db);
  const fresh={tags:[],tasks:[]};
  assert.throws(()=>lib.saveTask(fresh,{...input,activeBeforeDays:0}));
  lib.saveTask(fresh,{...input,activeBeforeDays:1,dueTime:'12:37'});
  assert.deepEqual(validate(fresh),fresh);
  const previous={...original,activationDaysVersion:2};
  const upgraded=validate(previous);
  assert.deepEqual(upgraded.tasks.map(t=>t.activeBeforeDays),[1,1,null,undefined]);
  assert.deepEqual(validate(upgraded),upgraded);
  assert.deepEqual(lib.migrateActivationDays(structuredClone(previous)),upgraded);
  previous.tasks[0].activeBeforeDays=-1;
  assert.throws(()=>validate(previous));
});

test('changes urgency strictly below 72, 48 and 24 hours and keeps overdue tasks red',()=>{
  for(const [ms,expected] of [
    [72*hour,'soon'],[72*hour-1,'due-72h'],[48*hour,'due-72h'],
    [48*hour-1,'due-48h'],[24*hour,'due-48h'],[24*hour-1,'urgent'],
    [0,'urgent'],[-hour,'urgent']
  ])assert.equal(lib.deadlineUrgency(ms),expected);
});

test('counts only full 24-hour days until the selected deadline',()=>{
  const now=Date.parse('2026-12-31T22:00:00');
  const end=lib.dueAt({...sunday,dueTime:'21:00'});
  assert.deepEqual(lib.countdown(end-now),{caption:'Осталось',label:'2 дня'});
  for(const [hours,label] of [
    [24,'1 день'],[47,'1 день'],[48,'2 дня'],[71,'2 дня'],[72,'3 дня'],
    [11*24,'11 дней'],[14*24,'14 дней'],[21*24,'21 день'],[22*24,'22 дня']
  ])assert.deepEqual(lib.countdown(hours*hour),{caption:label.endsWith('день')?'Остался':'Осталось',label});
  assert.equal(lib.countdown(48*hour-1).label,'1 день');
});

test('omits only leading zero units in countdown tooltips',()=>{
  assert.equal(lib.detailedCountdown(40*hour+56*minute+32000),'1д 16ч 56м 32с');
  assert.equal(lib.detailedCountdown(24*hour),'1д 0ч 0м 0с');
  assert.equal(lib.detailedCountdown(24*hour-1),'23ч 59м 59с');
  assert.equal(lib.detailedCountdown(hour+5000),'1ч 0м 5с');
  assert.equal(lib.detailedCountdown(hour-1),'59м 59с');
  assert.equal(lib.detailedCountdown(minute),'1м 0с');
  assert.equal(lib.detailedCountdown(minute-1),'59с');
  assert.equal(lib.detailedCountdown(1000),'1с');
});

test('switches countdown units at the requested boundaries',()=>{
  for(const [ms,label] of [
    [24*hour-1,'23 часа'],[22*hour,'22 часа'],[21*hour,'21 час'],[11*hour,'11 часов'],
    [10*hour,'10 часов'],[10*hour-1,'9ч 59м'],[9*hour+55*minute,'9ч 55м'],
    [hour,'1ч 0м'],[hour-1,'59 мин'],[32*minute,'32 мин'],[10*minute,'10 мин'],
    [10*minute-1,'9м 59с'],[9*minute+47000,'9м 47с'],[minute,'1м 0с'],
    [minute-1,'59 сек'],[27000,'27 сек'],[1,'1 сек'],[0,'Просрочено'],[-1,'Просрочено']
  ])assert.equal(lib.countdown(ms).label,label);
});

test('validates times and preserves them in repeats, statistics and backups',()=>{
  assert.equal(lib.taskInput(input,[]).dueTime,'24:00');
  assert.equal(lib.taskInput({...input,due:null,dueTime:'09:45'},[]).dueTime,null);
  for(const dueTime of ['24:01','25:00','18:60','1:00',-1,[]]){
    assert.throws(()=>lib.taskInput({...input,dueTime},[]));
  }
  const db={tasks:[],tags:[],statistics:[]};
  lib.saveTask(db,{...input,dueTime:'00:00',repeat:{unit:'weeks',every:1}});
  lib.updateTask(db,db.tasks[0],{status:'completed'});
  assert.equal(db.tasks[1].dueTime,'00:00');
  assert.equal(db.statistics[0].dueTime,'00:00');
  assert.deepEqual(validate(db),db);
  db.statistics[0].dueTime='24:01';
  assert.throws(()=>validate(db));
  delete db.statistics[0].dueTime;
  delete db.tasks[0].dueTime;
  assert.deepEqual(validate(db),db);
  db.tasks[0].dueTime='24:05';
  assert.throws(()=>validate(db));
});
