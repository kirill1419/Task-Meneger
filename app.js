import {dateKey,dueAt,activationAt,isWaiting,deadlineUrgency,dayUnit,countdown,detailedCountdown,completedOnTime,taskTagIds,filterTaskByTags,resetSubtasks,maxTimerSeconds} from './lib.js';
const $=s=>document.querySelector(s);
let data={tasks:[],tags:[]},view='active',editing=null,descending=false;
const viewNames={active:'Все задачи',undated:'Бессрочные',waiting:'Неактивные',completed:'Завершённые',cancelled:'Отменённые'};
function createViewFilters(){
  return Object.fromEntries(Object.keys(viewNames).map(key=>[key,{
    selectedTags:new Set(),excludedTags:new Set(),filteredCollapsed:new Set()
  }]));
}
let viewFilters=createViewFilters();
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
  return dayNumber(key)-dayNumber(dateKey());
}
const dayMonthFormat=new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'short'});
const weekdayFormat=new Intl.DateTimeFormat('ru-RU',{weekday:'short'});
const clockFormat=new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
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
const sitePath=new URL('.',import.meta.url).pathname;
const collapsedKey='tasks-collapsed:'+sitePath;
const collapsedDescriptionsKey='tasks-collapsed-descriptions:'+sitePath;
const collapsedNotesKey='tasks-collapsed-subtask-notes:'+sitePath;
function loadCollapsedIds(key){
  try{
    const ids=JSON.parse(localStorage.getItem(key));
    if(Array.isArray(ids))return new Set(ids.filter(id=>typeof id==='string'));
  }catch{ /* Storage may be disabled or contain invalid data. */ }
  return new Set();
}
function saveCollapsedIds(key,ids){
  try{
    if(ids.size)localStorage.setItem(key,JSON.stringify([...ids]));
    else localStorage.removeItem(key);
  }catch{ /* Keep the current view usable without browser storage. */ }
}
let collapsedTasks=loadCollapsedIds(collapsedKey);
let collapsedDescriptions=loadCollapsedIds(collapsedDescriptionsKey);
let collapsedNotes=loadCollapsedIds(collapsedNotesKey);
function filteringByTags(){
  const {selectedTags,excludedTags}=viewFilters[view];
  return selectedTags.size>0 || excludedTags.size>0;
}
const tileTiming={duration:420,easing:'ease-in-out'};
function tilePositions(grid){
  return new Map(Array.from(grid.querySelectorAll(':scope > .task, :scope > .week-divider'),
    item=>[item,item.getBoundingClientRect()]));
}
function moveTiles(grid,before,previousCard){
  const style=getComputedStyle(grid);
  const step=parseFloat(style.gridTemplateColumns)+parseFloat(style.columnGap);
  const bounds=grid.getBoundingClientRect();
  const originX=bounds.left+grid.clientLeft-grid.scrollLeft;
  const originY=bounds.top+grid.clientTop-grid.scrollTop;
  const after=tilePositions(grid);
  const shift=(x,y)=>({translate:x+'px '+y+'px'});
  const timing={...tileTiming,id:'tile-move'};
  for(const [item,old] of before){
    const current=after.get(item);
    if(!current)continue;
    const dx=old.left-current.left,dy=old.top-current.top;
    if(Math.abs(dx)<1 && Math.abs(dy)<1)continue;
    let from=shift(dx,dy);
    if(Math.abs(dy)>1 && Math.abs(dx)>1 && item.classList.contains('task')){
      // Both visible portions travel one column over the same time interval.
      const distance=dy<0?step:-step;
      const outgoing=document.createElement('div');
      outgoing.className='tile-copy';
      outgoing.inert=true;
      outgoing.style.left=(old.left-originX)+'px';
      outgoing.style.top=(old.top-originY)+'px';
      outgoing.style.width=old.width+'px';
      const copy=previousCard.dataset.id===item.dataset.id?previousCard:item.cloneNode(true);
      copy.removeAttribute('data-id');
      outgoing.append(copy);
      grid.append(outgoing);
      const list=item.querySelector('.subtask-panel ul');
      if(list)copy.querySelector('.subtask-panel ul').scrollTop=list.scrollTop;
      const exit=outgoing.animate([shift(0,0),shift(distance,0)],timing);
      const removeCopy=()=>outgoing.remove();
      exit.finished.then(removeCopy,removeCopy);
      from=shift(-distance,0);
    }
    item.animate([from,shift(0,0)],timing);
  }
}
function stopTileMoves(grid){
  for(const animation of grid.getAnimations({subtree:true})){
    if(animation.id==='tile-move')animation.cancel();
  }
  grid.querySelectorAll('.tile-copy').forEach(copy=>copy.remove());
}
function setSubtasksOpen(button,open){
  const card=button.closest('.task');
  const panel=button.nextElementSibling;
  const changed=button.getAttribute('aria-expanded')!==String(open);
  if(!changed)return;
  stopViewTransition($('#tasks'));
  const grid=card.closest('.tiles');
  const animate=grid && !reducedMotion.matches;
  if(animate){
    hideTaskTip();
    stopTileMoves(grid);
  }
  const before=animate?tilePositions(grid):null;
  const previousCard=animate?card.cloneNode(true):null;
  button.setAttribute('aria-expanded',String(open));
  panel.inert=!open;
  card.getAnimations().find(animation=>animation.id==='tile-fold')?.cancel();
  card.classList.remove('folding','resizing');
  card.style.removeProperty('--wide-tile');
  if(!animate)return;

  // Lay out neighbours immediately while the wide card is being clipped.
  card.classList.toggle('folding',!open);
  moveTiles(grid,before,previousCard);
  const timing={...tileTiming,direction:open?'normal':'reverse'};
  // Keep the content column fixed while the border follows the actual width.
  const style=getComputedStyle(card);
  const wide=card.getBoundingClientRect().width;
  const narrow=(wide-parseFloat(style.getPropertyValue('--tile-gap')))/2;
  card.style.setProperty('--wide-tile',wide+'px');
  card.classList.add('resizing');
  const animation=card.animate([
    {width:narrow+'px',paddingRight:style.paddingLeft},
    {width:wide+'px',paddingRight:style.paddingRight}
  ],{...timing,id:'tile-fold',fill:'forwards'});
  panel.animate([
    {opacity:0,transform:'translateX(-12px)'},
    {opacity:1,transform:'translateX(0)'}
  ],{...timing,id:'tile-panel'});
  animation.finished.then(
    ()=>{
      card.classList.remove('folding','resizing');
      card.style.removeProperty('--wide-tile');
      animation.cancel();
    },
    ()=>{} // A second click cancelled this animation.
  );
}
const descriptionArrow='<svg class="description-arrow" viewBox="0 0 16 16" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6"/></svg>';
function taskDescription(task){
  if(!task.description)return '';
  return `<div class="description-space">
    <p class="task-description">${linkifyDescription(task.description)}</p>
    <button type="button" class="description-toggle" hidden>
      ${descriptionArrow}
    </button>
  </div>`;
}
function setDescriptionState(button,open){
  button.setAttribute('aria-expanded',String(open));
  button.setAttribute('aria-label',open?'Свернуть описание':'Развернуть описание');
}
function descriptionLineEnd(text,rect,middle){
  // A range also includes clipped lines and separate fragments for links.
  const range=document.createRange();
  range.selectNodeContents(text);
  let right=rect.left;
  for(const part of range.getClientRects()){
    if(part.top<=middle && part.bottom>=middle)right=Math.max(right,part.right);
  }
  return right-rect.left;
}
function descriptionEnd(box){
  const text=box.firstElementChild,button=box.lastElementChild;
  const rect=text.getBoundingClientRect(),style=getComputedStyle(text);
  const end=descriptionLineEnd(text,rect,rect.bottom-parseFloat(style.lineHeight)/2);
  const folded=button.getAttribute('aria-expanded')==='false';
  const limit=folded?parseFloat(box.style.getPropertyValue('--first-line')):rect.width;
  return Math.min(limit-button.getBoundingClientRect().width,end+(folded?parseFloat(style.fontSize):0));
}
const descriptionWidths=new WeakMap();
function fitDescriptions(boxes){
  // Measure before reserving room for the arrow, so two lines stay two lines.
  for(const box of boxes)box.lastElementChild.hidden=true;
  const long=boxes.filter(box=>{
    const text=box.firstElementChild;
    descriptionWidths.set(box,box.clientWidth);
    return text.scrollHeight>2*parseFloat(getComputedStyle(text).lineHeight)+1;
  });
  // The first line can end early when the next word wraps.
  const widths=long.map(box=>{
    const text=box.firstElementChild,rect=text.getBoundingClientRect(),style=getComputedStyle(text);
    const end=descriptionLineEnd(text,rect,rect.top+parseFloat(style.lineHeight)/2);
    return Math.min(rect.width,Math.max(end,4*parseFloat(style.fontSize)));
  });
  long.forEach((box,i)=>{
    box.style.setProperty('--first-line',widths[i]+'px');
    const button=box.lastElementChild;
    setDescriptionState(button,!collapsedDescriptions.has(box.closest('.task').dataset.id));
    button.hidden=false;
  });
  const ends=long.map(descriptionEnd);
  long.forEach((box,i)=>box.lastElementChild.style.left=ends[i]+'px');
}
const descriptionObserver=new ResizeObserver(entries=>{
  // Ignore height changes during folding. Reflow outside the observer callback.
  const changed=entries.filter(({target})=>descriptionWidths.get(target)!==target.clientWidth);
  if(!changed.length)return;
  requestAnimationFrame(()=>{
    // The view transition temporarily replaces the paragraph with animated lines.
    const boxes=changed.map(entry=>entry.target).filter(box=>
      box.matches('#tasks:not(.tiles) .description-space') && box.firstElementChild?.matches('p'));
    fitDescriptions(boxes);
  });
});
function observeDescriptions(){
  descriptionObserver.disconnect();
  const boxes=Array.from(document.querySelectorAll('#tasks:not(.tiles) > .task > .task-content > .description-space'));
  fitDescriptions(boxes);
  for(const box of boxes)descriptionObserver.observe(box);
}
function stopDescriptionMotion(text){
  text.getAnimations().find(animation=>animation.id==='description-fold')?.cancel();
  text.classList.remove('description-moving');
}
function toggleDescription(box,animate=true){
  const text=box.firstElementChild,button=box.lastElementChild;
  const id=box.closest('.task').dataset.id;
  const open=button.getAttribute('aria-expanded')!=='true';
  if(open)collapsedDescriptions.delete(id);else collapsedDescriptions.add(id);
  saveCollapsedIds(collapsedDescriptionsKey,collapsedDescriptions);
  const from=text.getBoundingClientRect().height;
  stopDescriptionMotion(text);
  setDescriptionState(button,open);
  button.style.left=descriptionEnd(box)+'px';
  if(!animate || reducedMotion.matches)return;
  const to=text.getBoundingClientRect().height;
  // Keep the full text visible inside the changing height until the fold ends.
  text.classList.add('description-moving');
  const motion=text.animate([{height:from+'px'},{height:to+'px'}],{
    id:'description-fold',duration:300,easing:'cubic-bezier(.25,.8,.25,1)'
  });
  motion.onfinish=()=>text.classList.remove('description-moving');
}
function setNoteOpen(button,open){
  button.setAttribute('aria-expanded',String(open));
  button.closest('.subtask-body').querySelector('.task-description').inert=!open;
}
const savingChecks=new Set();

