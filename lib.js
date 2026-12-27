export const maxTimerSeconds=60;

export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}
export function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && value >= '1900-01-01' && value <= '9999-12-31' && dateKey(new Date(value+'T12:00:00')) === value;
}
export function nextDue(task, today = dateKey()) {
  const base = new Date((task.due || today)+'T12:00:00');
  const anchor = task.due ? (task.anchorDay || base.getDate()) : base.getDate();
  let next = new Date(base);
  do {
    if (task.repeat.unit === 'months') {
      next.setDate(1);
      next.setMonth(next.getMonth()+task.repeat.every);
      next.setDate(Math.min(anchor,new Date(next.getFullYear(),next.getMonth()+1,0).getDate()));
    } else next.setDate(next.getDate()+task.repeat.every*(task.repeat.unit === 'weeks' ? 7 : 1));
  } while (dateKey(next) <= today);
  const result = dateKey(next);
  if (!validDate(result)) throw new Error('Следующая дата выходит за допустимый диапазон');
  return result;
}
export function validTime(value) {
  return value === '24:00' || (typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value));
}

// Local ISO time 24:00 is midnight at the end of the selected date.
export function dueAt(task) {
  return Date.parse(task.due+'T'+(task.dueTime ?? '24:00')+':00');
}

export function activationAt(task) {
  if (task.status !== 'active' || !task.due || task.activeBeforeDays == null) return null;
  const start = new Date(dueAt(task));
  start.setDate(start.getDate() - task.activeBeforeDays);
  return start.getTime();
}

// Older databases counted an extra day. Version 2 also used to allow zero.
export function migrateActivationDays(db) {
  const legacy = db.activationDaysVersion !== 2;
  for (const task of db.tasks) {
    const days = task?.activeBeforeDays;
    if (!Number.isSafeInteger(days) || days < 0) continue;
    if (legacy) task.activeBeforeDays = Math.min(Number.MAX_SAFE_INTEGER, days + 1);
    else if (days === 0) task.activeBeforeDays = 1;
    db.activationDaysVersion = 2;
  }
  return db;
}

function localDate(value) {
  return typeof value === 'string' && validDate(value) ? new Date(value+'T00:00:00') : new Date(value);
}
export function isWaiting(task, now = Date.now()) {
  const start = activationAt(task);
  return start !== null && start > (typeof now === 'string' ? localDate(now) : now);
}
export function daysUntilActivation(task, now = new Date()) {
  const start = activationAt(task);
  const remaining = start - localDate(now);
  return start !== null && remaining > 0 ? Math.floor(remaining / dayMs) : 0;
}

const dayMs = 86400000;

// The final three days use the exact deadline, including the selected time.
export function deadlineUrgency(ms) {
  if (ms < dayMs) return 'urgent';
  if (ms < 2*dayMs) return 'due-48h';
  if (ms < 3*dayMs) return 'due-72h';
  return 'soon';
}

export function dayUnit(n) {
  if (n%10 === 1 && n%100 !== 11) return 'день';
  if (n%10 >= 2 && n%10 <= 4 && (n%100 < 12 || n%100 > 14)) return 'дня';
  return 'дней';
}

export function detailedCountdown(ms) {
  const seconds = Math.floor(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const parts = [];
  if (hours >= 24) parts.push(Math.floor(hours / 24)+'д');
  if (hours) parts.push(hours%24+'ч');
  if (minutes) parts.push(minutes%60+'м');
  parts.push(seconds%60+'с');
  return parts.join(' ');
}

export function countdown(ms) {
  if (ms >= dayMs) {
    const days = Math.floor(ms / dayMs);
    const unit = dayUnit(days);
    return {caption:unit === 'день' ? 'Остался' : 'Осталось', label:days+' '+unit};
  }
  if (ms <= 0) return {caption:'', label:'Просрочено'};
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const seconds = Math.floor(ms / 1000) % 60;
  let label;
  if (hours >= 10) label = hours + (hours === 21 ? ' час' : hours >= 22 ? ' часа' : ' часов');
  else if (hours) label = hours+'ч '+minutes%60+'м';
  else if (minutes >= 10) label = minutes+' мин';
  else if (minutes) label = minutes+'м '+seconds+'с';
  else label = Math.max(1,seconds)+' сек';
  return {caption:hours === 21 ? 'Остался' : 'Осталось', label};
}

export function completedOnTime(task) {
  return Boolean(task.due) && Date.parse(task.closedAt) < dueAt(task);
}
export function completionRecord(task) {
  const {id:taskId,createdAt,closedAt,due,dueTime}=task;
  return {taskId,createdAt,closedAt,due,dueTime};
}
export function taskInput(input, tags) {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 128) throw new Error('Название: от 1 до 128 символов');
  if (typeof input.description !== 'string' || input.description.length > 2048) throw new Error('Описание: максимум 2048 символов');
  const due = input.due || null;
  if (due && !validDate(due)) throw new Error('Некорректная дата');
  if (input.dueTime != null && !validTime(input.dueTime)) throw new Error('Время сдачи должно быть от 00:00 до 24:00');
  const dueTime = due ? (input.dueTime ?? '24:00') : null;
  if (!Array.isArray(input.tags) || input.tags.some(id=>!tags.some(tag=>tag.id===id))) throw new Error('Выберите существующие теги');
  const repeat = input.repeat;
  if (repeat && (!Number.isInteger(repeat.every) || repeat.every<1 || repeat.every>365 || !['days','weeks','months'].includes(repeat.unit))) throw new Error('Некорректный интервал повторения');
  const activeBeforeDays = input.activeBeforeDays ?? null;
  if (activeBeforeDays !== null && (!Number.isSafeInteger(activeBeforeDays) || activeBeforeDays < 1)) throw new Error('Активна за: введите целое число дней от 1');
  const subtasks=readSubtasks(input.subtasks,tags);
  return {title,subtasks,activeBeforeDays,description:input.description.trim(),due,dueTime,tags:[...new Set(input.tags)],repeat:repeat ? {every:repeat.every,unit:repeat.unit} : null};
}

