import {dateKey,isWaiting,taskTagIds,resetSubtasks} from './lib.js';
const $=s=>document.querySelector(s);
let data={tasks:[],tags:[]},view='active',editing=null,descending=false;
const selectedTags=new Set(),excludedTags=new Set();
function matchesView(task,status){
  if(status==='undated')return task.status==='active'&&!task.due;
  if(status==='waiting')return isWaiting(task);
  return task.status===status;
}
const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dayNumber=key=>Date.parse(key+'T00:00:00Z')/86400000;
function linkifyDescription(value){
  const pattern=/(?:https?:\/\/|www\.)[^\s<>"']+/gi;
  let result='',offset=0;
  for(const match of value.matchAll(pattern)){
    let url=match[0].replace(/[.,!?;:]+$/u,'');
    for(const [open,close] of [['(',')'],['[',']'],['{','}']]){
      while(url.endsWith(close) && url.split(close).length>url.split(open).length)url=url.slice(0,-1);
    }
    result+=escape(value.slice(offset,match.index));
    const href=/^www\./i.test(url)?`https://${url}`:url;
    try{
      const parsed=new URL(href);
      if(!['http:','https:'].includes(parsed.protocol) || !parsed.hostname)throw new Error('Invalid URL');
      result+=`<a class="description-link" href="${escape(parsed.href)}" target="_blank" rel="noopener noreferrer">${escape(url)}</a>`;
    }catch{result+=escape(url);}
    offset=match.index+url.length;
  }
  return result+escape(value.slice(offset));
}
function days(key){
  const offset=dayNumber(key)-dayNumber(dateKey());
  return offset<0?offset:offset+1;
}
const plural=n=>n%10===1&&n%100!==11?'день':n%10>=2&&n%10<=4&&(n%100<12||n%100>14)?'дня':'дней';
const shortDate=key=>new Date(key+'T12:00:00').toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
function weekMonday(key=dateKey()){
  const monday=new Date(key+'T12:00:00');
  monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
  return monday;
}
const mondayDate=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long'});
function weekDivider(monday){
  return `<time class="week-divider" datetime="${dateKey(monday)}">${mondayDate.format(monday)}, понедельник</time>`;
}
const pendingCompletions=new Map();
const collapsedKey='tasks-collapsed:'+new URL('.',import.meta.url).pathname;
function loadCollapsedTasks(){
  try{
    const ids=JSON.parse(localStorage.getItem(collapsedKey));
    if(Array.isArray(ids))return new Set(ids.filter(id=>typeof id==='string'));
  }catch{ /* Storage may be disabled or contain invalid data. */ }
  return new Set();
}
let collapsedTasks=loadCollapsedTasks();
function setSubtasksOpen(button,open){
  button.setAttribute('aria-expanded',String(open));
  button.nextElementSibling.inert=!open;
}
const expandedNotes=new Set();
const savingChecks=new Set();

function tagPills(ids){
  if(!ids.length)return '';
  const selected=new Set(ids);
  return data.tags.filter(tag=>selected.has(tag.id)).map(tag=>
    `<span class="tag-pill" style="--tag:${tag.color}">${escape(tag.name)}</span>`
  ).join('');
}
function subtaskList(task){
  const items=task.subtasks;
  if(!items?.length)return '';
  const open=!collapsedTasks.has(task.id);
  return `<section class="subtasks">
    <button class="subtask-toggle" data-action="fold" aria-expanded="${open}">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
      Подзадачи
      <span class="subtask-progress" aria-hidden="true"></span>
      <span class="subtask-percent" aria-hidden="true"></span>
      <span class="subtask-count"></span>
    </button>
    <div class="subtask-panel" ${open?'':'inert'}>
      <ul>${items.map(item=>{
      const noteOpen=expandedNotes.has(`${task.id}/${item.id}`);
      const title=escape(item.title);
      return `<li data-child="${item.id}" class="subtask-row ${item.done?'done':''}">
        <button class="subtask-check" data-action="check" aria-pressed="${item.done}" aria-label="${item.done?'Снять отметку':'Выполнить подзадачу'}: ${title}" ${task.status!=='active'?'disabled':''}>
          <span aria-hidden="true">${item.done?'✓':''}</span>
        </button>
        <div class="subtask-body">
          ${item.description?`<button class="subtask-name" data-action="note" aria-expanded="${noteOpen}" title="Описание подзадачи">${title}<svg aria-hidden="true" viewBox="0 0 16 16"><path d="M2 4h12M2 8h12M2 12h7"/></svg></button>`:`<span class="subtask-name">${title}</span>`}
          ${tagPills(item.tags)}
          ${item.description?`<p class="task-description" ${noteOpen?'':'hidden'}>${linkifyDescription(item.description)}</p>`:''}
        </div>
      </li>`;
      }).join('')}</ul>
    </div>
  </section>`;
}

async function changeCheck(task,item){
  if(task.status!=='active' || isWaiting(task) || savingChecks.has(task.id))return;
  const pending=pendingCompletions.get(task.id);
  if(pending){
    if(pending.subtaskId===item.id)toggleCompletion(task);
    return;
  }
  if(!item.done && task.subtasks.every(child=>child===item || child.done)){
    toggleCompletion(task,item.id);
    return;
  }
  savingChecks.add(task.id);
  syncCompletions();
  try{
    const token=await api(`/api/tasks/${task.id}`,'PATCH',{subtaskId:item.id,done:!item.done});
    const completed=data.tasks.find(t=>t.id===task.id)?.status==='completed';
    toast(completed?'Задача завершена':item.done?'Отметка снята':'Подзадача выполнена',token);
  }catch(error){toast(error.message);}
  finally{
    savingChecks.delete(task.id);
    syncCompletions();
    taskCard(task.id)?.querySelector(`[data-child="${item.id}"] .subtask-check`)?.focus({preventScroll:true});
  }
}
function taskCard(id){return [...document.querySelectorAll('#tasks .task')].find(card=>card.dataset.id===id);}
// Cards are rebuilt after saving. Keep the displayed value across those renders.
const progressByTask=new Map();
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
function updateSubtaskProgress(card,count,total){
  const id=card.dataset.id;
  const target=count*100/total;
  const state=progressByTask.get(id)??{value:target,target};
  progressByTask.set(id,state);
  state.bar=card.querySelector('.subtask-progress');
  state.label=card.querySelector('.subtask-percent');
  card.querySelector('.subtask-count').textContent=`${count} из ${total}`;

  function paint(value){
    state.value=value;
    state.bar.style.setProperty('--progress',`${value}%`);
    const text=`${Math.round(value)}%`;
    if(state.label.textContent!==text)state.label.textContent=text;
  }
  paint(state.value);
  if(state.target===target)return;
  cancelAnimationFrame(state.frame);
  state.target=target;
  if(reducedMotion.matches || state.value===target)return paint(target);

  const from=state.value,start=performance.now();
  function tick(now){
    const t=Math.max(0,Math.min(1,(now-start)/420));
    if(t===1 || reducedMotion.matches)return paint(target);
    paint(from+(target-from)*(1-(1-t)**3));
    state.frame=requestAnimationFrame(tick);
  }
  state.frame=requestAnimationFrame(tick);
}
function syncCompletions(){
  document.querySelectorAll('#tasks .task').forEach(card=>{
    const pending=pendingCompletions.get(card.dataset.id);
    const task=data.tasks.find(t=>t.id===card.dataset.id);
    if(!task)return;
    const items=task.subtasks??[];
    if(items.length){
      const count=pending?items.length:items.filter(item=>item.done).length;
      updateSubtaskProgress(card,count,items.length);
    }
    if(task.status!=='active')return;
    card.classList.toggle('completion-pending',Boolean(pending));
    const button=card.querySelector('.complete');
    button.textContent=pending?'✓':'';
    const saving=savingChecks.has(task.id);
    button.disabled=isWaiting(task) || saving || Boolean(pending?.saving);
    card.querySelectorAll('.subtask-check').forEach((check,index)=>{
      const item=items[index],done=Boolean(pending) || item.done;
      const canCancel=pending?.subtaskId===item.id && !pending.saving;
      check.disabled=isWaiting(task) || saving || (Boolean(pending) && !canCancel);
      check.closest('.subtask-row').classList.toggle('done',done);
      check.firstElementChild.textContent=done?'✓':'';
      check.setAttribute('aria-pressed',String(done));
      check.setAttribute('aria-label',canCancel?'Отменить завершение задачи':`${done?'Снять отметку':'Выполнить подзадачу'}: ${item.title}`);
    });
    button.setAttribute('aria-label',pending?'Отменить завершение задачи':`Завершить: ${task.title}`);
    button.title=pending?'Нажмите ещё раз, чтобы отменить завершение':'';
    card.querySelectorAll('.menu-popup button').forEach(item=>item.disabled=saving || Boolean(pending?.saving));
  });
}
function cancelCompletion(id){
  const pending=pendingCompletions.get(id);if(!pending || pending.saving)return;
  clearTimeout(pending.timer);pendingCompletions.delete(id);syncCompletions();
}
function scatterTask(id,kind='complete'){
  const card=taskCard(id);if(!card)return;
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const rect=card.getBoundingClientRect();
  const dark=document.documentElement.dataset.theme==='dark';
  const color=kind==='complete'?(dark?'#73d6a3':'#35a875'):(dark?'#a9adb5':'#9299a4');
  const direction=kind==='complete'?-1:1;
  const layer=document.createElement('div');layer.className='task-pixels';layer.setAttribute('aria-hidden','true');
  const fragment=document.createDocumentFragment();
  const step=Math.max(5,Math.ceil(Math.sqrt(rect.width*rect.height/1800)));
  for(let y=0;y<rect.height;y+=step){
    for(let x=0;x<rect.width;x+=step){
      const pixel=document.createElement('i');
      pixel.style.cssText=`left:${rect.left+x}px;top:${rect.top+y}px;width:${Math.max(3,step-3)}px;height:${Math.max(3,step-3)}px;background:${color}`;
      fragment.append(pixel);
      pixel.animate([{transform:'translate(0,0) scale(1)',opacity:.95},{transform:`translate(${(Math.random()-.5)*140}px,${direction*(20+Math.random()*100)}px) rotate(${(Math.random()-.5)*120}deg) scale(.15)`,opacity:0}],{duration:1400+Math.random()*600,delay:Math.random()*200,easing:'cubic-bezier(.2,.6,.3,1)',fill:'forwards'});
    }
  }
  layer.append(fragment);document.body.append(layer);setTimeout(()=>layer.remove(),2300);
}
function toggleCompletion(task,subtaskId=null){
  if(task.status!=='active' || isWaiting(task))return;
  const existing=pendingCompletions.get(task.id);
  if(existing){if(!existing.saving){cancelCompletion(task.id);toast('Завершение отменено');}return;}
  closeToast();
  const pending={saving:false,timer:null,subtaskId};
  pendingCompletions.set(task.id,pending);syncCompletions();
  pending.timer=setTimeout(async()=>{
    pending.saving=true;syncCompletions();
    try{
      const input=subtaskId?{subtaskId,done:true}:{status:'completed'};
      const token=await api(`/api/tasks/${task.id}`,'PATCH',input,result=>{
        if(result.tasks.find(t=>t.id===task.id)?.status==='completed')scatterTask(task.id);
      });
      const completed=data.tasks.find(t=>t.id===task.id)?.status==='completed';
      toast(!completed?'Подзадача выполнена':task.repeat?'Задача завершена. Создано повторение':'Задача завершена',token);
    }catch(error){toast(error.message);}
    finally{pendingCompletions.delete(task.id);syncCompletions();}
  },2000);
}
const notice=$('#toast');
const undoDuration=7000;
let noticeTimer,clockFrame,undoAction,undoDeadline;
let noticeAnimation,queuedNotice;
const openDialogs=[];

// A modal dialog makes elements outside it inert, including top-layer popovers.
function positionToast(){
  const host=openDialogs.findLast(dialog=>dialog.open)??document.body;
  if(notice.parentElement!==host)host.append(notice);
  if(notice.classList.contains('visible') && !notice.matches(':popover-open'))notice.showPopover();
}
const dialogObserver=new MutationObserver(records=>{
  for(const {target} of records){
    const index=openDialogs.indexOf(target);
    if(index!==-1)openDialogs.splice(index,1);
    if(target.open)openDialogs.push(target);
  }
  positionToast();
});
document.querySelectorAll('dialog').forEach(dialog=>dialogObserver.observe(dialog,{attributes:true,attributeFilter:['open']}));

function stopToastTimer(){
  clearTimeout(noticeTimer);
  cancelAnimationFrame(clockFrame);
  undoAction=null;
}
function closeToast(){
  stopToastTimer();
  if(!notice.classList.contains('visible') || notice.inert)return;
  notice.inert=true;
  const finish=()=>{
    notice.classList.remove('visible');
    if(notice.matches(':popover-open'))notice.hidePopover();
    notice.inert=false;
    noticeAnimation=null;
    // An undo result can arrive while the previous notification is fading out.
    if(queuedNotice){
      const {message,action}=queuedNotice;
      queuedNotice=null;
      toast(message,action);
    }
  };
  const opacity=getComputedStyle(notice).opacity;
  noticeAnimation?.cancel();
  if(reducedMotion.matches)return finish();
  noticeAnimation=notice.animate([{opacity},{opacity:0}],{duration:200,easing:'ease-out'});
  noticeAnimation.onfinish=finish;
}
function updateClock(){
  const remaining=undoDeadline-performance.now();
  if(remaining<=0){closeToast();return;}
  const seconds=String(Math.ceil(remaining/1000));
  if($('#toast-seconds').textContent!==seconds)$('#toast-seconds').textContent=seconds;
  $('#toast-progress').style.strokeDashoffset=1-remaining/undoDuration;
  clockFrame=requestAnimationFrame(updateClock);
}
function toast(message,action=null){
  if(notice.inert){
    queuedNotice={message,action};
    return;
  }
  stopToastTimer();
  const entering=!notice.classList.contains('visible');
  undoAction=action;
  $('#toast-message').textContent=message;
  notice.classList.toggle('can-undo',Boolean(action));
  notice.classList.add('visible');
  positionToast();
  if(entering && !reducedMotion.matches){
    noticeAnimation=notice.animate([{opacity:0},{opacity:1}],{duration:160,easing:'ease-out'});
  }
  noticeTimer=setTimeout(closeToast,action?undoDuration:4000);
  if(action){
    undoDeadline=performance.now()+undoDuration;
    updateClock();
  }
}
$('#toast-close').onclick=closeToast;
$('#toast-undo').onclick=async()=>{
  if(!undoAction || performance.now()>=undoDeadline){closeToast();return;}
  const action=undoAction;
  closeToast();
  if(typeof action==='function'){
    action();
    return;
  }
  try{
    await api('/api/undo','POST',{token:action});
    if($('#task-dialog').open){
      const ids=new Set(data.tags.map(tag=>tag.id));
      for(const item of draftSubtasks)item.tags=item.tags.filter(id=>ids.has(id));
      if($('#subtask-dialog').open)renderTagPicker(selectedIn('#subtask-form'),'#subtask-tag-picker');
      renderDrafts();
    }
    toast('Действие отменено');
  }catch(error){
    toast(error.message);
    await api('/api/data','GET').catch(()=>{});
  }
};
async function api(url,method,body,beforeRender){
  const response=await fetch(url,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const result=await response.json();
  if(!response.ok)throw new Error(result.error||'Не удалось сохранить');
  const token=response.headers.get('X-Undo-Token');
  if(url==='/api/data' && !response.headers.has('X-Ritm-Undo')){
    toast('Для отмены действий перезапустите локальный сервер и обновите страницу');
  }
  if(beforeRender)beforeRender(result);
  data=result;
  render(Boolean(beforeRender));
  return token;
}
const navIcons={
  active:'<path d="m2.5 6 1.6 1.6L7.5 4M11 6h10M2.5 13l1.6 1.6L7.5 11M11 13h10M11 20h10M3 20h3"/>',
  undated:'<path d="M12 12C9.5 8.6 8.2 7 6.1 7 3.6 7 2 9.2 2 12s1.6 5 4.1 5c4.2 0 7.6-10 11.8-10 2.5 0 4.1 2.2 4.1 5s-1.6 5-4.1 5c-2.1 0-3.4-1.6-5.9-5Z"/>',
  waiting:'<circle cx="12" cy="12" r="9.25"/><path d="M12 6.5V12l3.5 2"/>',
  completed:'<circle cx="12" cy="12" r="9.25"/><path d="m7.8 12.2 2.8 2.8 5.8-6"/>',
  cancelled:'<circle cx="12" cy="12" r="9.25"/><path d="m9 9 6 6m0-6-6 6"/>'
};
function navButton(label,status){
  const count=data.tasks.filter(t=>matchesView(t,status)).length;
  const icon=`<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">${navIcons[status]}</svg>`;
  return `<button class="nav-item ${view===status&&!selectedTags.size&&!excludedTags.size?'active':''}" data-view="${status}">${icon}${label}<span class="count">${count}</span></button>`;
}
function repeatLabel(repeat){if(!repeat)return '';if(repeat.every===1)return {days:'Каждый день',weeks:'Каждую неделю',months:'Каждый месяц'}[repeat.unit];return `Каждые ${repeat.every} ${{days:'дн.',weeks:'нед.',months:'мес.'}[repeat.unit]}`;}
function render(animate=false){
  const today=new Date();
  $('#current-date').dateTime=dateKey(today);
  const dateText=today.toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
  const weekday=today.toLocaleDateString('ru-RU',{weekday:'long'});
  $('#current-date').innerHTML=`<span class="current-date-value">${escape(dateText)}</span><span class="current-date-weekday">${escape(weekday.charAt(0).toLocaleUpperCase('ru-RU')+weekday.slice(1))}</span>`;
  const previous=animate?new Map([...document.querySelectorAll('#tasks .task')].map(card=>[card.dataset.id,card.getBoundingClientRect()])):null;
  for(const filter of [selectedTags,excludedTags]){
    for(const id of filter)if(!data.tags.some(tag=>tag.id===id))filter.delete(id);
  }
  $('#navigation').innerHTML=navButton('Все задачи','active');
  $('#archive-navigation').innerHTML=navButton('Бессрочные','undated')+navButton('Неактивные','waiting')+navButton('Завершённые','completed')+navButton('Отменённые','cancelled');
  const tagsByTask=new Map(data.tasks.map(task=>[task,taskTagIds(task)]));
  $('#tag-navigation').innerHTML=data.tags.map(tag=>{
    const included=selectedTags.has(tag.id),excluded=excludedTags.has(tag.id);
    const count=data.tasks.filter(t=>t.status==='active'&&tagsByTask.get(t).includes(tag.id)).length;
    const hint=excluded?'Клик — снять исключение':'Alt + клик — исключить тег';
    return `<button class="nav-item ${excluded?'excluded':included?'active':''}" aria-pressed="${included||excluded}" title="${hint}" data-tag="${tag.id}"><span class="dot" style="--dot:${tag.color}"></span><span class="tag-name">${excluded?'[-] ':included?'[+] ':''}${escape(tag.name)}</span><span class="count">${count}</span></button>`;
  }).join('');
  const required=[...selectedTags];
  const query=$('#search').value.trim().toLocaleLowerCase('ru');
  let tasks=data.tasks.filter(t=>{
    const tags=tagsByTask.get(t);
    if(!matchesView(t,view) || !required.every(id=>tags.includes(id)) || tags.some(id=>excludedTags.has(id)))return false;
    if(!query)return true;
    const text=[t.title,t.description,...tags.map(id=>data.tags.find(tag=>tag.id===id)?.name),
      ...(t.subtasks??[]).flatMap(item=>[item.title,item.description])];
    return text.join(' ').toLocaleLowerCase('ru').includes(query);
  });
  const sortBy=$('#sort').value;
  tasks.sort((a,b)=>{
    const group=Number(isWaiting(a))-Number(isWaiting(b));
    if(group)return group;
    let order;
    switch(sortBy){
      case 'completed':order=Date.parse(b.closedAt)-Date.parse(a.closedAt);break;
      case 'new':order=b.createdAt.localeCompare(a.createdAt);break;
      case 'title':order=a.title.localeCompare(b.title,'ru');break;
      default:order=(a.due||'9999-99-99').localeCompare(b.due||'9999-99-99');
    }
    return descending?-order:order;
  });
  const title=selectedTags.size?data.tags.filter(t=>selectedTags.has(t.id)).map(t=>'[+] '+t.name).join(' '):({active:'Все задачи',undated:'Бессрочные',waiting:'Неактивные',completed:'Завершённые',cancelled:'Отменённые'}[view]);
  const excludedNames=data.tags.filter(tag=>excludedTags.has(tag.id)).map(tag=>'[-] '+tag.name);
  $('#page-title').textContent=[title,...excludedNames].join(' ');
  $('#total').textContent=tasks.length;
  let previousMonday=null;
  $('#tasks').innerHTML=tasks.length?tasks.map(task=>{
    const monday=sortBy==='due' && task.due?weekMonday(task.due):null;
    const divider=monday && previousMonday && monday.getTime()!==previousMonday.getTime()?weekDivider(monday):'';
    previousMonday=monday;
    const d=task.due?days(task.due):null;
    const state=task.status!=='active'?'closed':isWaiting(task)?'waiting':d!==null&&d<3?'urgent':d!==null&&d<7?'soon':'';
    let caption='Осталось',label=d===null?'Без срока':d===1?'Сегодня':d<0?`${Math.abs(d)} ${plural(Math.abs(d))}`:`${d} ${plural(d)}`;
    if(d<0)caption='Просрочено на';if(d===null)caption='';if(d===1)caption='Срок сдачи';
    if(task.status!=='active'){caption='Статус';label=task.status==='completed'?'Завершена':'Отменена';}
    return divider+`<article class="task ${state}" data-id="${task.id}"><button class="complete" data-action="complete" ${task.status!=='active'?'disabled':''} aria-label="Завершить: ${escape(task.title)}">${task.status==='completed'?'✓':task.status==='cancelled'?'−':''}</button><div class="task-content"><h3>${escape(task.title)}</h3>${tagsByTask.get(task).length?`<div class="task-tags">${tagPills(tagsByTask.get(task))}</div>`:''}${task.description?`<p class="task-description">${linkifyDescription(task.description)}</p>`:''}</div><div class="deadline"><small>${isWaiting(task)?'Пока неактивна':caption}</small><strong>${label}</strong>${task.due?`<time datetime="${task.due}">до ${shortDate(task.due)}</time>`:''}${task.repeat?`<span class="repeat-badge">↻ &nbsp;${repeatLabel(task.repeat)}</span>`:''}</div><details class="task-menu"><summary aria-label="Действия над задачей">⋮</summary><div class="menu-popup">${task.status==='active'?'<button data-action="edit"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 12-12 4 4L8 20H4v-4Z M14 6l4 4"/></svg><span>Изменить</span></button><button data-action="copy"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4"/></svg><span>Копировать</span></button><button class="danger" data-action="cancel"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="m7 17 10-10"/></svg><span>Отменить задачу</span></button>':`<button data-action="restore">${task.status==='cancelled'?'Восстановить задачу':'Отменить выполнение'}</button><button class="danger" data-action="delete">Удалить</button>`}</div></details>${subtaskList(task)}</article>`;
  }).join(''):`<div class="empty"><h2>${query?'Ничего не найдено':view==='active'?'Нет активных задач':'Нет задач'}</h2><p>${query?'Попробуйте другое название, описание или тег.':view==='active'?'':''}</p>${view==='active'&&!query?'<button class="primary" id="empty-create">＋ Создать задачу</button>':''}</div>`;

  if($('#tags-dialog').open && !tagDrag && !tagOrderSaving)renderManagedTags();
  syncCompletions();
  for(const [id,state] of progressByTask){
    if(!state.bar.isConnected){
      cancelAnimationFrame(state.frame);
      progressByTask.delete(id);
    }
  }
  if(previous && !reducedMotion.matches){
    document.querySelectorAll('#tasks .task').forEach(card=>{
      const old=previous.get(card.dataset.id), current=card.getBoundingClientRect();
      if(old)card.animate([{transform:`translate(${old.left-current.left}px,${old.top-current.top}px)`},{transform:'translate(0,0)'}],{duration:550,easing:'cubic-bezier(.22,1,.36,1)'});
    });
  }
  renderStats();
}
function renderStats(){
  const completed=data.statistics ?? data.tasks.filter(t=>t.status==='completed'&&t.closedAt);
  const week=Array.from({length:7},(_,i)=>{const date=new Date();date.setDate(date.getDate()-6+i);const key=dateKey(date);return {label:date.toLocaleDateString('ru',{weekday:'short'}),count:completed.filter(t=>dateKey(new Date(t.closedAt))===key).length};});
  const total=week.reduce((sum,d)=>sum+d.count,0),max=Math.max(1,...week.map(d=>d.count));
  const dated=completed.filter(t=>t.due);const onTime=dated.filter(t=>dateKey(new Date(t.closedAt))<=t.due).length;const percent=dated.length?Math.round(onTime/dated.length*100):0;
  const monday=weekMonday();
  const upcomingWeeks=Array.from({length:3},(_,index)=>{
    const start=new Date(monday);start.setDate(start.getDate()+index*7);
    const end=new Date(start);end.setDate(end.getDate()+6);
    const startKey=dateKey(start),endKey=dateKey(end);
    const count=data.tasks.filter(task=>task.status==='active'&&!isWaiting(task)&&task.due&&task.due>=startKey&&task.due<=endKey).length;
    const format=date=>date.toLocaleDateString('ru-RU',{day:'numeric',month:'short'});
    return {label:['Текущая неделя','Следующая неделя','Через две недели'][index],range:`${format(start)} — ${format(end)}`,count};
  });
  $('#stats').innerHTML=`<section class="stat-card"><h2 class="stat-title">Активность за неделю</h2><p class="stat-caption">Завершённые задачи за последние 7 дней</p><div class="activity-total">${total}<small>сделано за неделю</small></div><div class="chart" role="img" aria-label="${week.map(d=>`${d.label}: ${d.count}`).join(', ')}">${week.map(d=>`<div class="chart-column" title="${d.label}: ${d.count}"><strong class="bar-count">${d.count}</strong><div class="bar" style="height:${Math.max(4,d.count/max*55)}%"></div><span>${d.label}</span></div>`).join('')}</div></section><section class="stat-card"><h2 class="stat-title">Количество задач на неделе</h2><p class="stat-caption">Активные задачи по сроку сдачи · пн–вс</p><div class="weekly-tasks">${upcomingWeeks.map(week=>`<div class="weekly-task-row"><div><span>${week.label}</span><small>${week.range}</small></div><strong>${week.count}</strong></div>`).join('')}</div></section><section class="stat-card"><h2 class="stat-title">Завершено в срок</h2><p class="stat-caption">Задачи с указанной датой сдачи</p><div class="metric-row"><div class="ring" style="--progress:${percent}%" data-label="${dated.length?percent+'%':'—'}"></div><p>${dated.length?`${onTime} из ${dated.length} задач со сроком завершены вовремя`:'Нет завершённых задач со сроком'}</p></div></section>`;
}
let draftSubtasks=[], editingSubtask=null;

function renderTagPicker(selected=[],picker='#tag-picker'){
  const inherited=new Set(picker==='#tag-picker'?draftSubtasks.flatMap(item=>item.tags):[]);
  $(picker).innerHTML=data.tags.map(tag=>{
    const locked=inherited.has(tag.id);
    const own=selected.includes(tag.id);
    const hint=locked?' title="Тег используется в подзадачах. Снимите его в каждой из них."':'';
    return `<label class="tag-option"${hint}>
      <input type="checkbox" name="tags" value="${tag.id}" ${own||locked?'checked':''} ${locked?'disabled':''} ${locked&&!own?'data-inherited-only':''}>
      <span class="dot" style="--dot:${tag.color}"></span>${escape(tag.name)}
    </label>`;
  }).join('');
}
// Keep tags selected manually even when a subtask temporarily locks them.
const selectedIn=selector=>[...$(selector).querySelectorAll('[name=tags]:checked:not([data-inherited-only])')].map(input=>input.value);

function renderDrafts(selected=selectedIn('#task-form')){
  renderTagPicker(selected);
  $('#subtask-drafts').innerHTML=draftSubtasks.map(item=>`
    <div class="managed-tag subtask-draft" data-draft="${item.id}">
      <div class="subtask-body"><span class="subtask-name">${item.done?'✓ ':''}${escape(item.title)}</span>${tagPills(item.tags)}</div>
      <button type="button" class="icon-button" data-edit aria-label="Изменить подзадачу ${escape(item.title)}" title="Изменить">${tagIcons.edit}</button>
      <button type="button" class="icon-button tag-delete" data-remove aria-label="Удалить подзадачу ${escape(item.title)}" title="Удалить">${tagIcons.remove}</button>
    </div>`).join('');
}
function openSubtask(item=null){
  editingSubtask=item;
  const form=$('#subtask-form');
  form.reset();
  $('#subtask-error').textContent='';
  $('.subtask-hint').hidden=Boolean(item);
  $('#subtask-heading').textContent=item?'Изменить подзадачу':'Новая подзадача';
  form.querySelector('[type=submit]').textContent=item?'Сохранить':'Добавить';
  form.elements.title.value=item?.title??'';
  form.elements.description.value=item?.description??'';
  updateCounters('subtask');
  renderTagPicker(item?.tags,'#subtask-tag-picker');
  $('#subtask-dialog').showModal();
}
$('#add-subtask').onclick=()=>openSubtask();
const deleteSubtaskDialog=$('#delete-subtask-dialog');
$('#subtask-drafts').onclick=event=>{
  const button=event.target.closest('button');
  if(!button)return;
  const id=button.closest('[data-draft]').dataset.draft;
  const item=draftSubtasks.find(item=>item.id===id);
  if(!item)return;
  if(button.hasAttribute('data-edit'))return openSubtask(item);
  deleteSubtaskDialog.dataset.id=id;
  $('#delete-subtask-description').textContent=`Подзадача «${item.title}» будет удалена при сохранении задачи.`;
  deleteSubtaskDialog.showModal();
};
$('#confirm-delete-subtask').onclick=()=>{
  const index=draftSubtasks.findIndex(item=>item.id===deleteSubtaskDialog.dataset.id);
  deleteSubtaskDialog.close();
  if(index<0)return;
  const [removed]=draftSubtasks.splice(index,1);
  renderDrafts();
  const next=$('#subtask-drafts').children[index];
  (next?.querySelector('[data-edit]')??$('#add-subtask')).focus({preventScroll:true});
  // The deletion is still a draft. Restore just this row without rolling back other edits.
  const draft=draftSubtasks;
  toast('Подзадача удалена',()=>{
    if(!$('#task-dialog').open || draft!==draftSubtasks)return;
    draft.splice(index,0,removed);
    renderDrafts();
    const row=$('#subtask-drafts').children[index];
    row.scrollIntoView({block:'nearest'});
    row.querySelector('[data-edit]').focus({preventScroll:true});
    toast('Подзадача восстановлена');
  });
};
$('#task-dialog').addEventListener('close',()=>{
  if(typeof undoAction==='function')closeToast();
});
$('#subtask-form').onsubmit=event=>{
  event.preventDefault();
  const fields=event.target.elements;
  const title=fields.title.value.trim();
  if(!title){
    $('#subtask-error').textContent='Введите название подзадачи';
    fields.title.focus();
    return;
  }
  const values={title,description:fields.description.value.trim(),tags:selectedIn('#subtask-form')};
  if(editingSubtask)Object.assign(editingSubtask,values);
  else draftSubtasks.push({...values,id:crypto.randomUUID(),done:false});
  renderDrafts();
  $('#subtask-dialog').close();
  const updated=editingSubtask?$(`[data-draft="${editingSubtask.id}"] [data-edit]`):$('#add-subtask');
  updated.focus({preventScroll:true});
  updated.scrollIntoView({block:'nearest'});
};
function openTask(task=null){
  editing=task?.id||null;
  const form=$('#task-form');
  form.reset();
  $('#task-error').textContent='';
  $('#form-title').textContent=task?'Редактирование':'Новая задача';
  const fields=form.elements;
  fields.title.value=task?.title||'';
  fields.description.value=task?.description||'';
  fields.due.value=task?.due||'';
  fields.activeBeforeDays.value=task?.activeBeforeDays??'';
  fields.repeat.value=task?.repeat?(task.repeat.every===1?task.repeat.unit:'custom'):'none';
  fields.every.value=task?.repeat?.every||2;
  fields.unit.value=task?.repeat?.unit||'days';
  draftSubtasks=structuredClone(task?.subtasks??[]);
  renderDrafts(task?.tags || [...selectedTags]);
  updateCounters('task');
  syncDurationFromDate();
  repeatChange();
  $('#task-dialog').showModal();
  $('.task-form-body').scrollTop=0;
}
function updateCounters(kind){
  const fields=$(`#${kind}-form`).elements;
  for(const name of ['title','description']){
    const input=fields[name],counter=$(`#${kind==='task'?'':'subtask-'}${name}-count`);
    counter.textContent=`${input.value.length}/${input.maxLength}`;
    counter.classList.toggle('at-limit',input.value.length>=input.maxLength);
    input.setCustomValidity(input.value.length>input.maxLength?`Максимум ${input.maxLength} символов`:'');
  }
}
for(const name of ['title','description']){
  for(const kind of ['task','subtask'])$(`#${kind}-form`).elements[name].addEventListener('input',()=>updateCounters(kind));
}
function syncDurationFromDate(){
  const fields=$('#task-form').elements;
  fields.durationDays.setCustomValidity('');
  fields.durationDays.value=fields.due.value?days(fields.due.value):'';
}
function syncDateFromDuration(){
  const fields=$('#task-form').elements, input=fields.durationDays;
  input.setCustomValidity('');
  if(input.value==='' && !input.validity.badInput){fields.due.value='';return;}
  const count=input.valueAsNumber;
  if(count===0){
    fields.due.value='';input.setCustomValidity('Для срока сегодня укажите 1 день');return;
  }
  const targetDay=dayNumber(dateKey())+(count>0?count-1:count);
  if(!Number.isInteger(count) || targetDay<dayNumber('1900-01-01') || targetDay>dayNumber('9999-12-31')){
    fields.due.value='';input.setCustomValidity('Введите целое число дней с датой от 01.01.1900 до 31.12.9999');return;
  }
  fields.due.value=new Date(targetDay*86400000).toISOString().slice(0,10);
}
$('#task-form').elements.due.addEventListener('input',syncDurationFromDate);
$('#task-form').elements.durationDays.addEventListener('input',syncDateFromDuration);
function repeatChange(){
  const fields=$('#task-form').elements,value=fields.repeat.value;
  fields.every.disabled=value!=='custom';fields.unit.disabled=value!=='custom';
  fields.every.closest('label').hidden=value!=='custom';
  fields.unit.closest('label').hidden=value!=='custom';
  $('#task-form .repeat-fields').classList.toggle('custom-repeat-selected',value==='custom');
  if(value==='none'){fields.every.value='';}
  else if(value!=='custom'){fields.every.value=1;fields.unit.value=value;}
  else if(!fields.every.value){fields.every.value=1;}
}
$('#task-form').elements.repeat.addEventListener('change',repeatChange);
$('#create').onclick=()=>openTask();
let editingTag=null;
const tagIcons={
  edit:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 3 5 5-12 12H4v-5Z M13 6l5 5"/></svg>',
  remove:'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7"/></svg>'
};
let tagDrag=null, tagOrderSaving=false;
async function saveTagOrder(ids,focusId){
  if(ids.every((id,index)=>data.tags[index]?.id===id)){renderManagedTags();return;}
  tagOrderSaving=true;
  $('#managed-tags').classList.add('order-saving');
  $('#tags-error').textContent='';
  try{const token=await api('/api/tags/reorder','POST',{ids});toast('Порядок тегов изменён',token);}
  catch(error){$('#tags-error').textContent=error.message;}
  finally{
    tagOrderSaving=false;
    $('#managed-tags').classList.remove('order-saving');
    renderManagedTags();
    if($('#tags-dialog').open)[...$('#managed-tags').children].find(row=>row.dataset.tagId===focusId)?.querySelector('.tag-drag-handle').focus();
  }
}
const managedTags=$('#managed-tags');
managedTags.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('.tag-drag-handle');
  if(!handle || event.button!==0 || tagOrderSaving)return;
  const row=handle.closest('.managed-tag');
  tagDrag={row,handle,pointerId:event.pointerId,focusId:row.dataset.tagId};
  managedTags.setPointerCapture(event.pointerId);
  row.classList.add('tag-dragging');
  event.preventDefault();
});
managedTags.addEventListener('pointermove',event=>{
  if(!tagDrag || event.pointerId!==tagDrag.pointerId)return;
  const row=tagDrag.row;
  const bounds=$('#tags-dialog').getBoundingClientRect();
  if(event.clientY<bounds.top+70)$('#tags-dialog').scrollTop-=12;
  if(event.clientY>bounds.bottom-70)$('#tags-dialog').scrollTop+=12;
  const siblings=[...managedTags.children].filter(item=>item!==row);
  const next=siblings.find(item=>{const rect=item.getBoundingClientRect();return event.clientY<rect.top+rect.height/2;});
  if(next)managedTags.insertBefore(row,next);else managedTags.append(row);
});
function finishTagDrag(event,cancel=false){
  if(!tagDrag || (event && event.pointerId!==tagDrag.pointerId))return;
  const {row,handle,pointerId,focusId}=tagDrag;
  tagDrag=null;
  if(managedTags.hasPointerCapture(pointerId))managedTags.releasePointerCapture(pointerId);
  row.classList.remove('tag-dragging');
  if(cancel){renderManagedTags();return;}
  const ids=[...managedTags.children].map(item=>item.dataset.tagId);
  void saveTagOrder(ids,focusId);
}
managedTags.addEventListener('pointerup',event=>finishTagDrag(event));
managedTags.addEventListener('pointercancel',event=>finishTagDrag(event,true));
managedTags.addEventListener('lostpointercapture',event=>finishTagDrag(event,true));
$('#tags-dialog').addEventListener('close',()=>finishTagDrag(null,true));
managedTags.addEventListener('keydown',event=>{
  const handle=event.target.closest('.tag-drag-handle');
  if(!handle || !['ArrowUp','ArrowDown'].includes(event.key) || tagOrderSaving || tagDrag)return;
  event.preventDefault();
  const id=handle.closest('.managed-tag').dataset.tagId;
  const ids=data.tags.map(tag=>tag.id),from=ids.indexOf(id),to=from+(event.key==='ArrowUp'?-1:1);
  if(to<0 || to>=ids.length)return;
  [ids[from],ids[to]]=[ids[to],ids[from]];
  void saveTagOrder(ids,id);
});
function renderManagedTags(){
  $('#managed-tags').innerHTML=data.tags.map(tag=>{
    const used=data.tasks.some(task=>taskTagIds(task).includes(tag.id));
    const reason=used?'Тег используется в задачах. Сначала уберите его из всех задач.':'Удалить тег';
    return `<div class="managed-tag" data-tag-id="${tag.id}"><button type="button" class="tag-drag-handle" aria-label="Переместить тег ${escape(tag.name)}" title="Перетащите или используйте стрелки вверх и вниз"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16 M4 12h16 M4 18h16"/></svg></button><span class="dot" style="--dot:${tag.color}"></span><span class="managed-tag-name">${escape(tag.name)}</span><button type="button" class="icon-button" data-tag-action="edit" aria-label="Изменить тег ${escape(tag.name)}" title="Изменить тег">${tagIcons.edit}</button><button type="button" class="icon-button tag-delete" data-tag-action="delete" aria-label="Удалить тег ${escape(tag.name)}${used?' — используется в задачах':''}" aria-disabled="${used}" title="${reason}">${tagIcons.remove}</button></div>`;
  }).join('');
}
function openTagEditor(tag=null){
  editingTag=tag?.id||null;
  $('#tag-form').reset();$('#tag-error').textContent='';
  $('#tag-form-title').textContent=tag?'Изменить тег':'Новый тег';
  $('#tag-form').elements.name.value=tag?.name||'';
  $('#tag-form').elements.color.value=tag?.color||'#7d8fea';
  $('#tag-form').querySelector('[type=submit]').textContent=tag?'Сохранить':'Создать тег';
  $('#tag-dialog').showModal();
}
$('#add-tag').onclick=()=>{renderManagedTags();$('#tags-error').textContent='';$('#tags-dialog').showModal();};
$('#subtask-add-tag').onclick=$('#task-add-tag').onclick=$('#manager-create-tag').onclick=()=>openTagEditor();
$('#managed-tags').onclick=async event=>{
  const button=event.target.closest('[data-tag-action]');if(!button || tagDrag || tagOrderSaving)return;
  const tag=data.tags.find(tag=>tag.id===button.closest('[data-tag-id]').dataset.tagId);if(!tag)return;
  $('#tags-error').textContent='';
  if(button.dataset.tagAction==='edit'){openTagEditor(tag);return;}
  if(data.tasks.some(task=>taskTagIds(task).includes(tag.id))){$('#tags-error').textContent='Нельзя удалить тег: он используется в задачах, включая завершённые и отменённые.';return;}
  button.disabled=true;
  try{const token=await api(`/api/tags/${tag.id}`,'DELETE');toast('Тег удалён',token);}
  catch(error){$('#tags-error').textContent=error.message;button.disabled=false;}
};
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
function renderResults(){
  render();
  $('#tasks').scrollTop=0;
  // On narrow layouts the document scrolls past the navigation before the toolbar sticks.
  const top=$('main').getBoundingClientRect().top;
  if(top<0)window.scrollBy(0,top);
}
const completionSort=new Option('По дате завершения','completed');
let previousSort;
function setDirection(reverse){
  descending=reverse;
  $('#direction').textContent=descending?'↑↓':'↓↑';
}
function setView(next){
  const sort=$('#sort');
  if(next==='completed'){
    if(view!=='completed'){
      previousSort={value:sort.value,descending};
      sort.prepend(completionSort);
    }
    sort.value=completionSort.value;
    setDirection(false);
  }else if(view==='completed'){
    completionSort.remove();
    sort.value=previousSort.value;
    setDirection(previousSort.descending);
  }
  view=next;
}
$('#navigation').onclick=$('#archive-navigation').onclick=event=>{
  const button=event.target.closest('[data-view]');
  if(!button)return;
  setView(button.dataset.view);
  selectedTags.clear();
  excludedTags.clear();
  renderResults();
};
$('#tag-navigation').onclick=event=>{
  const button=event.target.closest('[data-tag]');
  if(!button)return;
  const id=button.dataset.tag;
  if(excludedTags.has(id)){
    excludedTags.delete(id);
  }else if(event.altKey){
    selectedTags.delete(id);
    excludedTags.add(id);
  }else if(selectedTags.has(id)){
    selectedTags.delete(id);
  }else{
    selectedTags.add(id);
  }
  setView('active');
  renderResults();
};
$('#search').oninput=renderResults;
$('#sort').onchange=renderResults;
$('#direction').onclick=()=>{
  setDirection(!descending);
  renderResults();
};
const copyingTasks=new Set();
$('#tasks').onclick=async event=>{
  if(event.target.closest('#empty-create'))return openTask();
  const button=event.target.closest('[data-action]');if(!button)return;
  const task=data.tasks.find(t=>t.id===button.closest('[data-id]').dataset.id);if(!task)return;
  if(button.dataset.action==='fold'){
    const open=button.getAttribute('aria-expanded')!=='true';
    if(open)collapsedTasks.delete(task.id);else collapsedTasks.add(task.id);
    setSubtasksOpen(button,open);
    try{
      if(collapsedTasks.size)localStorage.setItem(collapsedKey,JSON.stringify([...collapsedTasks]));
      else localStorage.removeItem(collapsedKey);
    }catch{ /* Keep the current view usable without browser storage. */ }
    return;
  }
  const row=button.closest('[data-child]');
  if(row){
    const id=row.dataset.child;
    if(button.dataset.action==='note'){
      const key=`${task.id}/${id}`,open=!expandedNotes.has(key);
      if(open)expandedNotes.add(key);else expandedNotes.delete(key);
      row.querySelector('p').hidden=!open;
      button.setAttribute('aria-expanded',String(open));
    }else if(button.dataset.action==='check'){
      await changeCheck(task,task.subtasks.find(item=>item.id===id));
    }
    return;
  }
  if(button.dataset.action==='complete'){toggleCompletion(task);return;}
  if(button.dataset.action==='copy'){
    if(copyingTasks.has(task.id))return;
    copyingTasks.add(task.id);button.disabled=true;
    try{
      const token=await api('/api/tasks','POST',{title:task.title,description:task.description,due:task.due,activeBeforeDays:task.activeBeforeDays??null,tags:[...task.tags],subtasks:resetSubtasks(task.subtasks),repeat:task.repeat?{...task.repeat}:null});
      toast('Копия задачи создана',token);
    }catch(error){toast(error.message);}
    finally{copyingTasks.delete(task.id);button.disabled=false;}
    return;
  }
  if(button.dataset.action==='delete'){openTaskDeletion(task);button.closest('details').open=false;return;}
  if(button.dataset.action==='restore'){
    button.disabled=true;
    try{const token=await api(`/api/tasks/${task.id}`,'PATCH',{status:'active'});toast('Задача возвращена в активные',token);}
    catch(error){toast(error.message);button.disabled=false;}
    return;
  }
  if(pendingCompletions.get(task.id)?.saving)return;
  cancelCompletion(task.id);
  if(button.dataset.action==='edit'){button.closest('details').open=false;return openTask(task);}
  button.closest('details').open=false;
  cancellingTaskId=task.id;
  $('#cancel-task-description').textContent=`Задача «${task.title}» будет перенесена в отменённые.`;
  $('#cancel-task-error').textContent='';
  $('#cancel-task-dialog').showModal();
};
let deletingTaskId=null, deleteTaskBusy=false;
function openTaskDeletion(task){
  if(!['completed','cancelled'].includes(task.status))return;
  deletingTaskId=task.id;
  $('#delete-task-description').textContent=`Задача «${task.title}» будет удалена. Статистика сохранится. На отмену будет 7 секунд.`;
  $('#delete-task-error').textContent='';
  $('#delete-task-dialog').showModal();
}
$('#delete-task-dialog').addEventListener('cancel',event=>{if(deleteTaskBusy)event.preventDefault();});
$('#delete-task-dialog').addEventListener('close',()=>{deletingTaskId=null;});
$('#confirm-delete-task').onclick=async()=>{
  if(!deletingTaskId || deleteTaskBusy)return;
  const id=deletingTaskId;
  deleteTaskBusy=true;
  $('#delete-task-error').textContent='';
  $('#delete-task-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=true);
  try{
    const token=await api(`/api/tasks/${id}`,'DELETE',undefined,()=>{
      $('#delete-task-dialog').close();
      scatterTask(id,'remove');
    });
    toast('Задача удалена',token);
  }catch(error){$('#delete-task-error').textContent=error.message;}
  finally{
    deleteTaskBusy=false;
    $('#delete-task-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=false);
  }
};
let cancellingTaskId=null, cancelTaskBusy=false;
$('#cancel-task-dialog').addEventListener('cancel',event=>{if(cancelTaskBusy)event.preventDefault();});
$('#cancel-task-dialog').addEventListener('close',()=>{cancellingTaskId=null;});
$('#confirm-cancel-task').onclick=async()=>{
  if(!cancellingTaskId || cancelTaskBusy)return;
  const id=cancellingTaskId;
  cancelTaskBusy=true;
  $('#cancel-task-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=true);
  $('#cancel-task-error').textContent='';
  try{
    const token=await api(`/api/tasks/${id}`,'PATCH',{status:'cancelled'},()=>{
      $('#cancel-task-dialog').close();
      scatterTask(id,'remove');
    });
    toast('Задача перенесена в отменённые',token);
  }catch(error){$('#cancel-task-error').textContent=error.message;}
  finally{
    cancelTaskBusy=false;
    $('#cancel-task-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=false);
  }
};
document.addEventListener('click',event=>document.querySelectorAll('.task-menu[open]').forEach(menu=>{if(!menu.contains(event.target))menu.open=false;}));
$('#task-form').onsubmit=async event=>{
  event.preventDefault();
  const form=event.target,button=form.querySelector('[type=submit]'),fields=form.elements;
  const mode=fields.repeat.value;
  const repeat=mode==='none'?null:mode==='custom'?{every:Number(fields.every.value),unit:fields.unit.value}:{every:1,unit:mode};
  const input={
    title:fields.title.value,description:fields.description.value,due:fields.due.value||null,
    activeBeforeDays:fields.activeBeforeDays.value===''?null:fields.activeBeforeDays.valueAsNumber,
    repeat,tags:selectedIn('#task-form'),subtasks:draftSubtasks
  };
  if(typeof undoAction==='function')closeToast();
  button.disabled=true;
  try{
    const token=await api(editing?`/api/tasks/${editing}`:'/api/tasks',editing?'PATCH':'POST',input);
    $('#task-dialog').close();
    const completed=editing && data.tasks.find(t=>t.id===editing)?.status==='completed';
    toast(completed?'Все подзадачи выполнены. Задача завершена':editing?'Изменения сохранены':'Задача создана',token);
  }catch(error){$('#task-error').textContent=error.message;}
  finally{button.disabled=false;}
};
$('#tag-form').onsubmit=async event=>{
  event.preventDefault();
  const form=event.target,button=form.querySelector('[type=submit]');
  button.disabled=true;
  try{
    const parentTags=selectedIn('#task-form'),childTags=selectedIn('#subtask-form');
    const previousIds=new Set(data.tags.map(tag=>tag.id));
    const token=await api(editingTag?`/api/tags/${editingTag}`:'/api/tags',editingTag?'PATCH':'POST',{name:form.elements.name.value,color:form.elements.color.value});
    if($('#task-dialog').open){
      const created=data.tags.find(tag=>!previousIds.has(tag.id));
      if(created)($('#subtask-dialog').open?childTags:parentTags).push(created.id);
      renderTagPicker(parentTags);
      if($('#subtask-dialog').open)renderTagPicker(childTags,'#subtask-tag-picker');
    }
    $('#tag-dialog').close();
    toast(editingTag?'Тег изменён':'Тег создан',token);
  }catch(error){$('#tag-error').textContent=error.message;}
  finally{button.disabled=false;}
};
let cleanupAction=null, cleanupTimer=null, cleanupReadyAt=0, cleanupBusy=false;
$('#dark-theme').checked=document.documentElement.dataset.theme==='dark';
$('#dark-theme').onchange=event=>{
  const theme=event.target.checked?'dark':'light';
  document.documentElement.dataset.theme=theme;
  try{localStorage.setItem('tasks-theme',theme);}catch{toast('Тема применена, но браузер не разрешил сохранить выбор');}
};
window.addEventListener('storage',event=>{
  if(event.key===collapsedKey || event.key===null){
    collapsedTasks=loadCollapsedTasks();
    document.querySelectorAll('#tasks .subtask-toggle').forEach(button=>{
      setSubtasksOpen(button,!collapsedTasks.has(button.closest('.task').dataset.id));
    });
  }
  if(event.key==='tasks-theme' || event.key===null){
    const dark=event.key!==null && event.newValue==='dark';
    document.documentElement.dataset.theme=dark?'dark':'light';
    $('#dark-theme').checked=dark;
  }
});
$('#open-settings').onclick=()=>$('#settings-dialog').showModal();
$('#open-about').onclick=()=>$('#about-dialog').showModal();
let importPayload=null,importBusy=false;
$('#export-data').onclick=()=>{
  const link=document.createElement('a');link.href='/api/export';link.download=`tasks-${dateKey()}.json`;
  document.body.append(link);link.click();link.remove();
};
$('#import-data').onclick=()=>{$('#import-file').value='';$('#import-file').click();};
$('#import-file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  try{
    if(file.size>20*1024*1024)throw new Error('Максимальный размер файла — 20 МБ');
    const parsed=JSON.parse((await file.text()).replace(/^\uFEFF/,''));
    if(!parsed || !Array.isArray(parsed.tasks) || !Array.isArray(parsed.tags))throw new Error('Файл должен содержать JSON-базу с задачами и тегами');
    importPayload=parsed;
    $('#import-summary').textContent=`${file.name} · Задач: ${parsed.tasks.length}, тегов: ${parsed.tags.length}`;
    $('#import-error').textContent='';$('#import-dialog').showModal();
  }catch(error){toast(error instanceof SyntaxError?'Не удалось прочитать JSON-файл':error.message);}
};
$('#import-dialog').addEventListener('close',()=>{importPayload=null;});
$('#import-dialog').addEventListener('cancel',event=>{if(importBusy)event.preventDefault();});
$('#confirm-import').onclick=async()=>{
  if(importBusy || !importPayload)return;
  if([...pendingCompletions.values()].some(item=>item.saving) || savingChecks.size || copyingTasks.size || tagOrderSaving){$('#import-error').textContent='Дождитесь завершения текущего сохранения и повторите импорт';return;}
  importBusy=true;$('#import-error').textContent='';
  $('#import-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=true);
  for(const id of [...pendingCompletions.keys()])cancelCompletion(id);
  try{
    const token=await api('/api/import','POST',importPayload);
    setView('active');selectedTags.clear();excludedTags.clear();$('#search').value='';render();
    $('#import-dialog').close();toast('База данных импортирована',token);
  }catch(error){$('#import-error').textContent=error.message;}
  finally{importBusy=false;$('#import-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=false);}
};

$('#settings-dialog').addEventListener('click',event=>{
  const button=event.target.closest('[data-cleanup]');
  if(!button || cleanupBusy)return;
  cleanupAction=button.dataset.cleanup;
  $('#cleanup-title').textContent=cleanupAction==='statistics'?'Очистить статистику?':'Удалить закрытые задачи?';
  $('#cleanup-description').textContent=cleanupAction==='statistics'
    ? 'Все статистические показатели будут сброшены. Задачи и теги сохранятся. На отмену будет 7 секунд.'
    : 'Все завершённые и отменённые задачи будут удалены. Активные задачи, теги и статистика сохранятся. На отмену будет 7 секунд.';
  $('#cleanup-error').textContent='';
  clearInterval(cleanupTimer);
  cleanupReadyAt=performance.now()+3000;
  const updateCountdown=()=>{
    const remaining=Math.max(0,Math.ceil((cleanupReadyAt-performance.now())/1000));
    $('#confirm-cleanup').disabled=remaining>0;
    $('#confirm-cleanup').textContent=remaining?`Очистить (${remaining})`:'Очистить';
    if(!remaining)clearInterval(cleanupTimer);
  };
  updateCountdown();
  cleanupTimer=setInterval(updateCountdown,100);
  $('#cleanup-dialog').showModal();
});
$('#cleanup-dialog').addEventListener('close',()=>{clearInterval(cleanupTimer);cleanupAction=null;$('#confirm-cleanup').disabled=true;});
$('#cleanup-dialog').addEventListener('cancel',event=>{if(cleanupBusy)event.preventDefault();});
$('#confirm-cleanup').onclick=async()=>{
  if(cleanupBusy || !cleanupAction || performance.now()<cleanupReadyAt)return;
  const action=cleanupAction;
  cleanupBusy=true;
  $('#cleanup-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=true);
  $('#confirm-cleanup').textContent='Очистка…';
  try{
    const token=await api(`/api/settings/clear-${action}`,'POST',{});
    $('#cleanup-dialog').close();
    toast(action==='statistics'?'Статистика очищена':'Завершённые и отменённые задачи удалены',token);
  }catch(error){$('#cleanup-error').textContent=error.message;}
  finally{
    cleanupBusy=false;
    $('#cleanup-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=false);
    $('#confirm-cleanup').textContent='Очистить';
  }
};
try{await api('/api/data','GET');}catch(error){$('#tasks').innerHTML='<div class="empty"><h2>Нет связи с сервером</h2><p>Запустите сервер командой npm start и обновите страницу.</p><button class="primary" onclick="location.reload()">Попробовать снова</button></div>';toast(error.message);}
setInterval(render,60000);
