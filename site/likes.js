'use strict';
window.CloudLikes=(()=>{
 const API='https://api.cloudofflower.ccwu.cc/likes',counts=new Map(),busy=new Set(),local=new Map();let loaded=false,fetching=false,generation=0,retries=0;
 const key=(kind,target)=>JSON.stringify([kind,target]);
 function updateButton(button){const k=key(button.dataset.likeKind,button.dataset.likeTarget),entry=counts.get(k)||{count:0,liked:false},seen=button.dataset.likeKind==='seen';
  const word=document.createElement('span');word.className='lbl';word.textContent=(seen?'看过':entry.liked?'已赞':'点赞')+' ';
  button.replaceChildren((seen?(entry.liked?'✓':'○'):(entry.liked?'♥':'♡'))+' ',word,loaded?String(entry.count):'—');
  button.disabled=false;button.setAttribute('aria-pressed',String(!!entry.liked));
  button.title=seen?(entry.liked?'已标记看过，再点一次取消':'标记为看过'):entry.liked?'再点一次可取消点赞':loaded?'点赞':'点赞加载中，点击重试';}
 function paint(){document.querySelectorAll('.like-button').forEach(updateButton)}
 function dramaSignature(){return JSON.stringify([...counts].filter(([k])=>['drama','seen'].includes(JSON.parse(k)[0])).map(([k,v])=>[k,v.count,v.liked]).sort((a,b)=>a[0].localeCompare(b[0])))}
 function notify(){document.dispatchEvent(new Event('cloudlikeschange'))}
 function reviewSignature(){return JSON.stringify([...counts].filter(([k])=>JSON.parse(k)[0]==='review').map(([k,v])=>[k,v.count]).sort((a,b)=>a[0].localeCompare(b[0])))}
 function notifyReviews(){document.dispatchEvent(new Event('cloudreviewlikeschange'))}
 function button(kind,target){const b=document.createElement('button');b.type='button';b.className='like-button';b.dataset.likeKind=kind;b.dataset.likeTarget=target;b.setAttribute('aria-label',kind==='seen'?'标记为看过':kind==='drama'?'给这部剧点赞':'给这条评价点赞');updateButton(b);return b}
 async function refresh(){if(fetching)return;fetching=true;const before=generation;const c=new AbortController(),timer=setTimeout(()=>c.abort(),20000);try{const res=await fetch(API+'?by=id',{signal:c.signal,cache:'no-store'});if(!res.ok)throw Error();const data=await res.json();if(!Array.isArray(data.likes))throw Error();try{localStorage.setItem('cloudflower-likes-v2',JSON.stringify({at:Date.now(),likes:data.likes}))}catch{}if(before===generation){const old=loaded?dramaSignature():null,oldReviews=loaded?reviewSignature():null;retries=0;const now=Date.now();counts.clear();for(const x of data.likes)if(['drama','review','seen'].includes(x.kind)&&typeof x.target==='string')counts.set(key(x.kind,x.target),{count:Number(x.count)||0,liked:!!x.liked});for(const [k,o] of local){if(o.until>now)counts.set(k,{count:o.count,liked:o.liked});else local.delete(k)}loaded=true;paint();if(old!==dramaSignature())notify();if(oldReviews!==reviewSignature())notifyReviews()}}catch{if(retries<3){retries++;setTimeout(refresh,3000*retries)}else if(!loaded)document.querySelectorAll('.like-button').forEach(b=>{b.textContent='♡ 点赞暂不可用';b.title='点击重试加载点赞'})}finally{clearTimeout(timer);fetching=false}}
 document.addEventListener('click',async e=>{const b=e.target.closest('.like-button');if(!b)return;if(!loaded){await refresh();return}
  const kind=b.dataset.likeKind,target=b.dataset.likeTarget,k=key(kind,target);if(busy.has(k))return;
  const prev=counts.get(k)||{count:0,liked:false},want=!prev.liked;let ok=false;
  // 先在界面上生效，再向后端提交；失败则恢复原状。
  busy.add(k);generation++;counts.set(k,{count:Math.max(0,prev.count+(want?1:-1)),liked:want});paint();
  try{
   const c=new AbortController(),timer=setTimeout(()=>c.abort(),10000);let r;
   try{r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,target,liked:want}),signal:c.signal})}finally{clearTimeout(timer)}
   const data=await r.json();if(!r.ok)throw Error(data.error||'操作失败，请稍后再试');
   generation++;const entry={count:Number(data.count)||0,liked:data.liked!==false};counts.set(k,entry);
   local.set(k,{count:entry.count,liked:entry.liked,until:Date.now()+45000});try{sessionStorage.setItem('cloudflower-likes-local',JSON.stringify([...local]))}catch{}
   ok=true;
  }catch(err){counts.set(k,prev);busy.delete(k);paint();b.textContent=err.message||'操作失败，请稍后再试';setTimeout(paint,2500);return}
  finally{busy.delete(k);if(ok){paint();if(kind==='review')notifyReviews();else notify()}}
 });
 try{const saved=JSON.parse(localStorage.getItem('cloudflower-likes-v2')||'null');if(saved&&Array.isArray(saved.likes)){for(const x of saved.likes)if(['drama','review','seen'].includes(x.kind)&&typeof x.target==='string')counts.set(key(x.kind,x.target),{count:Number(x.count)||0,liked:!!x.liked});loaded=true}}catch{}
 try{for(const [k,o] of JSON.parse(sessionStorage.getItem('cloudflower-likes-local')||'[]'))if(o&&o.until>Date.now()){local.set(k,o);counts.set(k,{count:o.count,liked:o.liked})}}catch{}
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh,{once:true});else refresh();
 setInterval(()=>{if(!document.hidden)refresh()},120000);window.addEventListener('online',refresh);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
 return {button,refresh,count:(kind,target)=>counts.get(key(kind,target))?.count||0,liked:(kind,target)=>!!counts.get(key(kind,target))?.liked,ready:()=>loaded};
})();