// Keep explicit tags separate so removing a child never removes a parent's own tag.
// Return a display-only subset. Edits and completion progress use the full task.
export function filterTaskByTags(task,required,excluded){
  if(!required.length && !excluded.size)return task;
  if(task.tags.some(id=>excluded.has(id)))return null;
  const missing=required.filter(id=>!task.tags.includes(id));
  if(!task.subtasks?.length)return missing.length?null:task;
  let hiddenUnfinished=0;
  const subtasks=task.subtasks.filter(item=>{
    if(task.status==='active' && item.done)return false;
    const matches=missing.every(id=>item.tags.includes(id)) && !item.tags.some(id=>excluded.has(id));
    if(!matches && !item.done)hiddenUnfinished++;
    return matches;
  });
  return subtasks.length?{...task,subtasks,hiddenUnfinished}:null;
}

export function taskTagIds(task){
  return [...new Set([...task.tags,...(task.subtasks??[]).flatMap(item=>item.tags)])];
}

function readSubtasks(items=[],tags){
  if(!Array.isArray(items))throw new Error('Некорректный список подзадач');
  const ids=new Set(), tagIds=new Set(tags.map(tag=>tag.id));
  return items.map(item=>{
    if(!item || typeof item.id!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(item.id) || ids.has(item.id))
      throw new Error('Некорректный идентификатор подзадачи');
    ids.add(item.id);
    const title=typeof item.title==='string'?item.title.trim():'';
    const {description='',done=false}=item;
    if(!title || title.length>128)throw new Error('Название подзадачи должно содержать от 1 до 128 символов');
    if(typeof description!=='string' || description.length>2048)throw new Error('Слишком длинное описание подзадачи');
    if(!Array.isArray(item.tags) || item.tags.some(id=>!tagIds.has(id)))throw new Error('Проверьте теги подзадачи');
    if(typeof done!=='boolean')throw new Error('Некорректная отметка подзадачи');
    return {id:item.id,title,description:description.trim(),tags:[...new Set(item.tags)],done};
  });
}

export function resetSubtasks(items=[]){
  return items.map(item=>({...item,done:false}));
}

function completeTask(db,task){
  if(isWaiting(task))throw new Error('Срок активации задачи ещё не наступил');
  const items=task.subtasks??[];
  // Remember which checks to undo when the task is restored from the archive.
  if(items.length){
    task.checkedOnCompletion=items.filter(item=>!item.done).map(item=>item.id);
    if(!task.checkedOnCompletion.length)task.checkedOnCompletion.push(items.at(-1).id);
    for(const item of items)item.done=true;
  }
  task.status='completed';
  task.closedAt=new Date().toISOString();
  db.statistics.push(completionRecord(task));
  if(task.repeat){
    const {checkedOnCompletion,...fields}=task;
    db.tasks.push({...fields,id:crypto.randomUUID(),subtasks:resetSubtasks(items),due:nextDue(task),
      anchorDay:task.due?task.anchorDay:new Date().getDate(),status:'active',createdAt:task.closedAt,closedAt:null});
  }
}

export function saveTask(db,input,task=null){
  if(task && task.status!=='active')throw new Error('Задача уже закрыта');
  const fields=taskInput({...input,subtasks:input.subtasks===undefined?task?.subtasks:input.subtasks},db.tags);
  if(fields.activeBeforeDays!=null)db.activationDaysVersion=2;
  if(!task){
    task={id:crypto.randomUUID(),status:'active',createdAt:new Date().toISOString(),closedAt:null};
    db.tasks.push(task);
  }
  if(fields.due!==task.due)task.anchorDay=new Date((fields.due||dateKey())+'T12:00:00').getDate();
  Object.assign(task,fields);
  if(task.subtasks.length && task.subtasks.every(item=>item.done))completeTask(db,task);
}

export function updateTask(db,task,input){
  if(input.status==='active'){
    if(!['completed','cancelled'].includes(task.status))throw new Error('Задача уже активна');
    if(task.status==='completed'){
      const index=db.statistics.findIndex(record=>record.taskId===task.id || (!record.taskId && record.createdAt===task.createdAt && record.closedAt===task.closedAt));
      if(index!==-1)db.statistics.splice(index,1);
      const undo=new Set(task.checkedOnCompletion??[]);
      for(const item of task.subtasks??[])if(undo.has(item.id))item.done=false;
      delete task.checkedOnCompletion;
    }
    task.status='active';
    task.closedAt=null;
    return;
  }
  if(task.status!=='active')throw new Error('Задача уже закрыта');
  if(input.subtaskId!==undefined){
    if(isWaiting(task))throw new Error('Срок активации задачи ещё не наступил');
    const item=task.subtasks?.find(child=>child.id===input.subtaskId);
    if(!item || typeof input.done!=='boolean')throw new Error('Проверьте подзадачу и её статус');
    if(input.done && task.subtasks.every(child=>child===item || child.done))completeTask(db,task);
    else item.done=input.done;
  }else if(input.status==='completed'){
    completeTask(db,task);
  }else if(input.status==='cancelled'){
    task.status='cancelled';
    task.closedAt=new Date().toISOString();
  }else if(input.status){
    throw new Error('Недопустимый статус');
  }else{
    saveTask(db,input,task);
  }
}