function tagPills(ids){
  if(!ids.length)return '';
  const selected=new Set(ids);
  return data.tags.filter(tag=>selected.has(tag.id)).map(tag=>
    `<span class="tag-pill" data-tag-id="${tag.id}" style="--tag:${tag.color}">${escape(tag.name)}</span>`
  ).join('');
}
function subtaskList(task){
  const items=task.subtasks;
  if(!items?.length)return '';
  const open=!(filteringByTags()?viewFilters[view].filteredCollapsed:collapsedTasks).has(task.id);
  const hidden=task.hiddenUnfinished;
  const hint='Скрыто фильтром невыполненных подзадач: '+hidden;
  return `<section class="subtasks">
    <button class="subtask-toggle" data-action="fold" aria-expanded="${open}">
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
      <svg class="subtask-icon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="m2 5 2 2 3-4M10 5h8M2 12h5v5H2zM10 14.5h8"/>
      </svg>
      <span class="subtask-label">Подзадачи</span>
      <span class="subtask-progress" aria-hidden="true"></span>
      <span class="subtask-percent" aria-hidden="true"></span>
      <span class="subtask-count"></span>
    </button>
    <div class="subtask-panel" ${open?'':'inert'}>
      <ul>${items.map(item=>{
      const noteOpen=!collapsedNotes.has(`${task.id}/${item.id}`);
      const title=escape(item.title);
      return `<li data-child="${item.id}" class="subtask-row ${item.done?'done':''}">
        <button class="subtask-check" data-action="check" aria-pressed="${item.done}" aria-label="${item.done?'Снять отметку':'Выполнить подзадачу'}: ${title}" ${task.status!=='active'?'disabled':''}>
          <span aria-hidden="true">${item.done?checkmarkIcon():''}</span>
        </button>
        <div class="subtask-body">
          ${item.description?`<button class="subtask-name" data-action="note" aria-expanded="${noteOpen}" title="Описание подзадачи">${title}&nbsp;&nbsp;&nbsp;${descriptionArrow}</button>`:`<span class="subtask-name">${title}</span>`}
          ${tagPills(item.tags)}
          ${item.description?`<p class="task-description" ${noteOpen?'':'inert'}><span>${linkifyDescription(item.description)}</span></p>`:''}
        </div>
      </li>`;
      }).join('')}${hidden?`<li class="subtask-more" title="${hint}" aria-label="${hint}">…</li>`:''}</ul>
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
function alignCompletionWipe(card){
  // Measure every layer along the same axis as the card's background.
  card.querySelectorAll('.completion-copy').forEach(copy=>copy.remove());
  const box=card.getBoundingClientRect();
  const vertical=card.closest('.tiles')!==null;
  const start=vertical?box.top:box.left;
  const end=vertical?box.bottom:box.right;
  const sources=card.querySelectorAll('.completion-message,.task-content,.subtasks,.tiles .subtask-panel,.subtask-body');
  const rects=Array.from(sources,source=>source.getBoundingClientRect());
  const copies=[];
  sources.forEach((source,index)=>{
    const rect=rects[index];
    if(!rect.width || !rect.height)return;
    const copy=source.matches('.task-content,.subtask-body');
    const layer=copy?source.cloneNode(true):source;
    // In tiles the horizontal divider is a one-pixel gradient at the top of the section.
    const bottom=vertical && source.matches('.subtasks')?rect.top+source.clientTop:rect.bottom;
    layer.style.setProperty('--wipe-before',((vertical?rect.top:rect.left)-start)+'px');
    layer.style.setProperty('--wipe-after',(end-(vertical?bottom:rect.right))+'px');
    if(!copy)return;
    layer.classList.add('completion-copy');
    layer.inert=true;
    layer.setAttribute('aria-hidden','true');
    source.append(layer);
    copies.push(layer);
  });
  return ()=>copies.forEach(copy=>copy.remove());
}
function checkmarkIcon(timed=false){
  const ring=timed?`
    <circle cx="12" cy="12" r="10"/>
    <circle cx="12" cy="12" r="10" pathLength="1"/>`:'';
  return `<svg class="checkmark${timed?' completion-timer':''}" viewBox="0 0 24 24" aria-hidden="true">
    ${ring}
    <path d="m7.5 12 3 3 6-6"/>
  </svg>`;
}
function syncCheckmark(mark,done,pending){
  if(!done){mark.replaceChildren();return;}
  const timed=Boolean(pending && !pending.saving);
  if(mark.firstElementChild?.classList.contains('completion-timer')===timed)return;
  mark.innerHTML=checkmarkIcon(timed);
  if(!timed)return;
  // Both checkmarks share the original start time, even after a re-render.
  const timer=mark.querySelector('circle:last-of-type').animate(
    [{strokeDashoffset:1},{strokeDashoffset:0}],
    {duration:pending.duration,fill:'both'}
  );
  timer.startTime=pending.startedAt;
}
// Bend the entire fracture pattern on one irregular triangular mesh. Splitting at
// each grid crossing keeps both sides identical even where another crack joins.
function iceMesh(width,height){
  const step=Math.max(15,Math.sqrt(width*height/400));
  const cols=2*Math.max(2,Math.round(width/(2*step)));
  const rows=2*Math.max(2,Math.round(height/(2*step)));
  const nodes=Array.from({length:rows+1},(_,y)=>Array.from({length:cols+1},(_,x)=>{
    const fixed=!x || !y || x===cols || y===rows || (x===cols/2 && y===rows/2);
    const jitter=()=>fixed?0:(Math.random()-.5)*.48;
    return [(x+jitter())*100/cols,(y+jitter())*100/rows];
  }));
  function project(x,y){
    x=Math.max(0,Math.min(cols,x));y=Math.max(0,Math.min(rows,y));
    const i=Math.min(Math.floor(x),cols-1),j=Math.min(Math.floor(y),rows-1);
    const u=x-i,v=y-j,diagonal=Math.max(0,u+v-1);
    return [0,1].map(k=>nodes[j][i][k]*(1-u-v+diagonal)+nodes[j][i+1][k]*(u-diagonal)
      +nodes[j+1][i][k]*(v-diagonal)+nodes[j+1][i+1][k]*diagonal);
  }
  return ([x,y],[u,v])=>{
    x*=cols/100;y*=rows/100;u*=cols/100;v*=rows/100;
    const stops=[0,1];
    for(const [a,b] of [[x,u],[y,v],[x+y,u+v]]){
      for(let n=Math.floor(Math.min(a,b))+1;n<Math.max(a,b);n++)stops.push((n-a)/(b-a));
    }
    return stops.sort((a,b)=>a-b).filter((t,i)=>!i || t-stops[i-1]>1e-8)
      .map(t=>project(x+(u-x)*t,y+(v-y)*t));
  };
}
// Use percentages so the cracks and the edges of the pieces still agree after a resize.
function iceFracture(card){
  const random=(min,max)=>min+Math.random()*(max-min);
  const between=([x,y],[u,v],t)=>[x+(u-x)*t,y+(v-y)*t];
  const center=[50,50];
  const width=card.offsetWidth,height=card.offsetHeight,aspect=width/height;
  const count=aspect>2.5 || aspect<.4?88:64;
  const cracks=[],shards=[];
  // Give larger pieces more chances to split, while keeping a mix of sizes.
  function addShard(points){
    const area=points.reduce((sum,[x,y],i)=>{
      const [u,v]=points[(i+1)%points.length];
      return sum+x*v-y*u;
    },0)/2;
    shards.push({points,priority:area*random(.35,1.65)});
  }
  // Follow the rounded card outline so the exposed sides end at its corners.
  const radius=parseFloat(getComputedStyle(card).borderTopLeftRadius);
  const rx=radius*100/width,ry=radius*100/height;
  const outline=[[rx,ry],[100-rx,ry],[100-rx,100-ry],[rx,100-ry]];
  addShard(outline.flatMap(([x,y],corner)=>Array.from({length:4},(_,j)=>{
    const angle=Math.PI+(corner+j/3)*Math.PI/2;
    return [x+rx*Math.cos(angle),y+ry*Math.sin(angle)];
  })));
  // Cut one convex piece at a time. Both fragments share the exact same crack.
  while(shards.length<count){
    const index=shards.reduce((best,item,i)=>item.priority>shards[best].priority?i:best,0);
    const [shard]=shards.splice(index,1);
    const points=shard.points;
    const lengths=points.map(([x,y],i)=>{
      const [u,v]=points[(i+1)%points.length];
      return Math.hypot((u-x)*aspect,v-y)*random(.7,1.3);
    });
    const start=lengths.indexOf(Math.max(...lengths));
    const ring=points.slice(start).concat(points.slice(0,start));
    // Only the first crack crosses the centre. Later ones stop at an existing edge.
    const first=cracks.length===0;
    // Sample by edge length so short corner arcs don't attract most of the cuts.
    let remaining=Math.random()*(lengths.reduce((sum,n)=>sum+n,0)-lengths[start]);
    let end=first?ring.length/2:1;
    while(!first && end<ring.length-1){
      remaining-=lengths[(start+end)%ring.length];
      if(remaining<=0)break;
      end++;
    }
    const t=random(.22,.78);
    const a=between(ring[0],ring[1],t);
    const b=between(ring[end],ring[(end+1)%ring.length],first?t:random(.16,.84));
    cracks.push([a,b]);
    addShard([a,...ring.slice(1,end+1),b]);
    addShard([b,...ring.slice(end+1),ring[0],a]);
  }
  // Keep both pauses uneven along the rim, with each stage advancing inwards.
  const rim=[];
  for(let side=0;side<4;side++){
    const steps=side%2?4:8;
    for(let i=0;i<steps;i++){
      const t=100*i/steps;
      const [x,y]=[[t,0],[100,t],[100-t,100],[0,100-t]][side];
      rim.push({x,y,stops:[0,random(.21,.37),random(.5,.71),1]});
    }
  }
  const bend=iceMesh(width,height);
  const lines=cracks.map(([a,b])=>bend(a,b));
  const pieces=shards.map(({points})=>points.flatMap((p,i)=>bend(p,points[(i+1)%points.length]).slice(0,-1)));
  const strokes=[lines.slice(0,6),lines.slice(6)];
  return {center,strokes,pieces,rim};
}
function syncCracks(card,pending){
  const existing=card.querySelector('.ice-cracks');
  if(!pending?.shatter || reducedMotion.matches){existing?.remove();return;}
  if(existing)return;
  pending.fracture??=iceFracture(card);
  const {strokes,rim}=pending.fracture;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.classList.add('ice-cracks');
  svg.setAttribute('aria-hidden','true');
  svg.setAttribute('viewBox','0 0 100 100');
  svg.setAttribute('preserveAspectRatio','none');
  card.append(svg);
  const fracture=pending.fracture;
  requestAnimationFrame(()=>{
    if(card.isConnected && card.contains(svg))prepareIceTexture(card,fracture);
  });
  for(const lines of strokes){
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',lines.map(points=>'M'+points.join('L')).join(''));
    svg.append(path);
  }
  const fromEdges=stage=>{
    const hole=rim.map(({x,y,stops})=>{
      const t=stops[stage];
      return `${x+(50-x)*t}% ${y+(50-y)*t}%`;
    });
    return `polygon(evenodd,0% 0%,100% 0%,100% 100%,0% 100%,0% 0%,${hole.join(',')},${hole[0]})`;
  };
  // Shorter holds keep all three bursts inside the one-second timer too.
  const step=75,pause=pending.duration===1000?230:420;
  const duration=3*step+2*pause+30;
  const timing={duration,delay:pending.duration-duration,fill:'both'};
  const frames=[{clipPath:fromEdges(0),offset:0,easing:'ease-out'}];
  for(let stage=1;stage<=3;stage++){
    const clipPath=fromEdges(stage);
    const end=stage*step+(stage-1)*pause;
    frames.push({clipPath,offset:end/duration},
      {clipPath,offset:stage===3?1:(end+pause)/duration,easing:'ease-out'});
  }
  svg.animate(frames,timing).startTime=pending.startedAt;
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
    const filling=Boolean(pending?.fill);
    let removeCopies;
    if(card.matches('.fill-mode.completion-pending')!==filling){
      // Rebuilt cards should start fully filled without replaying the transition.
      if(card.classList.contains('fill-mode') && !reducedMotion.matches)removeCopies=alignCompletionWipe(card);
      card.querySelector('.deadline-due').setAttribute('aria-hidden',String(filling));
      card.querySelector('.completion-message').setAttribute('aria-hidden',String(!filling));
    }
    card.classList.toggle('fill-mode',pending?.fill ?? (animationSelect.value==='fill'));
    card.classList.toggle('completion-pending',Boolean(pending));
    syncCracks(card,pending);
    if(removeCopies){
      const wipe=card.getAnimations().find(animation=>animation.transitionProperty==='--completion-progress');
      if(wipe)wipe.finished.then(removeCopies,removeCopies);
      else removeCopies();
    }
    const button=card.querySelector('.complete');
    syncCheckmark(button,Boolean(pending),pending);
    const saving=savingChecks.has(task.id);
    button.disabled=isWaiting(task) || saving || Boolean(pending?.saving);
    const itemsById=new Map(items.map(item=>[item.id,item]));
    card.querySelectorAll('.subtask-check').forEach(check=>{
      const item=itemsById.get(check.closest('[data-child]').dataset.child);
      const done=Boolean(pending) || item.done;
      const canCancel=pending?.subtaskId===item.id && !pending.saving;
      check.disabled=isWaiting(task) || saving || (Boolean(pending) && !canCancel);
      check.closest('.subtask-row').classList.toggle('done',done);
      syncCheckmark(check.firstElementChild,done,canCancel?pending:null);
      check.setAttribute('aria-pressed',String(done));
      check.setAttribute('aria-label',canCancel?'Отменить завершение задачи':`${done?'Снять отметку':'Выполнить подзадачу'}: ${item.title}`);
    });
    button.setAttribute('aria-label',pending?'Отменить завершение задачи':`Завершить: ${task.title}`);
    card.querySelectorAll('.menu-popup button').forEach(item=>item.disabled=saving || Boolean(pending?.saving));
  });
}
function cancelCompletion(id){
  const pending=pendingCompletions.get(id);if(!pending || pending.saving)return;
  clearTimeout(pending.timer);pendingCompletions.delete(id);syncCompletions();
}
// Rasterize the card once during the countdown instead of moving a large DOM
// tree for every fragment. Keep the viewport width for the responsive rules.
function prepareIceTexture(card,fracture){
  const width=card.offsetWidth,height=card.offsetHeight;
  const sheet=document.querySelector('link[rel=stylesheet]')?.sheet;
  if(!sheet || !width || !height || height>8192)return;
  const source=document.createElementNS('http://www.w3.org/2000/svg','svg');
  source.setAttribute('width',Math.max(innerWidth,width));
  source.setAttribute('height',height);
  source.setAttribute('data-theme',document.documentElement.dataset.theme);
  const object=document.createElementNS(source.namespaceURI,'foreignObject');
  object.setAttribute('width',width);
  object.setAttribute('height',height);
  const style=document.createElement('style');
  try{style.textContent=Array.from(sheet.cssRules,rule=>rule.cssText).join('\n');}
  catch{return;} // Fall back to the card colour if the stylesheet isn't readable.
  const host=document.createElement('div');
  host.className=card.closest('.tiles')?'task-shards tiles':'task-shards';
  host.style.cssText='position:relative;width:100%;height:100%';
  const copy=card.cloneNode(true);
  copy.querySelectorAll('.menu-popup,.completion-copy,.completion-timer circle,.ice-cracks').forEach(el=>el.remove());
  const scroll=card.querySelector('.subtask-panel ul')?.scrollTop;
  if(scroll)copy.querySelector('.subtask-panel ul').style.transform='translateY(-'+scroll+'px)';
  host.append(copy);
  object.append(style,host);
  source.append(object);
  const image=new Image();
  image.onload=()=>{
    const texture=document.createElement('canvas');
    texture.width=width;texture.height=height;
    texture.getContext('2d',{willReadFrequently:true}).drawImage(image,0,0);
    fracture.texture=texture;
  };
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(source));
}
function shardColors(card){
  const style=getComputedStyle(card);
  const face=card.classList.contains('fill-mode')?style.getPropertyValue('--completion-green').trim():style.backgroundColor;
  const mix=(color,percent)=>`color-mix(in srgb, ${face}, ${color} ${percent}%)`;
  return {face,light:mix('black',7),mid:mix('black',13),shadow:mix('black',20),deep:mix('black',26),
    reflection:mix('white',30),highlight:mix('white',65)};
}
// Draw a solid prism from the projected front and rear outlines of each shard.
function drawIce(ctx,polygon,matrix,width,height,thickness,px,py,texture,colors){
  const m=matrix,cx=width/2,cy=height/2;
  const project=(x,y,z)=>{
    const scale=900/(900-m.m13*x-m.m23*y-m.m33*z-m.m43);
    return [cx+(m.m11*x+m.m21*y+m.m31*z+m.m41-cx)*scale,
            cy+(m.m12*x+m.m22*y+m.m32*z+m.m42-cy)*scale];
  };
  const top=polygon.map(([x,y])=>project(x,y,0));
  const bottom=polygon.map(([x,y])=>project(x,y,-thickness));
  // The mapped winding reverses when the textured face turns away.
  const facing=m.m31*(cx-m.m41)+m.m32*(cy-m.m42)+m.m33*(900-m.m43);
  const outline=facing<0?bottom:top;
  ctx.beginPath();
  for(const [u,v] of outline)ctx.lineTo(u,v);
  ctx.closePath();
  if(facing<0){
    const [x,y]=bottom[0];
    const frost=ctx.createLinearGradient(x-20,y-25,x+36,y+42);
    frost.addColorStop(0,colors.light);
    frost.addColorStop(.4,colors.mid);
    frost.addColorStop(.48,colors.reflection);
    frost.addColorStop(1,colors.shadow);
    ctx.fillStyle=frost;
    ctx.fill();
  }else if(texture){
    // Sample the projected axes at the centre of this small face.
    const [x,y]=project(px,py,0),[u,v]=project(px+1,py,0),[s,t]=project(px,py+1,0);
    ctx.save();
    ctx.clip();
    ctx.transform(u-x,v-y,s-x,t-y,x,y);
    ctx.drawImage(texture,-px,-py,width,height);
    ctx.restore();
  }else{ctx.fillStyle=colors.face;ctx.fill();}
  const highlights=new Path2D();
  for(let i=0;i<top.length;i++){
    const j=(i+1)%top.length;
    const [x,y]=top[i],[u,v]=top[j],[bx,by]=bottom[i];
    const dx=u-x,dy=v-y;
    if(dx*(by-y)-dy*(bx-x)>=0)continue;
    const length=Math.hypot(dx,dy);
    const glint=(dx-dy)/length;
    const side=ctx.createLinearGradient(x,y,bx,by);
    side.addColorStop(0,colors.highlight);
    side.addColorStop(.19,glint>.2?colors.light:colors.mid);
    side.addColorStop(.87,glint>.9?colors.mid:glint>-.6?colors.shadow:colors.deep);
    side.addColorStop(1,colors.reflection);
    ctx.fillStyle=side;
    // Overlap adjacent facets by a fraction of a pixel to hide antialiasing gaps.
    const ox=.45*dx/length,oy=.45*dy/length;
    ctx.beginPath();
    ctx.moveTo(x-ox,y-oy);ctx.lineTo(u+ox,v+oy);
    ctx.lineTo(bottom[j][0]+ox,bottom[j][1]+oy);ctx.lineTo(bx-ox,by-oy);ctx.closePath();
    ctx.fill();
    highlights.moveTo(x,y);highlights.lineTo(u,v);
  }
  ctx.lineWidth=1.25;ctx.strokeStyle=colors.highlight;ctx.stroke(highlights);
}
function scatterShards(card,rect,{center,pieces,texture}){
  const grid=$('#tasks');
  const bounds=grid.getBoundingClientRect();
  if(rect.bottom<=Math.max(0,bounds.top) || rect.top>=Math.min(innerHeight,bounds.bottom))return;
  const canvas=document.createElement('canvas');
  canvas.className='task-shards';
  canvas.setAttribute('aria-hidden','true');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx)return;
  const {width,height}=rect;
  const ratio=Math.min(2,devicePixelRatio);
  const left=Math.max(-rect.left,-width),top=Math.max(-rect.top,-height-120);
  const w=Math.min(innerWidth-rect.left,width*2)-left,h=Math.min(innerHeight-rect.top,height*2+120)-top;
  canvas.width=Math.ceil(w*ratio);canvas.height=Math.ceil(h*ratio);
  Object.assign(canvas.style,{left:rect.left+left+'px',top:rect.top+top+'px',width:w+'px',height:h+'px'});
  ctx.scale(ratio,ratio);
  ctx.translate(-left,-top);
  const colors=shardColors(card);
  const visibleFraction=.6;
  const thickness=Math.min(16,Math.max(9,Math.min(width,height)*.11));
  const flights=pieces.map(points=>{
    const polygon=points.map(([x,y])=>[x*width/100,y*height/100]);
    const x=points.reduce((sum,p)=>sum+p[0],0)/points.length;
    const y=points.reduce((sum,p)=>sum+p[1],0)/points.length;
    const px=x*width/100,py=y*height/100;
    const side=Math.min(1,Math.max(0,(Math.abs(x-center[0])-15)/30));
    const speed=1-.65*side;
    const drift=()=>Math.random()*36-18;
    const dx=x-center[0]+drift(),dy=y-center[1]+drift();
    const depth=610+Math.random()*120;
    const tiltX=drift()*4,tiltY=drift()*4,spin=drift()*2;
    const roll=Math.random()<.35?(Math.random()<.5?-1:1)*(270+Math.random()*120):0;
    const duration=(850+Math.random()*400)*visibleFraction;
    return {velocity:depth*speed/duration,draw(elapsed){
      const progress=Math.min(1,elapsed/duration);
      if(progress===1)return;
      const t=progress*visibleFraction*speed;
      const matrix=new DOMMatrix()
        .translateSelf(px+dx*t,py+dy*t,depth*t-thickness/2)
        .rotateAxisAngleSelf(1,0,0,tiltX*t).rotateAxisAngleSelf(0,1,0,tiltY*t)
        .rotateAxisAngleSelf(0,0,1,spin*t).rotateAxisAngleSelf(px-width/2,py-height/2,0,roll*progress)
        .translateSelf(-px,-py,thickness/2);
      ctx.globalAlpha=Math.min(1,(1-progress)/.72);
      drawIce(ctx,polygon,matrix,width,height,thickness,px,py,texture,colors);
    }};
  });
  flights.sort((a,b)=>a.velocity-b.velocity);
  document.body.append(canvas);
  let start;
  function frame(now){
    start??=now;
    const elapsed=now-start;
    if(elapsed>=1250*visibleFraction || reducedMotion.matches){canvas.remove();return;}
    ctx.clearRect(left,top,w,h);
    for(const flight of flights)flight.draw(elapsed);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
function scatterTask(id,kind='complete'){
  const card=taskCard(id);if(!card)return;
  if(reducedMotion.matches)return;
  const rect=card.getBoundingClientRect();
  const fracture=kind==='complete' && pendingCompletions.get(id)?.fracture;
  if(fracture)return scatterShards(card,rect,fracture);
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
  const pending={saving:false,timer:null,subtaskId,fill:animationSelect.value==='fill',
    shatter:breakupSelect.value==='shards',
    startedAt:performance.now(),duration:completionSeconds*1000};
  if(pending.fill && taskCard(task.id)?.contains(tipOwner))hideTaskTip();
  pendingCompletions.set(task.id,pending);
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
  },pending.duration);
  syncCompletions();
}
const notice=$('#toast');
let noticeTimer,clockFrame,undoAction,undoDeadline,undoDuration;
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
  if(action){
    undoDuration=undoSeconds*1000;
    undoDeadline=performance.now()+undoDuration;
    updateClock();
  }
  noticeTimer=setTimeout(closeToast,action?undoDuration:4000);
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
function navButton(status){
  const count=data.tasks.filter(t=>matchesView(t,status)).length;
  const icon=`<svg class="nav-icon" viewBox="0 0 24 24" aria-hidden="true">${navIcons[status]}</svg>`;
  return `<button class="nav-item ${view===status?'active':''}" aria-pressed="${view===status}" data-view="${status}">${icon}${viewNames[status]}<span class="count">${count}</span></button>`;
}
function taskDateLabel(date,time,prefix=''){
  const first=prefix+(time?'['+time+'] ':'')+dayMonthFormat.format(date);
  const second=date.getFullYear()+' г., '+weekdayFormat.format(date).toLocaleUpperCase('ru-RU');
  return time?`<span>${first}</span> <span>${second}</span>`:`${first} ${second}`;
}
function deadlineDate(due,time){
  if(!due)return '';
  const label=taskDateLabel(new Date(due+'T12:00:00'),time,'до ');
  return `<time datetime="${due}${time?'T'+time:''}">${label}</time>`;
}
function repeatBadge(repeat){
  if(!repeat)return '';
  const unit={days:'дн.',weeks:'нед.',months:'мес.'}[repeat.unit];
  const interval=repeat.every+' '+unit;
  const full=repeat.every===1?{days:'Каждый день',weeks:'Каждую неделю',months:'Каждый месяц'}[repeat.unit]:'Каждые '+interval;
  return '<span class="repeat-badge" title="'+full+'">&nbsp;↻ '+interval+'</span>';
}
function deadlineBlock(task,caption,label,now){
  const {due}=task;
  const time=task.dueTime && task.dueTime!=='24:00'?task.dueTime:'';
  const date=deadlineDate(due,time);
  const details=date?'<div class="deadline-details">'+date+'</div>':'';
  if(task.status!=='active'){
    const status=task.status==='completed'?'Завершена':'Отменена';
    const closedAt=new Date(task.closedAt);
    const stamp=task.closedAt && Number.isFinite(closedAt.getTime())
      ? `<time datetime="${closedAt.toISOString()}">${taskDateLabel(closedAt,clockFormat.format(closedAt))}</time>`:'';
    return `<div class="deadline"><div class="deadline-due">
      <div class="deadline-summary"><strong>${status}</strong>${stamp}</div>
      ${details}
    </div></div>`;
  }
  const start=activationAt(task);
  const waiting=start>now;
  const end=due && due>=dateKey(now)?' data-end="'+dueAt(task)+'"':'';
  const value=waiting?'<small>'+label+'</small>':'<strong>'+label+'</strong>';
  return '<div class="deadline">'+
    (waiting?'<div class="deadline-activation" aria-live="off" data-end="'+start+'"><small>Активна через</small> <strong></strong></div>':'')+
    '<div class="deadline-due">'+
      '<div class="deadline-summary" aria-live="off"'+end+'><small>'+caption+'</small> '+value+'</div>'+
      details+
    '</div><span class="completion-message" aria-hidden="true">Выполнено!</span></div>';
}
let deadlineTimer, nextRefresh, visibleDeadlines=[];
function displayRemaining(ms){
  return ms<600000?Math.ceil(ms/1000)*1000:ms;
}
function refreshDeadlines(){
  clearTimeout(deadlineTimer);
  const now=Date.now();
  if(now>=nextRefresh){render();return;}
  let interval=60000;
  for(const item of visibleDeadlines){
    const {captionNode,labelNode,card,end}=item;
    const remaining=end-now;
    if(item.urgency){
      const urgency=deadlineUrgency(remaining);
      if(urgency!==item.urgency){
        card.classList.replace(item.urgency,urgency);
        item.urgency=urgency;
      }
    }
    // At an exact minute show the whole unit, then tick once into the next minute.
    if(remaining>0 && (remaining<=600000 || remaining%60000===0))interval=1000;
    const {caption,label}=countdown(displayRemaining(remaining));
    if(captionNode && captionNode.textContent!==caption)captionNode.textContent=caption;
    if(labelNode.textContent!==label)labelNode.textContent=label;
  }
  // Deadlines and activations fall on whole minutes. Keep open menus and focus intact.
  deadlineTimer=setTimeout(refreshDeadlines,interval-now%interval);
}
function render(animate=false){
  closeTaskMenu(tagMenu);
  const today=new Date();
  nextRefresh=new Date(today).setHours(24,0,0,0);
  for(const task of data.tasks){
    const start=activationAt(task);
    if(start>today && start<nextRefresh)nextRefresh=start;
  }
  $('#current-date').dateTime=dateKey(today);
  const dateText=today.toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
  const weekday=today.toLocaleDateString('ru-RU',{weekday:'long'});
  $('#current-date').innerHTML=`<span class="current-date-value">${escape(dateText)}</span><span class="current-date-weekday">${escape(weekday.charAt(0).toLocaleUpperCase('ru-RU')+weekday.slice(1))}</span>`;
  const previous=animate?new Map([...document.querySelectorAll('#tasks .task')].map(card=>[card.dataset.id,card.getBoundingClientRect()])):null;
  const tagIds=new Set(data.tags.map(tag=>tag.id));
  for(const {selectedTags,excludedTags} of Object.values(viewFilters)){
    for(const filter of [selectedTags,excludedTags]){
      for(const id of filter)if(!tagIds.has(id))filter.delete(id);
    }
  }
  const {selectedTags,excludedTags}=viewFilters[view];
  $('#navigation').innerHTML=['active','undated','waiting'].map(navButton).join('');
  $('#archive-navigation').innerHTML=['completed','cancelled'].map(navButton).join('');
  const viewTasks=data.tasks.filter(task=>matchesView(task,view));
  const tagCounts=new Map();
  for(const task of viewTasks){
    const subtasks=task.status==='active'?task.subtasks?.filter(item=>!item.done):task.subtasks;
    if(task.subtasks?.length && !subtasks.length)continue;
    for(const id of taskTagIds({...task,subtasks})){
      tagCounts.set(id,(tagCounts.get(id)??0)+1);
    }
  }
  $('#tag-navigation').innerHTML=data.tags.map(tag=>{
    const included=selectedTags.has(tag.id),excluded=excludedTags.has(tag.id);
    const count=tagCounts.get(tag.id)??0;
    const hint=excluded?'Клик — снять исключение':'Alt + клик — исключить тег';
    return `<button class="nav-item ${excluded?'excluded':included?'active':''}" aria-pressed="${included||excluded}" title="${hint}" data-tag="${tag.id}"><span class="dot" style="--dot:${tag.color}"></span><span class="tag-name">${excluded?'[-] ':included?'[+] ':''}${escape(tag.name)}</span><span class="count">${count}</span></button>`;
  }).join('');
  const required=[...selectedTags];
  const query=$('#search').value.trim().toLocaleLowerCase('ru');
  let tasks=viewTasks
    .map(t=>filterTaskByTags(t,required,excludedTags))
    .filter(Boolean);
  if(query)tasks=tasks.filter(t=>{
    const tags=taskTagIds(t);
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
      default:order=(a.due||'9999-99-99').localeCompare(b.due||'9999-99-99') ||
        (a.dueTime??'24:00').localeCompare(b.dueTime??'24:00');
    }
    return descending?-order:order;
  });
  const includedNames=data.tags.filter(tag=>selectedTags.has(tag.id)).map(tag=>'[+] '+tag.name);
  const excludedNames=data.tags.filter(tag=>excludedTags.has(tag.id)).map(tag=>'[-] '+tag.name);
  $('#page-title').textContent=[viewNames[view],...includedNames,...excludedNames].join(' ');
  $('#total').textContent=tasks.length;
  let previousMonday=null;
  hideTaskTip();
  stopViewTransition($('#tasks'));
  tileRowObserver.disconnect();
  $('#tasks').innerHTML=tasks.length?tasks.map(task=>{
    const monday=sortBy==='due' && task.due?weekMonday(task.due):null;
    const divider=monday && previousMonday && monday.getTime()!==previousMonday.getTime()?weekDivider(monday):'';
    previousMonday=monday;
    const d=task.due?days(task.due):null;
    const state=task.status!=='active'?'closed':isWaiting(task,today)?'waiting':d!==null&&d<0?'urgent':d!==null&&d<7?'soon':'';
    // refreshDeadlines fills in active deadlines from the exact timestamp.
    let caption='',label=d===null?'Без срока':'';
    if(d===-1){
      caption='Просрочено';
      label='Вчера';
    }else if(d<0){
      caption='Просрочено на';
      label=-d+' '+dayUnit(-d);
    }
    return divider+`<article class="task ${state}" data-id="${task.id}"><button class="complete" data-action="complete" ${task.status!=='active'?'disabled':''} aria-label="Завершить: ${escape(task.title)}">${task.status==='completed'?'✓':task.status==='cancelled'?'−':''}</button><div class="task-content"><h3>${escape(task.title)}${repeatBadge(task.repeat)}</h3>${task.tags.length?`<div class="task-tags">${tagPills(task.tags)}</div>`:''}${taskDescription(task)}</div>${deadlineBlock(task,caption,label,today)}<details class="task-menu"><summary aria-label="Действия над задачей">⋮</summary><div class="menu-popup">${task.status==='active'?'<button data-action="edit"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 12-12 4 4L8 20H4v-4Z M14 6l4 4"/></svg><span>Изменить</span></button><button data-action="copy"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h4"/></svg><span>Копировать</span></button><button class="danger" data-action="cancel"><svg class="task-action-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="m7 17 10-10"/></svg><span>Отменить задачу</span></button>':`<button data-action="restore">${task.status==='cancelled'?'Восстановить задачу':'Отменить выполнение'}</button><button class="danger" data-action="delete">Удалить</button>`}</div></details>${subtaskList(task)}</article>`;
  }).join(''):`<div class="empty"><h2>${query?'Ничего не найдено':view==='active'?'Нет активных задач':'Нет задач'}</h2><p>${query?'Попробуйте другое название, описание или тег.':view==='active'?'':''}</p>${view==='active'&&!query?'<button class="primary" id="empty-create">＋ Создать задачу</button>':''}</div>`;

  visibleDeadlines=Array.from($('#tasks').querySelectorAll('.deadline [data-end]'),summary=>{
    const card=summary.closest('.task');
    return {
      card,end:Number(summary.dataset.end),urgency:card.classList.contains('soon')?'soon':null,
      captionNode:summary.classList.contains('deadline-activation')?null:summary.firstElementChild,
      labelNode:summary.lastElementChild
    };
  });
  refreshDeadlines();
  observeDescriptions();
  observeTileRows();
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
  const dated=completed.filter(t=>t.due);const onTime=dated.filter(completedOnTime).length;const percent=dated.length?Math.round(onTime/dated.length*100):0;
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
  [fields.dueHour.value,fields.dueMinute.value]=(task?.dueTime??'24:00').split(':');
  fields.activeBeforeDays.value=task?.activeBeforeDays??'';
  fields.repeat.value=task?.repeat?(task.repeat.every===1?task.repeat.unit:'custom'):'none';
  fields.every.value=task?.repeat?.every||2;
  fields.unit.value=task?.repeat?.unit||'days';
  draftSubtasks=structuredClone(task?.subtasks??[]);
  renderDrafts(task?.tags || [...viewFilters[view].selectedTags]);
  updateCounters('task');
  syncDurationFromDate();
  syncDueTime();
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
  const targetDay=dayNumber(dateKey())+count;
  if(!Number.isInteger(count) || targetDay<dayNumber('1900-01-01') || targetDay>dayNumber('9999-12-31')){
    fields.due.value='';input.setCustomValidity('Введите целое число дней с датой от 01.01.1900 до 31.12.9999');return;
  }
  fields.due.value=new Date(targetDay*86400000).toISOString().slice(0,10);
}
const deadlineFields=$('#task-form').elements;
function positionCursorTip(tip,x,y){
  const width=tip.offsetWidth,height=tip.offsetHeight;
  const left=x+width+22<=innerWidth?x+14:x-width-14;
  const top=y+height+26<=innerHeight?y+18:y-height-10;
  tip.style.left=Math.max(8,Math.min(left,innerWidth-width-8))+'px';
  tip.style.top=Math.max(8,top)+'px';
}
function setupDayTip(field){
  const tip=field.querySelector('.day-tip');
  let timer,x,y;
  function hide(){
    clearTimeout(timer);
    if(tip.matches(':popover-open'))tip.hidePopover();
  }
  field.addEventListener('pointerenter',event=>{
    if(event.pointerType==='touch' || event.buttons)return;
    x=event.clientX;y=event.clientY;
    timer=setTimeout(()=>{
      if(!field.matches(':hover') || !$('#task-dialog').open)return;
      tip.showPopover();
      positionCursorTip(tip,x,y);
    },300);
  });
  field.addEventListener('pointermove',event=>{
    x=event.clientX;y=event.clientY;
    if(tip.matches(':popover-open'))positionCursorTip(tip,x,y);
  });
  field.addEventListener('pointerleave',hide);
  field.addEventListener('pointerdown',hide);
  $('.task-form-body').addEventListener('scroll',hide);
  $('#task-dialog').addEventListener('keydown',hide);
  $('#task-dialog').addEventListener('close',hide);
  window.addEventListener('resize',hide);
}
const dayControls=Array.from(document.querySelectorAll('.day-control'),control=>{
  setupDayTip(control.closest('.day-field'));
  const input=control.querySelector('input'),clear=control.querySelector('.day-clear');
  const up=control.querySelector('.day-up'),down=control.querySelector('.day-down');
  const notify=()=>input.dispatchEvent(new Event('input',{bubbles:true}));
  input.addEventListener('focus',()=>input.select());
  input.addEventListener('click',()=>input.select());
  up.onclick=()=>{input.stepUp();notify();};
  down.onclick=()=>{input.stepDown();notify();};
  clear.onclick=()=>{
    input.value='';
    input.focus({preventScroll:true});
    notify();
  };
  return {input,clear,down};
});
function bindPickerPosition(popup,anchor){
  function position(){
    if(!popup.matches(':popover-open'))return;
    const rect=anchor.getBoundingClientRect();
    const {offsetWidth:width,offsetHeight:height}=popup;
    const {clientWidth,clientHeight}=document.documentElement;
    const below=clientHeight-rect.bottom;
    const top=below>=height+12 || below>=rect.top?rect.bottom+6:rect.top-height-6;
    const left=width+48>clientWidth?(clientWidth-width)/2:rect.left;
    popup.style.left=Math.max(6,Math.min(left,clientWidth-width-6))+'px';
    popup.style.top=Math.max(6,Math.min(top,clientHeight-height-6))+'px';
  }
  window.addEventListener('resize',position);
  $('.task-form-body').addEventListener('scroll',position);
  return position;
}

function setupTimeGrid(trigger,values,columns){
  const grid=document.getElementById(trigger.getAttribute('popovertarget'));
  grid.style.setProperty('--columns',columns);
  const tiles=values.map((value,index)=>{
    const tile=document.createElement('button');
    tile.type='button';
    tile.tabIndex=-1;
    tile.textContent=tile.value=String(value).padStart(2,'0');
    tile.onclick=()=>{
      trigger.value=tile.value;
      syncDueTime();
      grid.hidePopover();
      trigger.focus({preventScroll:true});
    };
    tile.onkeydown=event=>{
      if(event.key==='Tab'){grid.hidePopover();return;}
      const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[event.key];
      if(!step)return;
      event.preventDefault();
      tiles[index+step]?.focus();
    };
    return tile;
  });
  grid.append(...tiles);
  const position=bindPickerPosition(grid,trigger);
  grid.addEventListener('toggle',event=>{
    if(event.newState!=='open')return;
    position();
    for(const tile of tiles)tile.setAttribute('aria-pressed',String(tile.value===trigger.value));
    // Older tasks can have minutes between the new five-minute choices.
    const selected=tiles.find(tile=>tile.value===trigger.value);
    (selected??tiles[0]).focus({preventScroll:true});
  });
}
setupTimeGrid(deadlineFields.dueHour,Array.from({length:25},(_,i)=>24-i),5);
setupTimeGrid(deadlineFields.dueMinute,Array.from({length:12},(_,i)=>i*5),4);

function setupCalendar(input){
  const popup=$('#due-calendar'),trigger=$('#open-calendar');
  const period=$('#calendar-period'),prev=$('#calendar-prev'),next=$('#calendar-next');
  const dates=$('#calendar-dates'),position=bindPickerPosition(popup,input);
  const dayCount=$('#calendar-days');
  const view=dates.parentElement;
  const months=Array.from({length:12},(_,i)=>{
    const name=new Date(2000,i,1).toLocaleDateString('ru-RU',{month:'long'});
    return name[0].toUpperCase()+name.slice(1);
  });
  const fullDate=new Intl.DateTimeFormat('ru-RU',{dateStyle:'full'});
  const minYear=Number(input.min.slice(0,4)),maxYear=Number(input.max.slice(0,4));
  const firstMonday=weekMonday(input.min),lastMonday=weekMonday(input.max.slice(0,7)+'-01');
  const visibleWeeks=6,bufferWeeks=18,lastWeek=weeksBetween(firstMonday,lastMonday);
  let cursor,choosingMonth,gridStart,topWeek,recenterTimer,coveredMonth;
  let scrollGoal=null,scrollFrame;

  function shiftDays(date,days){
    const result=new Date(date);
    result.setDate(result.getDate()+days);
    return result;
  }
  function weeksBetween(a,b){
    return (dayNumber(dateKey(b))-dayNumber(dateKey(a)))/7;
  }

  function choose(key){
    popup.hidePopover();
    input.value=key;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    trigger.focus({preventScroll:true});
  }
  function moveMonth(delta,focus){
    // Repeated clicks advance from the requested month, even partway through a scroll.
    const base=scrollGoal?.date??cursor;
    const target=new Date(base.getFullYear(),base.getMonth()+delta,1,12);
    const lastDay=new Date(target.getFullYear(),target.getMonth()+1,0).getDate();
    target.setDate(Math.min(base.getDate(),lastDay));
    if(target.getFullYear()<minYear || target.getFullYear()>maxYear)return;
    if(!choosingMonth && !view.classList.contains('months') && Math.abs(delta)===1 && !reducedMotion.matches){
      scrollToMonth(target,focus);
      return;
    }
    cursor=target;
    renderCalendar(focus,Math.sign(delta));
  }
  function scrollToMonth(target,focus){
    const monday=weekMonday(dateKey(target).slice(0,7)+'-01');
    scrollToWeek(weeksBetween(firstMonday,monday),target,focus);
  }
  function setActiveDay(day,focus,preventScroll=true){
    const changed=cursor.getMonth()!==day.getMonth() || cursor.getFullYear()!==day.getFullYear();
    const direction=Math.sign(day-cursor);
    cursor=day;
    const cell=dates.querySelector('[data-date="'+dateKey(day)+'"]');
    if(!cell){renderCalendar(focus);return false;}
    dates.querySelector('[tabindex="0"]').tabIndex=-1;
    cell.tabIndex=0;
    if(focus)cell.focus({preventScroll});
    if(changed){
      updateHeader();
      markActiveMonth();
      if(scrollGoal?.date && !reducedMotion.matches)animatePeriod(direction);
    }
    return true;
  }
  function updateHeader(){
    const year=cursor.getFullYear(),month=cursor.getMonth();
    period.textContent=choosingMonth?String(year):months[month]+' '+year;
    period.title=choosingMonth?'Вернуться к дням':'Выбрать месяц';
    prev.setAttribute('aria-label',choosingMonth?'Предыдущий год':'Предыдущий месяц');
    next.setAttribute('aria-label',choosingMonth?'Следующий год':'Следующий месяц');
    prev.disabled=year===minYear && (choosingMonth || month===0);
    next.disabled=year===maxYear && (choosingMonth || month===11);
  }
  function renderMonths(){
    const year=cursor.getFullYear(),month=cursor.getMonth();
    const cells=months.map((name,i)=>{
      const cell=document.createElement('button');
      cell.type='button';
      cell.textContent=name;
      cell.tabIndex=i===month?0:-1;
      cell.setAttribute('aria-pressed',String(input.value.startsWith(year+'-'+String(i+1).padStart(2,'0')+'-')));
      cell.onclick=()=>{choosingMonth=false;moveMonth(i-month,true);};
      return cell;
    });
    dates.replaceChildren(...cells);
  }
  function markActiveMonth(){
    const month=dateKey(cursor).slice(0,7);
    for(const cell of dates.children){
      cell.classList.toggle('other-month',!cell.dataset.date.startsWith(month));
    }
  }
  function showDayCount(key=input.value){
    const count=key?days(key):null;
    dayCount.value=key?`${count} ${dayUnit(Math.abs(count))}`:'—';
    dayCount.classList.toggle('preview',key!==input.value);
  }
  dates.addEventListener('pointerover',event=>{
    if(event.pointerType==='touch')return;
    const cell=event.target.closest('button[data-date]');
    showDayCount(cell && !cell.disabled?cell.dataset.date:input.value);
  });
  dates.addEventListener('pointerleave',()=>showDayCount());
  function weekHeight(){
    // The popover scales on entry. Use layout units, independent of that transform.
    const style=getComputedStyle(dates);
    return (parseFloat(style.height)+parseFloat(style.rowGap))/visibleWeeks;
  }
  // Keep a few months on either side of the visible weeks for wheel and touch scrolling.
  function renderWeeks(monday,offset=0){
    const today=dateKey(),focusedDay=dateKey(cursor);
    const due=input.value;
    const [rangeStart,rangeEnd]=due<today?[due,today]:[today,due];
    gridStart=new Date(Math.max(firstMonday,shiftDays(monday,-7*bufferWeeks)));
    const last=new Date(Math.min(lastMonday,shiftDays(monday,7*bufferWeeks)));
    topWeek=weeksBetween(gridStart,monday);
    const count=(weeksBetween(gridStart,last)+visibleWeeks)*7;
    const cells=Array.from({length:count},(_,i)=>{
      const day=shiftDays(gridStart,i),key=dateKey(day);
      const cell=document.createElement('button');
      cell.type='button';
      cell.dataset.date=key;
      cell.textContent=day.getDate();
      cell.disabled=day.getFullYear()>maxYear;
      cell.tabIndex=key===focusedDay?0:-1;
      cell.setAttribute('aria-label',fullDate.format(day));
      cell.setAttribute('aria-pressed',String(key===due));
      if(key===today)cell.setAttribute('aria-current','date');
      if(due && due!==today && key>=rangeStart && key<=rangeEnd && !cell.disabled){
        cell.dataset.range=key===rangeStart?'start':key===rangeEnd?'end':'inside';
      }
      cell.onclick=()=>choose(key);
      return cell;
    });
    dates.replaceChildren(...cells);
    markActiveMonth();
    dates.scrollTop=topWeek*weekHeight()+offset;
  }
  function stopScroll(){
    cancelAnimationFrame(scrollFrame);
    scrollGoal=null;
    dates.classList.remove('auto-scrolling');
  }
  function scrollToWeek(target,date=null,focus=false){
    clearTimeout(recenterTimer);
    cancelAnimationFrame(scrollFrame);
    const height=weekHeight();
    const start=weeksBetween(firstMonday,gridStart)+dates.scrollTop/height;
    const end=Math.max(0,Math.min(lastWeek,target));
    const distance=end-start;
    const duration=date?320:175;
    // On long trips, skip whole weeks at peak speed so the grid keeps its pixel offset
    // and still decelerates through the weeks immediately around the destination.
    const skip=date && Math.abs(distance)>bufferWeeks
      ? Math.trunc(distance)-Math.sign(distance)*bufferWeeks : 0;
    let rebased=false;
    scrollGoal={week:end,date,focus};
    // Keyboard selection must already point at the destination if Enter is pressed mid-scroll.
    if(focus && !setActiveDay(date,true))return;
    dates.classList.add('auto-scrolling');
    const began=performance.now();
    function tick(now){
      const progress=reducedMotion.matches || Math.abs(distance)*height<1?1:Math.max(0,Math.min(1,(now-began)/duration));
      const eased=date?progress*progress*(3-2*progress):1-(1-progress)**3;
      const week=start+(distance-skip)*eased+(eased>=.5?skip:0);
      if(skip && eased>=.5 && !rebased){
        clearTimeout(recenterTimer);
        const monday=shiftDays(firstMonday,Math.round(week)*7);
        cursor=shiftDays(monday,visibleWeeks*7/2);
        renderWeeks(monday,(week-Math.round(week))*height);
        updateHeader();
        rebased=true;
      }
      dates.scrollTop=(week-weeksBetween(firstMonday,gridStart))*height;
      if(progress<1){scrollFrame=requestAnimationFrame(tick);return;}
      stopScroll();
      if(date && !focus)setActiveDay(date,document.activeElement===$('#calendar-today'));
    }
    tick(began);
  }
  popup.addEventListener('wheel',event=>{
    if(choosingMonth || !gridStart || event.ctrlKey || !event.deltaY)return;
    event.preventDefault();
    const current=scrollGoal?.week??(weeksBetween(firstMonday,gridStart)+Math.round(dates.scrollTop/weekHeight()));
    scrollToWeek(current+Math.sign(event.deltaY));
  },{passive:false});
  dates.addEventListener('pointerdown',stopScroll);
  window.addEventListener('resize',()=>{
    if(choosingMonth || !gridStart || !popup.matches(':popover-open'))return;
    const row=scrollGoal===null?topWeek:scrollGoal.week-weeksBetween(firstMonday,gridStart);
    dates.scrollTop=row*weekHeight();
    stopScroll();
  });

  function animatePeriod(direction){
    period.animate([{opacity:.3,translate:'0 '+direction*10+'px'},{opacity:1,translate:'0 0'}],
      {duration:230,easing:'cubic-bezier(.22,.75,.24,1)'});
  }
  function animateChange(direction,slideTime){
    const switching=view.classList.contains('months')!==choosingMonth;
    const old=view.cloneNode(false);
    old.classList.add('outgoing');
    old.inert=true;
    const copy=dates.cloneNode(false);
    copy.removeAttribute('id');
    const first=view.classList.contains('months')?0:topWeek*7;
    for(const cell of Array.from(dates.children).slice(first,first+visibleWeeks*7)){
      copy.append(cell.cloneNode(true));
    }
    old.append(view.firstElementChild.cloneNode(true),copy);
    view.before(old);
    const timing={duration:switching?290:200,easing:'cubic-bezier(.22,.75,.24,1)'};
    if(switching){
      // Only the month panel moves. The dates underneath stay fully visible and still.
      const panel=choosingMonth?view:old;
      const slide=panel.animate([{transform:'translateY(-100%)'},{transform:'none'}],
        {...timing,id:'month-panel',direction:choosingMonth?'normal':'reverse',fill:choosingMonth?'none':'forwards'});
      if(slideTime!=null)slide.currentTime=timing.duration-slideTime;
      slide.onfinish=slide.oncancel=()=>old.remove();
      return;
    }
    const shift=step=>'translateY('+step*32+'px)';
    const exit=old.animate([{opacity:1,transform:'none'},{opacity:0,transform:shift(-direction)}],timing);
    exit.onfinish=exit.oncancel=()=>old.remove();
    view.animate([{opacity:0,transform:shift(direction)},{opacity:1,transform:'none'}],timing);
    animatePeriod(direction);
  }
  function renderCalendar(focus,direction=null){
    stopScroll();
    clearTimeout(recenterTimer);
    // Reverse a quick second click from the panel's current position.
    const slideTime=popup.querySelector('.calendar-view.months')?.getAnimations()
      .find(animation=>animation.id==='month-panel')?.currentTime;
    popup.querySelector('.outgoing')?.remove();
    for(const animation of view.getAnimations())animation.cancel();
    if(direction!==null && !reducedMotion.matches)animateChange(direction,slideTime);
    view.classList.toggle('months',choosingMonth);
    popup.classList.toggle('choosing-month',choosingMonth);
    updateHeader();
    showDayCount();
    if(choosingMonth)renderMonths();
    else{
      const month=dateKey(cursor).slice(0,7);
      renderWeeks(coveredMonth?.month===month?coveredMonth.monday:weekMonday(month+'-01'));
      coveredMonth=null;
    }
    position();
    if(focus)dates.querySelector('[tabindex="0"]').focus({preventScroll:true});
  }
  dates.addEventListener('scroll',()=>{
    if(choosingMonth || !popup.matches(':popover-open') || !gridStart)return;
    const height=weekHeight();
    const lastRow=dates.childElementCount/7-visibleWeeks;
    const row=Math.min(lastRow,Math.max(0,Math.round(dates.scrollTop/height)));
    clearTimeout(recenterTimer);
    // Keep the same visible dates when shifting the buffer during a long wheel gesture.
    if((row<=bufferWeeks-visibleWeeks && gridStart>firstMonday) ||
       (lastRow-row<=bufferWeeks-visibleWeeks && shiftDays(gridStart,lastRow*7)<lastMonday)){
      recenterTimer=setTimeout(()=>{
        if(!popup.matches(':popover-open'))return;
        const focus=dates.contains(document.activeElement);
        renderWeeks(shiftDays(gridStart,row*7),dates.scrollTop-row*weekHeight());
        if(focus)dates.querySelector('[tabindex="0"]').focus({preventScroll:true});
      },scrollGoal===null?100:0);
    }
    if(row===topWeek)return;
    topWeek=row;
    if(scrollGoal?.focus)return;
    const monday=shiftDays(gridStart,row*7);
    const middle=shiftDays(monday,visibleWeeks*7/2);
    const activeChanged=cursor.getMonth()!==middle.getMonth() || cursor.getFullYear()!==middle.getFullYear();
    if(activeChanged || cursor<monday || cursor>=shiftDays(monday,visibleWeeks*7)){
      setActiveDay(middle,dates.contains(document.activeElement));
    }
  });
  popup.addEventListener('toggle',event=>{
    if(event.newState!=='open'){
      stopScroll();
      clearTimeout(recenterTimer);
      coveredMonth=null;
      return;
    }
    choosingMonth=false;
    cursor=new Date((input.value && input.validity.valid?input.value:dateKey())+'T12:00:00');
    renderCalendar(document.activeElement!==input);
  });
  input.onclick=event=>{
    event.preventDefault();
    if(!popup.matches(':popover-open'))trigger.click();
  };
  input.onkeydown=event=>{
    if(event.key==='ArrowDown' && event.altKey){
      event.preventDefault();
      trigger.focus();
      if(!popup.matches(':popover-open'))trigger.click();
      else renderCalendar(true);
    }
  };
  input.addEventListener('input',()=>{if(popup.matches(':popover-open'))popup.hidePopover();});
  prev.onclick=()=>moveMonth(choosingMonth?-12:-1,false);
  next.onclick=()=>moveMonth(choosingMonth?12:1,false);
  period.onclick=()=>{
    if(!choosingMonth)coveredMonth={month:dateKey(cursor).slice(0,7),monday:shiftDays(gridStart,topWeek*7)};
    choosingMonth=!choosingMonth;
    renderCalendar(true,0);
  };
  $('#calendar-today').onclick=()=>{
    if(choosingMonth){
      choosingMonth=false;
      renderCalendar(false,0);
    }
    scrollToMonth(new Date(dateKey()+'T12:00:00'),false);
  };
  $('#calendar-clear').onclick=()=>choose('');
  dates.onkeydown=event=>{
    const columns=choosingMonth?3:7;
    const step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-columns,ArrowDown:columns}[event.key];
    if(step){
      event.preventDefault();
      if(choosingMonth){moveMonth(step,true);return;}
      const day=new Date(cursor);
      day.setDate(day.getDate()+step);
      if(day.getFullYear()<minYear || day.getFullYear()>maxYear)return;
      if(day.getMonth()!==cursor.getMonth())scrollToMonth(day,true);
      else{
        if(scrollGoal?.focus)scrollGoal.date=day;
        else stopScroll();
        setActiveDay(day,true,Boolean(scrollGoal));
      }
    }else if(event.key==='PageUp' || event.key==='PageDown'){
      event.preventDefault();
      moveMonth((event.key==='PageUp'?-1:1)*(choosingMonth || event.shiftKey?12:1),true);
    }
  };
}
setupCalendar(deadlineFields.due);

function deadlineHintLine(label,timestamp){
  const date=new Date(timestamp);
  const time=date.getHours()+':'+String(date.getMinutes()).padStart(2,'0');
  const weekday=date.toLocaleDateString('ru-RU',{weekday:'long'});
  const day=date.toLocaleDateString('ru-RU',{day:'numeric',month:'short',year:'numeric'});
  const line=document.createElement('div');
  line.textContent=label+' ['+time+'] '+day+', '+weekday[0].toUpperCase()+weekday.slice(1);
  return line;
}
function syncDueTime(){
  const {due,dueHour,dueMinute,activeBeforeDays}=deadlineFields;
  for(const {input,clear,down} of dayControls){
    clear.disabled=!input.value && !input.validity.badInput;
    down.disabled=input.min!=='' && (!input.value || input.valueAsNumber<=Number(input.min));
  }
  dueHour.disabled=!due.value;
  if(dueHour.value==='24')dueMinute.value='00';
  dueMinute.disabled=!due.value || dueHour.value==='24';
  $('#hour-value').textContent=dueHour.value;
  $('#minute-value').textContent=dueMinute.value;
  const hint=$('#deadline-hint');
  if(!due.value || !due.validity.valid){hint.textContent='Бессрочная';return;}
  const task={status:'active',due:due.value,dueTime:dueHour.value+':'+dueMinute.value,
    activeBeforeDays:activeBeforeDays.validity.valid && activeBeforeDays.value?activeBeforeDays.valueAsNumber:null};
  hint.replaceChildren(deadlineHintLine('Задача до',dueAt(task)));
  const start=activationAt(task);
  if(Number.isFinite(start))hint.prepend(deadlineHintLine('Активна с',start));
}
$('.deadline-fields').addEventListener('input',syncDueTime);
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
function tagInUse(id){
  return data.tasks.some(task=>taskTagIds(task).includes(id));
}
function renderManagedTags(){
  $('#managed-tags').innerHTML=data.tags.map(tag=>{
    const used=tagInUse(tag.id);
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
const tagMenu=$('#tag-context-menu');
function openTagMenu(tagId,point){
  tagMenu.dataset.tagId=tagId;
  const remove=tagMenu.querySelector('[data-tag-action="delete"]');
  const used=tagInUse(tagId);
  remove.setAttribute('aria-disabled',String(used));
  remove.title=used?'Сначала уберите тег из всех задач и подзадач.':'';
  openTaskMenu(tagMenu,point);
}
tagMenu.onclick=managedTags.onclick=async event=>{
  const button=event.target.closest('[data-tag-action]');if(!button || tagDrag || tagOrderSaving)return;
  const context=event.currentTarget===tagMenu;
  if(context)closeTaskMenu(tagMenu);
  const report=message=>{
    if(context)toast(message);
    else $('#tags-error').textContent=message;
  };
  if(button.dataset.tagAction==='create'){openTagEditor();return;}
  const tag=data.tags.find(tag=>tag.id===button.closest('[data-tag-id]').dataset.tagId);if(!tag)return;
  $('#tags-error').textContent='';
  if(button.dataset.tagAction==='edit'){openTagEditor(tag);return;}
  if(tagInUse(tag.id)){report('Тег используется в задачах или подзадачах, включая завершённые и отменённые.');return;}
  button.disabled=true;
  try{const token=await api(`/api/tags/${tag.id}`,'DELETE');toast('Тег удалён',token);}
  catch(error){report(error.message);}
  finally{button.disabled=false;}
};
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
function animateResults(grid,previous){
  const bounds=grid.getBoundingClientRect();
  const originX=bounds.left+grid.clientLeft-grid.scrollLeft;
  const originY=bounds.top+grid.clientTop-grid.scrollTop;
  const after=tilePositions(grid);
  const timing={id:'task-result',duration:420,easing:'cubic-bezier(.22,.75,.22,1)'};
  for(const [card,rect] of after){
    const id=card.dataset.id;
    if(!id)continue;
    const old=previous.get(id);
    previous.delete(id);
    if(!old){
      card.animate([{opacity:0,translate:'0 8px'},{opacity:1,translate:'0 0'}],timing);
      continue;
    }
    const dx=old.rect.left-rect.left,dy=old.rect.top-rect.top;
    if(dx || dy || old.opacity!=='1'){
      card.animate([{translate:dx+'px '+dy+'px',opacity:old.opacity},{translate:'0 0',opacity:1}],timing);
    }
  }
  // Reuse removed elements outside the grid flow until their exit finishes.
  for(const {card,rect,opacity} of previous.values()){
    if(rect.bottom<Math.max(0,bounds.top) || rect.top>innerHeight)continue;
    const layer=document.createElement('div');
    layer.className='result-exit';
    layer.inert=true;
    layer.setAttribute('aria-hidden','true');
    Object.assign(layer.style,{
      left:rect.left-originX+'px',top:rect.top-originY+'px',
      width:rect.width+'px',height:rect.height+'px'
    });
    card.removeAttribute('data-id');
    layer.append(card);
    grid.append(layer);
    const exit=layer.animate([{opacity,scale:1},{opacity:0,scale:.97}],{...timing,duration:210,easing:'ease-out',fill:'forwards'});
    const remove=()=>layer.remove();
    exit.finished.then(remove,remove);
  }
}
function renderResults(){
  const grid=$('#tasks');
  const previous=new Map();
  if(!reducedMotion.matches){
    for(const card of grid.querySelectorAll(':scope > .task')){
      previous.set(card.dataset.id,{card,rect:card.getBoundingClientRect(),opacity:getComputedStyle(card).opacity});
    }
  }
  render();
  grid.scrollTop=0;
  // On narrow layouts the document scrolls past the navigation before the toolbar sticks.
  const top=$('main').getBoundingClientRect().top;
  if(top<0)window.scrollBy(0,top);
  if(!reducedMotion.matches)animateResults(grid,previous);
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
  setView(button.dataset.view===view?'active':button.dataset.view);
  renderResults();
};
$('#tag-navigation').onclick=event=>{
  const button=event.target.closest('[data-tag]');
  if(!button)return;
  const id=button.dataset.tag;
  const {selectedTags,excludedTags,filteredCollapsed}=viewFilters[view];
  filteredCollapsed.clear();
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
  renderResults();
};
$('#search').oninput=renderResults;
$('#sort').onchange=renderResults;
// Keep the repeat interval inside the three visible lines, including on narrow tiles.
function restoreTileTitle(title){
  if(!title.dataset.fullTitle)return;
  title.firstChild.data=title.dataset.fullTitle;
  delete title.dataset.fullTitle;
}
function fitTileTitle(title){
  restoreTileTitle(title);
  if(title.scrollHeight<=title.clientHeight+1)return;
  const text=title.firstChild;
  title.dataset.fullTitle=text.data;
  const chars=Array.from(text.data);
  const shorten=count=>{text.data=chars.slice(0,count).join('').trimEnd()+'…';};
  let low=0,high=chars.length-1;
  while(low<high){
    const mid=Math.ceil((low+high)/2);
    shorten(mid);
    if(title.scrollHeight<=title.clientHeight+1)low=mid;
    else high=mid-1;
  }
  shorten(low);
}
const tileRowSelector='.task-tags, h3:has(> .repeat-badge)';
const fittedWidths=new WeakMap();
function fitTileRows(rows){
  const changed=[];
  const titles=[];
  for(const row of rows){
    const width=row.getBoundingClientRect().width;
    if(!width || fittedWidths.get(row)===width)continue;
    if(row.closest('.task').getAnimations().some(a=>a.id==='task-layout'))continue;
    fittedWidths.set(row,width);
    if(row.matches('h3'))titles.push(row);
    else changed.push(row);
  }
  for(const title of titles)fitTileTitle(title);
  for(const row of changed){
    row.classList.remove('tags-fitted');
    row.querySelectorAll('.tag-overflow').forEach(tag=>tag.classList.remove('tag-overflow'));
  }
  const overflow=changed.filter(row=>row.scrollHeight>row.clientHeight);
  for(const row of overflow){
    let counter=row.querySelector('.tag-more');
    if(!counter){
      counter=document.createElement('span');
      counter.className='tag-more';
      row.append(counter);
    }
    counter.textContent='+'+(row.childElementCount-2);
    row.classList.add('measuring-tags');
  }
  const plans=overflow.map(row=>{
    const tags=Array.from(row.querySelectorAll('.tag-pill'));
    const counter=row.lastElementChild;
    const gap=parseFloat(getComputedStyle(row).columnGap);
    const limit=row.getBoundingClientRect().right-counter.getBoundingClientRect().width-gap;
    const first=tags[0].offsetTop;
    const index=tags.findIndex(tag=>tag.offsetTop!==first || tag.getBoundingClientRect().right>limit);
    return {row,tags,counter,visible:Math.max(1,index)};
  });
  for(const {row,tags,counter,visible} of plans){
    for(const tag of tags.slice(visible))tag.classList.add('tag-overflow');
    counter.textContent='+'+(tags.length-visible);
    row.classList.remove('measuring-tags');
    row.classList.add('tags-fitted');
  }
}
const tileRowObserver=new ResizeObserver(entries=>{
  fitTileRows(entries.map(entry=>entry.target).filter(row=>row.closest('.tiles')));
});
const nearbyTileRows=new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
    if(isIntersecting)tileRowObserver.observe(target);
    else tileRowObserver.unobserve(target);
  }
},{rootMargin:'300px'});
function observeTileRows(){
  tileRowObserver.disconnect();
  nearbyTileRows.disconnect();
  for(const row of $('#tasks.tiles')?.querySelectorAll(tileRowSelector)??[])nearbyTileRows.observe(row);
}

const taskTip=document.createElement('div');
taskTip.id='task-tip';
taskTip.setAttribute('role','tooltip');
taskTip.popover='manual';
document.body.append(taskTip);
let tipOwner,tipTimer,tipX,tipY;
function hideTaskTip(){
  clearTimeout(tipTimer);
  tipOwner?.removeAttribute('aria-describedby');
  tipOwner=null;
  if(taskTip.matches(':popover-open'))taskTip.hidePopover();
}
function scheduleHide(){
  clearTimeout(tipTimer);
  tipTimer=setTimeout(hideTaskTip,180);
}
taskTip.onpointerenter=()=>clearTimeout(tipTimer);
taskTip.onpointerleave=scheduleHide;
function deadlineTipTarget(target){
  if(!target?.closest)return null;
  const group=target.closest('.deadline-activation, .deadline-due');
  return group?.matches('.deadline-due')?group.querySelector('.deadline-summary[data-end]'):group;
}
function refreshDeadlineTip(){
  const now=Date.now();
  const remaining=Number(tipOwner.dataset.end)-now;
  if(remaining<=0){hideTaskTip();return;}
  taskTip.style.setProperty('--deadline-tip-color',getComputedStyle(tipOwner).color);
  taskTip.textContent=detailedCountdown(displayRemaining(remaining));
  if(!taskTip.matches(':popover-open'))taskTip.showPopover();
  positionCursorTip(taskTip,tipX,tipY);
  tipTimer=setTimeout(refreshDeadlineTip,1000-now%1000);
}
$('#tasks').addEventListener('pointermove',event=>{
  if(!tipOwner?.dataset.end)return;
  tipX=event.clientX;
  tipY=event.clientY;
  positionCursorTip(taskTip,tipX,tipY);
});
$('#tasks').addEventListener('pointerover',event=>{
  if(event.pointerType==='touch')return;
  if(event.target.closest('.repeat-badge')){hideTaskTip();return;}
  const text=deadlineTipTarget(event.target) || event.target.closest('.tiles .task-content h3, .tiles .description-space p, .tiles .task-tags');
  if(!text)return;
  if(text===tipOwner){
    if(!text.dataset.end)clearTimeout(tipTimer);
    return;
  }
  hideTaskTip();
  if(text.dataset.end){
    if(event.buttons)return;
    tipOwner=text;
    text.setAttribute('aria-describedby',taskTip.id);
    taskTip.classList.add('deadline-tip');
    tipX=event.clientX;
    tipY=event.clientY;
    refreshDeadlineTip();
    return;
  }
  const tags=text.classList.contains('task-tags')?Array.from(text.querySelectorAll('.tag-pill')):null;
  const clipped=text.dataset.fullTitle || text.scrollHeight>text.clientHeight || text.clientHeight>text.parentElement.clientHeight;
  if(!clipped && !tags?.some(tag=>tag.classList.contains('tag-overflow') || tag.scrollWidth>tag.clientWidth))return;
  tipOwner=text;
  text.setAttribute('aria-describedby',taskTip.id);
  taskTip.classList.remove('deadline-tip');
  const heading=document.createElement('strong');
  if(tags){
    heading.textContent='Теги · '+tags.length;
    taskTip.replaceChildren(heading,...tags.map(tag=>tag.cloneNode(true)));
  }else{
    heading.textContent=text.matches('h3')?'Название задачи':'Описание задачи';
    const content=document.createElement('span');
    content.className='tip-text';
    content.textContent=text.dataset.fullTitle || text.textContent;
    taskTip.replaceChildren(heading,content);
  }
  taskTip.showPopover();
  const rect=text.getBoundingClientRect();
  const width=taskTip.offsetWidth,height=taskTip.offsetHeight;
  const right=rect.right+8,left=rect.left-width-8;
  const beside=right+width<=innerWidth-12 || left>=12;
  const x=beside?(right+width<=innerWidth-12?right:left):rect.left;
  const y=beside?rect.top:(rect.bottom+height+8<=innerHeight?rect.bottom+4:rect.top-height-4);
  taskTip.style.left=Math.max(12,Math.min(x,innerWidth-width-12))+'px';
  taskTip.style.top=Math.max(12,Math.min(y,innerHeight-height-12))+'px';
});
$('#tasks').addEventListener('pointerout',event=>{
  if(tipOwner?.dataset.end){
    if(deadlineTipTarget(event.relatedTarget)!==tipOwner)hideTaskTip();
  }else if(tipOwner?.contains(event.target) && !tipOwner.contains(event.relatedTarget))scheduleHide();
});
window.addEventListener('resize',hideTaskTip);
window.addEventListener('scroll',event=>{
  if(tipOwner && event.target!==taskTip)hideTaskTip();
},true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')hideTaskTip();});
const viewButton=$('#task-view');
function setTaskView(tiles){
  hideTaskTip();
  if(tiles){
    document.querySelectorAll('#tasks .description-moving').forEach(stopDescriptionMotion);
  }else{
    const grid=$('#tasks');
    stopTileMoves(grid);
    for(const animation of grid.getAnimations({subtree:true})){
      if(animation.id==='tile-fold' || animation.id==='tile-panel')animation.finish();
    }
  }
  $('#tasks').classList.toggle('tiles',tiles);
  if(!tiles){
    for(const title of $('#tasks').querySelectorAll('h3[data-full-title]')){
      restoreTileTitle(title);
      fittedWidths.delete(title);
    }
  }
  observeDescriptions();
  observeTileRows();
  viewButton.classList.toggle('show-list',tiles);
  viewButton.title=tiles?'Показать списком':'Показать плиткой';
  viewButton.setAttribute('aria-label',viewButton.title);
}
try{setTaskView(localStorage.getItem('tasks-view')==='tiles');}catch{}
const wordRestorers=new Set();
function restoreWords(){
  for(const restore of wordRestorers)restore();
}
function stopViewTransition(grid){
  restoreWords();
  grid.querySelectorAll('.result-exit').forEach(layer=>layer.remove());
  for(const animation of grid.getAnimations({subtree:true})){
    if(animation.id==='task-layout' || animation.id==='task-result')animation.cancel();
  }
}
// Measure each part relative to the box it will move inside.
function taskLayout(grid){
  const cards=tilePositions(grid);
  const parts=new Map();
  const labels=new Map();
  const textBlocks=new Map();
  const tags=new Map();
  const bounds=grid.getBoundingClientRect();
  const top=Math.max(0,bounds.top)-120,bottom=Math.min(innerHeight,bounds.bottom)+120;
  const visible=new Set();
  for(const [card,box] of cards){
    if(box.bottom>=top && box.top<=bottom)visible.add(card);
  }
  if(grid.classList.contains('tiles')){
    fitTileRows(Array.from(visible).flatMap(card=>Array.from(card.querySelectorAll(tileRowSelector))));
  }
  function measure(parent,box,selector){
    const left=box.left+parent.clientLeft,top=box.top+parent.clientTop;
    for(const element of parent.querySelectorAll(selector)){
      const rect=element.getBoundingClientRect();
      if(!rect.width || !rect.height)continue;
      const style=getComputedStyle(element);
      parts.set(element,{
        position:'absolute',margin:'0px',right:'auto',bottom:'auto',
        left:(rect.left-left)+'px',top:(rect.top-top)+'px',
        width:rect.width+'px',height:rect.height+'px',
        fontSize:style.fontSize,lineHeight:style.lineHeight,padding:style.padding,
        minWidth:'0',minHeight:'0',maxHeight:'none',maxWidth:'none',
        borderTopWidth:style.borderTopWidth,borderLeftWidth:style.borderLeftWidth,
        borderTopStyle:'solid',borderLeftStyle:'solid',
        borderTopColor:style.borderTopColor,borderLeftColor:style.borderLeftColor
      });
      if(element.matches('h3:not([data-full-title]),.description-space,.subtask-name,.subtask-body .task-description')){
        const text=element.matches('.description-space')?element.firstElementChild:element;
        textBlocks.set(element,measureLines(text,rect));
      }
      if(element.matches('.subtask-panel:not([inert])')){
        parts.get(element).overflow='clip';
        measure(element,rect,'.subtask-check,.subtask-body > *,.subtask-more');
      }
      if(element.matches('.subtask-body .tag-pill')){
        Object.assign(parts.get(element),{whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'});
      }
      if(element.matches('.deadline small,.deadline strong,.subtask-count,.subtask-percent')){
        parts.get(element).whiteSpace='nowrap';
      }
      if(element.matches('.deadline time'))measure(element,rect,':scope > span');
      if(element.matches('.subtask-toggle')){
        for(const label of element.querySelectorAll('.subtask-label,.subtask-icon')){
          labels.set(label,getComputedStyle(label).opacity);
        }
      }
      if(element.matches('.task-tags')){
        const pills=new Map();
        for(const tag of element.children){
          const box=tag.getBoundingClientRect();
          if(!box.width)continue;
          const style=getComputedStyle(tag);
          pills.set(tag,{
            left:box.left-rect.left,top:box.top-rect.top,width:box.width,height:box.height,
            fontSize:style.fontSize,padding:style.padding,opacity:style.opacity
          });
        }
        tags.set(element,pills);
        parts.get(element).overflow='visible';
      }
      if(element.matches('h3,.description-space'))parts.get(element).overflow='clip';
      if(element.matches('.deadline'))measure(element,rect,'.deadline-activation > *, .deadline-summary > *, .deadline-details > *');
      if(element.matches('.subtasks'))measure(element,rect,':scope > *');
      if(element.matches('.subtask-toggle')){
        measure(element,rect,':scope > :is(.subtask-progress,.subtask-percent,.subtask-count)');
      }
    }
  }
  for(const [card,box] of cards){
    if(visible.has(card) && card.classList.contains('task')){
      measure(card,box,':scope > .complete, :scope > .task-content > *, :scope > .deadline, :scope > .task-menu, :scope > .subtasks');
    }
  }
  return {cards,parts,labels,tags,visible,textBlocks};
}

function animateTags(row,from,to,timing){
  const counter=row.querySelector('.tag-more');
  const anchor=to.get(counter)??from.get(counter);
  for(const tag of new Set([...from.keys(),...to.keys()])){
    const start=from.get(tag),end=to.get(tag);
    const box=end??start;
    const hidden=anchor && tag!==counter
      ?{...box,left:anchor.left,top:anchor.top,opacity:0}
      :{...box,opacity:0};
    const frame=({left,top,width,height,fontSize,padding,opacity})=>({
      display:tag===counter?'flex':'block',position:'absolute',left:left+'px',top:top+'px',
      width:width+'px',height:height+'px',fontSize,padding,opacity,
      maxWidth:'none',overflow:'hidden',whiteSpace:'nowrap'
    });
    const first=frame(start??hidden),last=frame(end??hidden);
    if(!start)tag.animate([first,{...first,offset:.3},last],timing);
    else if(!end)tag.animate([first,{...last,offset:.7},last],timing);
    else tag.animate([first,last],timing);
  }
}
// Read the actual browser line breaks, including breaks inside long words.
// Offsets refer to the same text in both layouts, even across inline links.
function measureLines(text,box){
  const style=getComputedStyle(text);
  const height=parseFloat(style.lineHeight);
  const size=parseFloat(style.fontSize);
  const lines=[],nodes=[];
  const clamped=style.webkitLineClamp!=='none' && text.scrollHeight>text.clientHeight+1;
  const lastLine=Math.round(text.getBoundingClientRect().height/height)-1;
  const walker=document.createTreeWalker(text,NodeFilter.SHOW_TEXT);
  const range=document.createRange();
  const limit=Math.min(box.bottom,text.getBoundingClientRect().bottom);
  let length=0;
  for(let node=walker.nextNode();node;node=walker.nextNode()){
    const data=node.data,css=getComputedStyle(node.parentElement);
    const base=length;
    length+=data.length;
    nodes.push({node,base,color:css.color,decoration:css.textDecorationLine});
    const bounds=(start,end)=>{
      range.setStart(node,start);
      range.setEnd(node,end);
      return range.getClientRects();
    };
    let start=0;
    while(start<data.length){
      const first=bounds(start,start+1)[0];
      if(!first || first.top>=limit)break;
      const i=Math.max(0,Math.floor((first.top+first.height/2-box.top)/height));
      const line=lines[i]??={start:base+start,end:base+start,width:0};
      // Binary search only when a text node spans multiple visual lines.
      let lo=start+1,hi=data.length;
      while(lo<hi){
        const mid=Math.ceil((lo+hi)/2);
        const last=bounds(mid-1,mid)[0];
        if(last && Math.abs(last.top-first.top)<1)lo=mid;
        else hi=mid-1;
      }
      const rects=Array.from(bounds(start,lo)).filter(r=>Math.abs(r.top-first.top)<1);
      const right=Math.max(first.right,...rects.map(r=>r.right))-box.left;
      // Reserve the ellipsis before motion begins and never show half a glyph.
      let visible=lo,width=right;
      if(clamped && i===lastLine && right>box.width-size){
        const edge=box.right-size;
        let left=start,rightIndex=lo;
        while(left<rightIndex){
          const mid=Math.ceil((left+rightIndex)/2);
          const glyph=bounds(mid-1,mid)[0];
          if(glyph && glyph.right<=edge)left=mid;
          else rightIndex=mid-1;
        }
        visible=left;
        width=visible>start?bounds(visible-1,visible)[0].right-box.left:0;
      }
      line.end=base+visible;
      line.width=Math.max(line.width,width);
      if(visible<lo)break;
      start=lo;
    }
  }
  const last=lines.at(-1);
  if(last && clamped)last.dots=true;
  return {lines,nodes,height,size,width:box.width};
}

// A line moves as a single strip. Its two sides meet at the first character
// shared by both layouts, so incoming text never travels across another word.
function lineFragment(layout,start,end){
  const span=document.createElement('span');
  for(const {node,base,color,decoration} of layout.nodes){
    const a=Math.max(0,start-base),b=Math.min(node.length,end-base);
    if(b<=a)continue;
    const run=document.createElement('span');
    run.textContent=node.data.slice(a,b).replace(/[\r\n]/g,'');
    if(node.parentElement.matches('.repeat-badge'))run.className='repeat-badge';
    run.style.color=color;
    run.style.textDecorationLine=decoration;
    span.append(run);
  }
  return span;
}
function animateTextBlock(part,from,to,start,end,timing,toList){
  const frame=box=>({
    ...box,display:'block',overflowX:'clip',overflowY:end.lines.length>start.lines.length?'clip':'visible'
  });
  const motion=part.animate([frame(from),frame(to)],timing);
  if(!start.lines.length || !end.lines.length)return;
  const layer=document.createElement('span');
  layer.className='moving-lines';
  const narrowing=parseFloat(to.width)<parseFloat(from.width);
  for(let i=0;i<Math.max(start.lines.length,end.lines.length);i++){
    const a=start.lines[i],b=end.lines[i];
    if(!a && !b)continue;
    const row=document.createElement('span');
    row.className='moving-line';
    const strip=document.createElement('span');
    strip.className='line-strip';
    const forward=a && b
      ? b.start<a.start || (b.start===a.start && b.end<a.end)
      : narrowing;
    const early=forward?b:a,late=forward?a:b;
    const layout=forward?end:start;
    const split=late?.start??early.end;
    const sameStart=a && b && a.start===b.start;
    if(sameStart){
      // Keep all shared words and the outgoing tail in the same inline flow.
      strip.append(lineFragment(layout,split,Math.max(a.end,b.end)));
    }else{
      if(early){
        const prefix=lineFragment(layout,early.start,Math.min(split,early.end));
        prefix.className='line-prefix';
        if(late && early.end<=split)prefix.style.paddingRight='.35em';
        strip.append(prefix);
      }
      if(late)strip.append(lineFragment(layout,split,Math.max(late.end,early?.end??0)));
    }
    row.append(strip);
    layer.append(row);
    const lineFrame=(metrics,line)=>({
      top:i*metrics.height+'px',height:metrics.height+'px',
      lineHeight:metrics.height+'px',fontSize:metrics.size+'px',
      width:(line?.width??0)+'px'
    });
    // Only the horizontal exit is faster. Keep its original line height as the card moves.
    const leaving=toList && a && !b;
    const slide=leaving
      ? {id:timing.id,duration:110,easing:'ease-out',fill:'forwards'}
      : timing;
    row.animate([lineFrame(start,a),leaving?{...lineFrame(start,a),width:'0px'}:lineFrame(end,b)],slide);
    if(sameStart){
      if(a.end!==b.end){
        // Move the entire row together as the changing clip edge wraps it.
        const shift=Math.min(20,Math.min(a.width,b.width)*.15);
        const offset=forward ? 0.72 : 0.28;
        strip.animate([
          {translate:'0 0',easing:'ease-in-out'},
          {translate:shift+'px 0',offset,easing:'ease-in-out'},
          {translate:'0 0'}
        ],timing);
      }
    }else{
      const positions=early?['-100%','0px']:['0px',late.width+'px'];
      if(!forward)positions.reverse();
      strip.animate(positions.map(left=>({translate:left+' 0'})),slide);
    }
    if(a?.dots || b?.dots){
      const dots=document.createElement('span');
      dots.className='line-dots';
      dots.textContent='…';
      layer.append(dots);
      const dotFrame=(metrics,line)=>({
        top:i*metrics.height+'px',lineHeight:metrics.height+'px',fontSize:metrics.size+'px',
        left:Math.min(line?.width??0,metrics.width-metrics.size)+'px'
      });
      const first=dotFrame(start,a),last=leaving?{...first,left:'0px'}:dotFrame(end,b);
      dots.animate([{...first,opacity:a?.dots?1:0},{...last,opacity:b?.dots?1:0}],slide);
    }
  }
  const original=Array.from(part.childNodes);
  part.replaceChildren(layer);
  const restore=()=>{
    if(layer.parentNode===part)part.replaceChildren(...original);
    wordRestorers.delete(restore);
  };
  wordRestorers.add(restore);
  motion.finished.then(restore,restore);
}
function animateTaskLayout(grid,before){
  const after=taskLayout(grid);
  const toList=!grid.classList.contains('tiles');
  const timing={
    id:'task-layout',duration:440,
    easing:toList?'cubic-bezier(.48,.08,.28,1)':'cubic-bezier(.22,.75,.22,1)'
  };
  for(const [part,to] of after.parts){
    const from=before.parts.get(part);
    if(!from)continue;
    if(before.textBlocks.has(part) && after.textBlocks.has(part)){
      animateTextBlock(part,from,to,before.textBlocks.get(part),after.textBlocks.get(part),timing,toList);
    }else part.animate([from,to],timing);
  }
  for(const [row,pills] of after.tags){
    if(before.tags.has(row))animateTags(row,before.tags.get(row),pills,timing);
  }
  // Crossfade the alternate labels while their parent is moving.
  for(const [label,opacity] of after.labels){
    const from=before.labels.get(label);
    if(from===undefined || from===opacity)continue;
    const frame=value=>({opacity:value,visibility:'visible',position:'absolute'});
    label.animate([frame(from),frame(opacity)],{...timing,easing:'cubic-bezier(.35,0,.2,1)'});
  }
  for(const [card,rect] of after.cards){
    if(!before.visible.has(card) && !after.visible.has(card))continue;
    const from=before.cards.get(card);
    if(!from)continue;
    const dx=from.left-rect.left,dy=from.top-rect.top;
    if(card.classList.contains('week-divider')){
      card.animate([{translate:dx+'px '+dy+'px'},{translate:'0 0'}],timing);
      continue;
    }
    // Reserve the final grid footprint without rounding every row in the list.
    const frame=(box,x,y)=>({
      translate:x+'px '+y+'px',width:box.width+'px',height:box.height+'px',
      marginRight:rect.width-box.width+'px',marginBottom:rect.height-box.height+'px',
      overflow:'clip',minWidth:'0',minHeight:'0'
    });
    // Never scale text on cards entering or leaving the visible area.
    if(!before.visible.has(card) || !after.visible.has(card)){
      card.animate([{translate:dx+'px '+dy+'px'},{translate:'0 0'}],timing);
    }else{
      card.animate([frame(from,dx,dy),frame(rect,0,0)],timing);
    }
  }
}
// On desktop the task grid scrolls independently; compact layouts scroll the page.
let lastSwitch;
function captureReadingPosition(grid,cards){
  const bounds=grid.getBoundingClientRect();
  const scroller=getComputedStyle(grid).overflowY==='auto'?grid:document.scrollingElement;
  const start=scroller.scrollTop;
  const position={scroller,start,first:grid.firstElementChild,width:bounds.width};
  // Switching back without scrolling should return to the exact original spot.
  if(lastSwitch && lastSwitch.first===position.first && lastSwitch.width===bounds.width &&
     lastSwitch.scroller===scroller && Math.abs(lastSwitch.end-start)<2){
    return {...position,target:lastSwitch.start};
  }
  if(start<1)return {...position,target:0};
  if(scroller.scrollHeight-scroller.clientHeight-start<2)return {...position,target:Infinity};
  const top=Math.max(bounds.top,$('.toolbar').getBoundingClientRect().bottom,0);
  const bottom=Math.min(innerHeight,bounds.bottom);
  if(bottom<=top)return {...position,target:start};
  const center=(top+bottom)/2;
  let score=Infinity;
  for(const [card,box] of cards){
    if(!card.classList.contains('task') || box.bottom<=top || box.top>=bottom)continue;
    const distance=Math.abs(box.top+box.height/2-center)+
      Math.abs(box.left+box.width/2-(bounds.left+bounds.width/2))*.05;
    if(distance<score){
      score=distance;
      position.card=card;
      position.y=box.top+box.height/2;
    }
  }
  return position;
}
function restoreReadingPosition(position){
  const {card,scroller,y,target}=position;
  if(card){
    const box=card.getBoundingClientRect();
    scroller.scrollTop+=box.top+box.height/2-y;
  }else if(target!==undefined){
    scroller.scrollTop=target===Infinity?scroller.scrollHeight:target;
  }
  lastSwitch={...position,end:scroller.scrollTop};
}
viewButton.onclick=()=>{
  const grid=$('#tasks');
  const tiles=!grid.classList.contains('tiles');
  restoreWords();
  const before=reducedMotion.matches?null:taskLayout(grid);
  const anchor=captureReadingPosition(grid,before?.cards??tilePositions(grid));
  stopViewTransition(grid);
  setTaskView(tiles);
  restoreReadingPosition(anchor);
  if(before?.cards.size)animateTaskLayout(grid,before);
  try{localStorage.setItem('tasks-view',tiles?'tiles':'list');}catch{}
};
$('#direction').onclick=()=>{
  setDirection(!descending);
  renderResults();
};
const copyingTasks=new Set();
document.addEventListener('contextmenu',event=>{
  let target=event.target;
  const overlay=target.closest('.menu-popup:popover-open');
  if(overlay){
    // A second right click can land on the menu covering the next tag or card.
    overlay.style.pointerEvents='none';
    target=document.elementFromPoint(event.clientX,event.clientY) || target;
    overlay.style.pointerEvents='';
    event.preventDefault();
  }
  const tag=target.closest('#tag-navigation [data-tag], #tasks .tag-pill[data-tag-id]');
  const card=target.closest('#tasks .task');
  if(!tag && !card){
    closeTaskMenu($('.task-menu.expanded'));
    return;
  }
  event.preventDefault();
  hideTaskTip();
  if(tag)openTagMenu(tag.dataset.tag || tag.dataset.tagId,event);
  else openTaskMenu(card.querySelector('.task-menu'),event);
});
$('#tasks').addEventListener('focusin',event=>{
  if(!event.target.matches('.description-link:focus-visible'))return;
  const box=event.target.closest('#tasks:not(.tiles) .description-space');
  if(box?.querySelector('.description-toggle[aria-expanded=false]:not([hidden])'))toggleDescription(box,false);
});
$('#tasks').onclick=async event=>{
  const trigger=event.target.closest('.task-menu summary');
  if(trigger){
    event.preventDefault();
    const menu=trigger.parentElement;
    if(menu.classList.contains('expanded'))closeTaskMenu(menu);
    else openTaskMenu(menu);
    return;
  }
  if(event.target.closest('#empty-create'))return openTask();
  if(event.target.closest('a'))return;
  const description=event.target.closest('#tasks:not(.tiles) .description-space');
  if(description){
    if(!description.querySelector('.description-toggle:not([hidden])'))return;
    if(!event.target.closest('button') && !window.getSelection().isCollapsed)return;
    toggleDescription(description);
    return;
  }
  const note=event.target.closest('.subtask-body .task-description:not([inert])');
  if(note && !window.getSelection().isCollapsed)return;
  const button=note?note.closest('.subtask-body').querySelector('[data-action="note"]'):event.target.closest('[data-action]');
  if(!button)return;
  const task=data.tasks.find(t=>t.id===button.closest('[data-id]').dataset.id);if(!task)return;
  if(button.dataset.action==='fold'){
    const open=button.getAttribute('aria-expanded')!=='true';
    const collapsed=filteringByTags()?viewFilters[view].filteredCollapsed:collapsedTasks;
    if(open)collapsed.delete(task.id);else collapsed.add(task.id);
    setSubtasksOpen(button,open);
    if(!filteringByTags())saveCollapsedIds(collapsedKey,collapsedTasks);
    return;
  }
  const row=button.closest('[data-child]');
  if(row){
    const id=row.dataset.child;
    if(button.dataset.action==='note'){
      const key=`${task.id}/${id}`,open=collapsedNotes.has(key);
      if(open)collapsedNotes.delete(key);else collapsedNotes.add(key);
      setNoteOpen(button,open);
      saveCollapsedIds(collapsedNotesKey,collapsedNotes);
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
      const token=await api('/api/tasks','POST',{title:task.title,description:task.description,due:task.due,dueTime:task.dueTime,activeBeforeDays:task.activeBeforeDays??null,tags:[...task.tags],subtasks:resetSubtasks(task.subtasks),repeat:task.repeat?{...task.repeat}:null});
      toast('Копия задачи создана',token);
    }catch(error){toast(error.message);}
    finally{copyingTasks.delete(task.id);button.disabled=false;}
    return;
  }
  if(button.dataset.action==='delete'){openTaskDeletion(task);closeTaskMenu(button.closest('details'));return;}
  if(button.dataset.action==='restore'){
    button.disabled=true;
    try{const token=await api(`/api/tasks/${task.id}`,'PATCH',{status:'active'});toast('Задача возвращена в активные',token);}
    catch(error){toast(error.message);button.disabled=false;}
    return;
  }
  if(pendingCompletions.get(task.id)?.saving)return;
  cancelCompletion(task.id);
  closeTaskMenu(button.closest('details'));
  if(button.dataset.action==='edit')return openTask(task);
  cancellingTaskId=task.id;
  $('#cancel-task-description').textContent=`Задача «${task.title}» будет перенесена в отменённые.`;
  $('#cancel-task-error').textContent='';
  $('#cancel-task-dialog').showModal();
};
let deletingTaskId=null, deleteTaskBusy=false;
function openTaskDeletion(task){
  if(!['completed','cancelled'].includes(task.status))return;
  deletingTaskId=task.id;
  $('#delete-task-description span:first-child').textContent=`Задача «${task.title}» будет удалена. Статистика сохранится.`;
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
function positionTaskMenu(menu,point){
  const popup=menu.querySelector('.menu-popup');
  popup.style.maxHeight='';
  if(point){
    // The top layer keeps the menu out of the card's filter and scroll clipping.
    if(!popup.hasAttribute('popover'))popup.popover='manual';
    if(!popup.matches(':popover-open'))popup.showPopover();
    const gap=6;
    const width=popup.offsetWidth,height=popup.offsetHeight;
    const x=point.clientX,y=point.clientY;
    const left=x+width+gap<=innerWidth?x:x-width;
    const upwards=y+height+gap>innerHeight && y>innerHeight-y;
    menu.classList.toggle('opens-up',upwards);
    popup.style.left=Math.max(gap,Math.min(left,innerWidth-width-gap))+'px';
    popup.style.top=Math.max(gap,Math.min(upwards?y-height:y,innerHeight-height-gap))+'px';
    return;
  }
  if(popup.hasAttribute('popover')){
    popup.removeAttribute('popover');
    popup.style.left=popup.style.top='';
  }
  const trigger=menu.querySelector('summary').getBoundingClientRect();
  const grid=$('#tasks');
  const top=Math.max(0,$('.toolbar').getBoundingClientRect().bottom);
  const bottom=getComputedStyle(grid).overflowY==='auto'
    ? Math.min(innerHeight,grid.getBoundingClientRect().bottom) : innerHeight;
  const above=trigger.top-top-6,below=bottom-trigger.bottom-6;
  const height=popup.offsetHeight;
  const upwards=height>below && above>below;
  menu.classList.toggle('opens-up',upwards);
  const space=upwards?above:below;
  if(height>space)popup.style.maxHeight=Math.max(0,space)+'px';
}
let menuPageY,menuGridY,menuMotion;
function openTaskMenu(menu,point){
  const previous=$('.task-menu.expanded');
  const origin=point && !reducedMotion.matches && previous?.querySelector('.menu-popup:popover-open')?.getBoundingClientRect();
  // Sample the current position before interrupting an earlier move.
  menuMotion?.cancel();
  if(previous && previous!==menu)closeTaskMenu(previous,Boolean(origin));
  const popup=menu.querySelector('.menu-popup');
  if(origin)popup.style.transition='none';
  popup.inert=false;
  menu.open=true;
  positionTaskMenu(menu,point);
  // Resolve the initial transform on the chosen side before starting the transition.
  if(!origin)popup.getBoundingClientRect();
  menu.classList.add('expanded');
  if(origin){
    const destination=popup.getBoundingClientRect();
    popup.style.transition='';
    menuMotion=popup.animate([
      {translate:`${origin.left-destination.left}px ${origin.top-destination.top}px`},
      {translate:'0px 0px'}
    ],{duration:220,easing:'cubic-bezier(.22,.75,.22,1)'});
  }
  // Focus can queue a scroll event before the menu opens.
  menuPageY=window.scrollY;
  menuGridY=$('#tasks').scrollTop;
}
function closeTaskMenu(menu,immediate=false){
  if(!menu || !menu.classList.contains('expanded'))return;
  const popup=menu.querySelector('.menu-popup');
  if(immediate)popup.style.transition='none';
  popup.inert=true;
  menu.classList.remove('expanded');
  // Closing <details> immediately would hide the popup before it can fade out.
  const exit=popup.getAnimations().find(animation=>animation.transitionProperty==='opacity');
  const finish=()=>{
    if(menu.classList.contains('expanded'))return;
    if(popup.matches(':popover-open'))popup.hidePopover();
    menu.open=false;
    popup.style.transition='';
  };
  if(!exit){finish();return;}
  exit.finished.then(finish,finish);
}
window.addEventListener('resize',()=>{
  const menu=$('.task-menu.expanded');
  if(menu?.querySelector('[popover]'))closeTaskMenu(menu);
  else if(menu)positionTaskMenu(menu);
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape')closeTaskMenu($('.task-menu.expanded'));
});
function closeMenuOnScroll(){
  const menu=$('.task-menu.expanded');
  if(menu && (window.scrollY!==menuPageY || $('#tasks').scrollTop!==menuGridY))closeTaskMenu(menu);
}
window.addEventListener('scroll',closeMenuOnScroll);
$('#tasks').addEventListener('scroll',closeMenuOnScroll);
$('.sidebar-content').addEventListener('scroll',()=>closeTaskMenu(tagMenu));
document.addEventListener('click',event=>{
  for(const menu of document.querySelectorAll('.task-menu.expanded')){
    if(!menu.contains(event.target))closeTaskMenu(menu);
  }
});
$('#task-form').onsubmit=async event=>{
  event.preventDefault();
  const form=event.target,button=form.querySelector('[type=submit]'),fields=form.elements;
  const mode=fields.repeat.value;
  const repeat=mode==='none'?null:mode==='custom'?{every:Number(fields.every.value),unit:fields.unit.value}:{every:1,unit:mode};
  const input={
    title:fields.title.value,description:fields.description.value,due:fields.due.value||null,
    dueTime:fields.due.value?fields.dueHour.value+':'+fields.dueMinute.value:null,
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
const settingsDialog=$('#settings-dialog');
const animationSelect=$('#completion-animation');
const breakupSelect=$('#card-breakup');
let completionSeconds,undoSeconds;
const preferences=new Map();
function bindPreference(key,control,apply,read=()=>control.value){
  preferences.set(key,apply);
  let stored=null;
  try{stored=localStorage.getItem(key);}catch{}
  apply(stored);
  control.addEventListener('change',()=>{
    apply(read());
    try{localStorage.setItem(key,read());}
    catch{toast('Настройка применена, но браузер не разрешил её сохранить');}
  });
}
function bindSelect(key,select,onSelect){
  bindPreference(key,select,value=>{
    select.value=value;
    if(select.selectedIndex<0)select.selectedIndex=0;
    onSelect?.(select.value);
  });
}
bindSelect('tasks-palette',$('#deadline-palette'),value=>document.body.dataset.palette=value);
bindSelect('tasks-card-breakup',breakupSelect);
bindSelect('tasks-completion-animation',animationSelect,value=>{
  for(const card of document.querySelectorAll('#tasks > .task:not(.closed,.completion-pending)')){
    card.classList.toggle('fill-mode',value==='fill');
  }
});
const themeSwitch=$('#dark-theme');
const themeButton=$('#toggle-theme');
themeButton.onclick=()=>themeSwitch.click();
bindPreference('tasks-theme',themeSwitch,value=>{
  themeSwitch.checked=value==='dark';
  document.documentElement.dataset.theme=themeSwitch.checked?'dark':'light';
  themeButton.title=themeSwitch.checked?'Включить светлую тему':'Включить тёмную тему';
  themeButton.setAttribute('aria-label',themeButton.title);
},()=>themeSwitch.checked?'dark':'light');
function bindDuration(input,setSeconds){
  const buttons=input.parentElement.querySelectorAll('[data-step]');
  input.max=maxTimerSeconds;
  let seconds=Number(input.defaultValue);
  bindPreference('tasks-'+input.id,input,value=>{
    const n=Number(value);
    if(value===null)seconds=Number(input.defaultValue);
    else if(value!=='' && Number.isFinite(n))seconds=Math.max(1,Math.min(maxTimerSeconds,Math.round(n)));
    input.value=seconds;
    setSeconds(seconds);
    for(const button of buttons)button.disabled=Number(button.dataset.step)<0?seconds===1:seconds===maxTimerSeconds;
  });
  for(const button of buttons){
    button.onclick=()=>{
      input.value=seconds+Number(button.dataset.step);
      input.dispatchEvent(new Event('change',{bubbles:true}));
    };
  }
  input.addEventListener('focus',()=>input.select());
  input.addEventListener('keydown',event=>{
    if(event.key==='Enter')input.blur();
  });
}
bindDuration($('#completion-duration'),value=>completionSeconds=value);
bindDuration($('#undo-duration'),value=>{
  undoSeconds=value;
  for(const label of document.querySelectorAll('[data-undo-time]'))label.textContent=value;
});
window.addEventListener('storage',event=>{
  if(event.key===null){
    for(const apply of preferences.values())apply(null);
  }else preferences.get(event.key)?.(event.newValue);
  if(event.key===collapsedKey || event.key===null){
    collapsedTasks=loadCollapsedIds(collapsedKey);
    if(!filteringByTags())document.querySelectorAll('#tasks .subtask-toggle').forEach(button=>{
      setSubtasksOpen(button,!collapsedTasks.has(button.closest('.task').dataset.id));
    });
  }
  if(event.key===collapsedNotesKey || event.key===null){
    collapsedNotes=loadCollapsedIds(collapsedNotesKey);
    for(const button of document.querySelectorAll('#tasks > .task [data-action="note"]')){
      const key=`${button.closest('.task').dataset.id}/${button.closest('[data-child]').dataset.child}`;
      setNoteOpen(button,!collapsedNotes.has(key));
    }
  }
  if(event.key===collapsedDescriptionsKey || event.key===null){
    collapsedDescriptions=loadCollapsedIds(collapsedDescriptionsKey);
    if(!$('#tasks.tiles')){
      stopViewTransition($('#tasks'));
      observeDescriptions();
    }
  }
});
const categoryToggles=settingsDialog.querySelectorAll('.category-toggle');
function setCategoryOpen(toggle,open){
  toggle.setAttribute('aria-expanded',String(open));
  document.getElementById(toggle.getAttribute('aria-controls')).inert=!open;
}
for(const toggle of categoryToggles){
  toggle.onclick=()=>setCategoryOpen(toggle,toggle.getAttribute('aria-expanded')!=='true');
}
$('#open-settings').onclick=()=>{
  for(const toggle of categoryToggles)setCategoryOpen(toggle,false);
  settingsDialog.showModal();
  settingsDialog.scrollTop=0;
};
const releaseNotes=$('#about-dialog .release-notes');
releaseNotes.addEventListener('toggle',event=>{
  const release=event.target;
  if(release.open || !$('#about-dialog').open)return;
  const offset=release.getBoundingClientRect().top-releaseNotes.getBoundingClientRect().top-releaseNotes.clientTop;
  if(offset>=0)return;
  // Keep the sticky heading in view as the part above the viewport shrinks.
  const target=releaseNotes.scrollTop+offset;
  const contentHeight=()=>release.clientHeight-release.firstElementChild.offsetHeight;
  const initial=contentHeight();
  if(!initial){releaseNotes.scrollTop=target;return;}
  const observer=new ResizeObserver(()=>{
    const remaining=contentHeight();
    const folding=!release.open && $('#about-dialog').open;
    if(folding)releaseNotes.scrollTop=target-offset*remaining/initial;
    if(!folding || !remaining)observer.disconnect();
  });
  observer.observe(release);
},true);
$('#open-about').onclick=()=>{
  for(const release of releaseNotes.querySelectorAll('details')){
    release.open=release===releaseNotes.firstElementChild;
  }
  $('#about-dialog').showModal();
  releaseNotes.scrollTop=0;
};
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
    setView('active');viewFilters=createViewFilters();$('#search').value='';render();
    $('#import-dialog').close();toast('База данных импортирована',token);
  }catch(error){$('#import-error').textContent=error.message;}
  finally{importBusy=false;$('#import-dialog').querySelectorAll('button:not(#toast button)').forEach(button=>button.disabled=false);}
};

settingsDialog.addEventListener('click',event=>{
  const button=event.target.closest('[data-cleanup]');
  if(!button || cleanupBusy)return;
  cleanupAction=button.dataset.cleanup;
  $('#cleanup-title').textContent=cleanupAction==='statistics'?'Очистить статистику?':'Удалить закрытые задачи?';
  $('#cleanup-description span:first-child').textContent=cleanupAction==='statistics'
    ? 'Все статистические показатели будут сброшены. Задачи и теги сохранятся.'
    : 'Все завершённые и отменённые задачи будут удалены. Активные задачи, теги и статистика сохранятся.';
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
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden && nextRefresh)render();
});
