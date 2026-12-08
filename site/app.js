'use strict';
function resourceLink(name,raw){
 let url;try{url=new URL(raw);if(url.protocol!=='https:')return null}catch{return null}
 const group=document.createElement('span');group.className='resource-group';const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';link.textContent=name+' ↗';group.append(link);
 const code=url.searchParams.get('pwd');if(code){const button=document.createElement('button'),status=document.createElement('span');button.type='button';button.className='resource-copy';button.textContent='复制提取码';button.setAttribute('aria-label','复制'+name+'提取码');status.className='resource-copy-status';status.setAttribute('role','status');button.onclick=async()=>{let copied=false;try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(code);copied=true}}catch{}if(!copied){let input=document.createElement('textarea');input.value=code;input.setAttribute('readonly','');input.style.cssText='position:fixed;left:-9999px;top:0';document.body.append(input);input.select();try{copied=document.execCommand('copy')}catch{}input.remove()}if(copied){status.textContent='';button.textContent='已复制 ✓';button.setAttribute('aria-label',name+'提取码已复制');setTimeout(()=>{button.textContent='复制提取码';button.setAttribute('aria-label','复制'+name+'提取码')},2000)}else{status.textContent='请手动复制：'+code}};group.append(button,status)}return group
}

const grid=document.querySelector('#grid'), count=document.querySelector('#count'), msg=document.querySelector('#message'), more=document.querySelector('#more'), q=document.querySelector('#q'), dateFilter=document.querySelector('#date-filter');
let all=[],filtered=[],shown=0;const size=18;
const mobileView=matchMedia('(max-width:600px)'),narrowView=matchMedia('(max-width:359px)'),viewList=document.querySelector('#view-list'),viewGrid=document.querySelector('#view-grid'),viewStorageKey='cloudflower-catalog-view-v1';
let savedView=null;try{savedView=localStorage.getItem(viewStorageKey)}catch{}if(!['list','grid'].includes(savedView))savedView=null;
function setView(mode,persist=false){if(narrowView.matches){mode='list';persist=false}grid.dataset.view=mode;viewList.setAttribute('aria-pressed',String(mode==='list'));viewGrid.setAttribute('aria-pressed',String(mode==='grid'));if(persist){savedView=mode;try{localStorage.setItem(viewStorageKey,mode)}catch{}}}
function autoView(){if(!savedView)setView(mobileView.matches?'list':'grid')}
viewList.addEventListener('click',()=>setView('list',true));viewGrid.addEventListener('click',()=>setView('grid',true));if(mobileView.addEventListener)mobileView.addEventListener('change',autoView);else if(mobileView.addListener)mobileView.addListener(autoView);const restoreWidthView=()=>setView(savedView||(mobileView.matches?'list':'grid'));if(narrowView.addEventListener)narrowView.addEventListener('change',restoreWidthView);else if(narrowView.addListener)narrowView.addListener(restoreWidthView);restoreWidthView();

let dateManuallySelected=false,catalogLoaded=false,catalogVersion=null,catalogPending=false,catalogETag=null,catalogFetched=false;
let reviewRows=[],reviewById=new Map(),reviewReady=false,hasReviewData=false,reviewFetchPending=false,reviewSyncState='loading',reviewRevision=null;
// Keep the last successful public snapshot for offline fallback. Its revision
// travels with the snapshot so quota failures cannot mark old data as current.
const cacheObject=key=>{try{const x=JSON.parse(localStorage.getItem('cloudflower-'+key+'-v1'));return x&&Number.isFinite(x.at)&&x.at<=Date.now()+60000&&Array.isArray(x.value)?x:null}catch{return null}};
const cacheRead=key=>cacheObject(key)?.value||null;
const cacheWrite=(key,value,revision=null)=>{try{localStorage.setItem('cloudflower-'+key+'-v1',JSON.stringify({at:Date.now(),value,revision}));return true}catch{return false}};
async function readJSON(path){
 for(let attempt=0;attempt<2;attempt++){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  try{const r=await fetch('https://api.cloudofflower.ccwu.cc/'+path,{signal:controller.signal});if(!r.ok){const e=Error('HTTP '+r.status);e.noRetry=r.status<500;throw e}return await r.json()}
  catch(e){if(attempt||e.noRetry)throw e;await new Promise(resolve=>setTimeout(resolve,1000))}
  finally{clearTimeout(timer)}
 }
}
const savedReviewObject=cacheObject('summary-id');reviewRevision=savedReviewObject?.revision??null;
if(savedReviewObject){reviewRows=savedReviewObject.value;hasReviewData=true;reviewReady=true;reviewSyncState='updating'}
let reviewPreviews=new Map();try{const data=JSON.parse(document.querySelector('#review-bootstrap')?.textContent||'{}');if(data&&typeof data==='object'&&!Array.isArray(data))reviewPreviews=new Map(Object.entries(data))}catch{}
// 有编号的剧按编号取数据；没有编号的（登记暂时失败时）只按剧名显示基本信息。
const likeTarget=x=>x.id?'#'+x.id:x.title;
const emptyReview={reviews:[],hasReviews:false,count:0,score:null,average:null};
function reviewFor(x){if(reviewReady)return x.id?reviewById.get(x.id)||emptyReview:null;return reviewPreviews.get(x.title)||null}

const sortLabel=document.createElement('label');sortLabel.htmlFor='sort-order';sortLabel.innerHTML='<svg class="filter-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v15m-3-3 3 3 3-3M17 20V5m-3 3 3-3 3 3"/></svg>排序方式';
const sortOrder=document.createElement('select');sortOrder.id='sort-order';sortOrder.innerHTML='<option value="newest">最新更新</option><option value="rating">评分从高到低</option><option value="likes">点赞从高到低</option>';
const sortNotice=document.createElement('span');sortNotice.setAttribute('role','status');
const retryReviews=element('button','inline-retry','重试评价');retryReviews.type='button';retryReviews.hidden=true;retryReviews.addEventListener('click',refreshReviews);
dateFilter.after(sortLabel,sortOrder,sortNotice,retryReviews);
const tagSelect=document.createElement('select'),tagLabel=document.createElement('label');tagSelect.id='tag-filter';tagSelect.setAttribute('aria-label','按标签筛选');tagSelect.innerHTML='<option value="">全部标签</option>';tagLabel.htmlFor='tag-filter';tagLabel.textContent='剧集标签';sortNotice.after(tagLabel,tagSelect);let tagsById=new Map(),tagsReady=false;
const TAG_LOCAL_KEY='cloudflower-tags-local';let localTags=new Map();try{localTags=new Map(JSON.parse(sessionStorage.getItem(TAG_LOCAL_KEY)||'[]'))}catch{}
function rememberTag(id,tag,count,selected){localTags.set(JSON.stringify([id,tag]),{count,selected,until:Date.now()+90000});try{sessionStorage.setItem(TAG_LOCAL_KEY,JSON.stringify([...localTags]))}catch{}}
function overlayTags(map){for(const [key,v] of localTags){if(!v||v.until<=Date.now()){localTags.delete(key);continue}try{const [id,tag]=JSON.parse(key);let list=map.get(id);if(!list){list=[];map.set(id,list)}let x=list.find(t=>t.tag===tag);if(x){x.count=v.count;x.selected=v.selected}else list.push({tag,count:v.count,selected:v.selected})}catch{}}}
function tagList(x){return x.id?tagsById.get(x.id)||[]:[]}
async function refreshTags(){try{let r=await fetch('https://api.cloudofflower.ccwu.cc/tags?by=id');if(!r.ok)throw Error();let data=await r.json();if(!Array.isArray(data.options)||!Array.isArray(data.tags))throw Error();let chosen=tagSelect.value;tagSelect.replaceChildren(new Option('全部标签',''));for(const t of data.options)tagSelect.add(new Option(t,t));if(data.options.includes(chosen))tagSelect.value=chosen;let map=new Map();for(const t of data.tags){if(!t.id)continue;let list=map.get(t.id);if(!list){list=[];map.set(t.id,list)}let e=list.find(v=>v.tag===t.tag);if(e){e.count+=t.count;e.selected=e.selected||!!t.selected}else list.push({tag:t.tag,count:t.count,selected:!!t.selected})}overlayTags(map);tagsById=map;tagsReady=true;tagSelect.disabled=false;tagSelect.title='标签筛选会查找全部日期';if(all.length)scheduleFilter()}catch{if(!tagsReady){tagSelect.disabled=true;tagSelect.title='标签暂时无法加载';}}}
tagSelect.addEventListener('change',()=>filter());refreshTags();setInterval(()=>{if(!document.hidden)refreshTags()},300000);
// 收藏：只保存在访客自己的浏览器里。
const MARK_KEY='cloudflower-marks-v1';
let marks={fav:{},seen:{}};try{const m=JSON.parse(localStorage.getItem(MARK_KEY)||'null');if(m&&m.fav&&m.seen)marks=m}catch{}
const markKey=x=>x.id?'#'+x.id:x.title;
const markSelect=document.createElement('select');markSelect.id='mark-filter';markSelect.setAttribute('aria-label','按我的标记筛选');markSelect.innerHTML='<option value="">全部剧集</option><option value="fav">我的收藏</option><option value="seen">我看过的</option><option value="unseen">没看过的</option>';const markLabel=document.createElement('label');markLabel.htmlFor='mark-filter';markLabel.textContent='我的标记';tagSelect.after(markLabel,markSelect);markSelect.addEventListener('change',()=>filter());
function markButton(kind,x){
 const on=()=>!!marks[kind][markKey(x)],b=element('button','mark-button');b.type='button';
 const paint=()=>{const word=document.createElement('span');word.className='lbl';word.textContent=on()?'已收藏':'收藏';b.replaceChildren(on()?'★ ':'☆ ',word);b.setAttribute('aria-pressed',String(on()))};
 paint();
 b.addEventListener('click',()=>{const k=markKey(x);if(marks[kind][k])delete marks[kind][k];else marks[kind][k]=Date.now();try{localStorage.setItem(MARK_KEY,JSON.stringify(marks))}catch{}paint();if(markSelect.value)scheduleFilter()});
 return b;
}
window.addEventListener('pageshow',()=>{try{const m=JSON.parse(localStorage.getItem(MARK_KEY)||'null');if(m&&m.fav&&m.seen){marks=m;if(all.length)scheduleFilter()}}catch{}});
const CARD_TAGS=4;
function makeTags(list,x){
 const wrap=element('div','card-tags');wrap.setAttribute('aria-label','观众选择的剧集标签，点击可选择或取消');
 const sorted=list.filter(t=>t.count>0||t.selected).sort((a,b)=>b.count-a.count||a.tag.localeCompare(b.tag));
 for(const tag of sorted.slice(0,CARD_TAGS)){
  const chip=element('button','drama-tag');chip.type='button';
  const paint=()=>{chip.textContent=tag.tag+' · '+tag.count;chip.setAttribute('aria-pressed',String(!!tag.selected));chip.title=tag.selected?'已选择，再点一次取消':'点击选择这个标签';chip.setAttribute('aria-label',tag.tag+'，'+tag.count+' 次选择'+(tag.selected?'，你已选择':''))};
  paint();
  chip.addEventListener('click',async()=>{
   if(chip.dataset.busy)return;chip.dataset.busy='1';
   const prev={count:tag.count,selected:tag.selected};
   tag.selected=!prev.selected;tag.count=Math.max(0,prev.count+(tag.selected?1:-1));paint();
   try{
    const r=await fetch('https://api.cloudofflower.ccwu.cc/tags',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:x.id,tag:tag.tag,selected:tag.selected})});
    const data=await r.json().catch(()=>({}));if(!r.ok)throw Error(data.error||'操作失败，请稍后再试');
    tag.count=Number(data.count)||0;tag.selected=!!data.selected;rememberTag(x.id,tag.tag,tag.count,tag.selected);paint();
   }catch(err){tag.count=prev.count;tag.selected=prev.selected;chip.textContent=err.message||'操作失败，请稍后再试';setTimeout(paint,2500)}
   finally{delete chip.dataset.busy}
  });
  wrap.append(chip);
 }
 if(sorted.length>CARD_TAGS){const rest=element('span','tag-more','+'+(sorted.length-CARD_TAGS));rest.title='还有 '+(sorted.length-CARD_TAGS)+' 个标签，进入详情页查看';wrap.append(rest)}
 return wrap;
}

function updateSortNotice(){let status=reviewSyncState==='loading'&&reviewPreviews.size?'评价正在更新':reviewSyncState==='updating'?'评价正在更新':reviewSyncState==='stale'?'评价或目录暂未更新':reviewSyncState==='failed'?reviewPreviews.size?'评价暂未更新':'评价暂时无法加载，正在重试':' ';sortNotice.textContent=(sortOrder.value==='rating'&&reviewReady?'未评分靠后 · ':'')+(sortOrder.value==='likes'&&!CloudLikes.ready?.()?'点赞数据加载中 · ':'')+status;retryReviews.hidden=!['stale','failed'].includes(reviewSyncState);retryReviews.disabled=reviewFetchPending}

function rebuildScores(){
  reviewById.clear();
  for(const s of reviewRows){const score=s.count?s.sum/s.count:null;reviewById.set(s.id,{reviews:s.reviews||[],hasReviews:!!s.total,count:s.count||0,score,average:score==null?null:score.toFixed(1)})}
}
async function refreshReviews(){
  if(reviewFetchPending)return;reviewFetchPending=true;retryReviews.disabled=true;
  const previousState=reviewSyncState;let changed=false;
  try{
    let state=await readJSON(hasReviewData?'version':'summary?by=id');
    if(!state.ready||!hasReviewData||reviewRevision!==String(state.revision)){
      let data=Array.isArray(state.dramas)?state:await readJSON('summary?by=id');if(!Array.isArray(data.dramas))throw Error('summary');
      reviewRows=data.dramas;hasReviewData=true;changed=true;
      reviewRevision=data.ready?String(data.revision):null;cacheWrite('summary-id',reviewRows,reviewRevision);
      state=data;
    }
    reviewSyncState=state.stale||!state.ready?'stale':'fresh';
    reviewReady=true;if(changed)rebuildScores();if(all.length&&(changed||previousState!==reviewSyncState))scheduleFilter();
  }catch{if(hasReviewData)reviewReady=true;reviewSyncState=reviewReady?'stale':'failed';if(all.length&&previousState!==reviewSyncState)scheduleFilter()}finally{reviewFetchPending=false;updateSortNotice()}
}
if(!hasReviewData)fetch('summary.json').then(r=>r.ok?r.json():null).then(d=>{if(!d||!Array.isArray(d.dramas)||hasReviewData)return;reviewRows=d.dramas;hasReviewData=true;reviewReady=true;reviewRevision=d.ready&&d.revision!=null?String(d.revision):null;rebuildScores();updateSortNotice();if(all.length)scheduleFilter()}).catch(()=>{});
rebuildScores();updateSortNotice();refreshReviews();setInterval(()=>{if(!document.hidden)refreshReviews()},120000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshReviews()});window.addEventListener('online',refreshReviews);
function element(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text)e.textContent=text;return e}
function renderStars(el,value){const n=Number(value);if(!Number.isFinite(n)||n<=0||n>5){el.textContent='未评分';return}const whole=Math.floor(n),half=n%1!==0;el.setAttribute('aria-label',n+' 星，满分 5 星');el.textContent='★'.repeat(whole);if(half){let h=document.createElement('span');h.style.cssText='position:relative;display:inline-block';h.textContent='☆';let f=document.createElement('span');f.setAttribute('aria-hidden','true');f.style.cssText='position:absolute;left:0;top:0;width:50%;overflow:hidden;white-space:nowrap';f.textContent='★';h.append(f);el.append(h)}el.append(document.createTextNode('☆'.repeat(5-Math.ceil(n))))}
function dramaUrl(x){return 'drama.html?'+new URLSearchParams(x.id?{id:String(x.id)}:{title:x.title}).toString()}
function reviewPanel(data,x){
  const section=element('section','card-reviews');section.setAttribute('aria-label','本剧最新评价');
  const head=element('div','review-head');head.append(element('strong','', '💬 最新短评'));
  const hasReviews=data.hasReviews??!!data.reviews.length;const link=element('a','review-link',hasReviews?'查看全部评价 ↗':'写第一条评价 ↗');link.href=dramaUrl(x);head.append(link);section.append(head);
  const latest=data.reviews.filter(r=>r.content&&r.content.trim()).slice(0,3);
  if(!latest.length){section.append(element('p','review-empty','还没有短评，欢迎分享你的感受。'));return section}
  for(const r of latest){const row=element('div','review-snippet'),meta=element('div','review-meta');meta.append(element('span','review-author',r.author||'匿名观众'));if(r.rating){const stars=element('span','review-stars');renderStars(stars,r.rating);meta.append(stars)}if(r.time){const time=element('time','review-time');time.dateTime=r.time;time.textContent=new Date(r.time).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'});meta.append(time)}const chars=Array.from(r.content.trim());row.append(meta,element('p','review-text',chars.length>120?chars.slice(0,120).join('')+'…':chars.join('')));if(r.id)row.append(CloudLikes.button('review',r.id));section.append(row)}return section
}
function render(keep=0){if(wallMode){renderWall();return}pager.hidden=true;grid.replaceChildren();shown=0;do{append()}while(shown<Math.min(keep,filtered.length))}
function splitTitle(title){
 const lastChinese=Math.max(...Array.from(title.matchAll(/[\u3400-\u9fff]/g),m=>m.index),-1);
 if(lastChinese<0)return [title,''];
 const tail=title.slice(lastChinese+1),boundary=/\s+(?=[A-Za-z])/.exec(tail);
 if(!boundary)return [title,''];
 const at=lastChinese+1+boundary.index;return [title.slice(0,at).trim(),title.slice(at).trim()];
}
function append(){
 let cardIndex=0;
 for(const x of filtered.slice(shown,shown+size)){
  const review=reviewFor(x),url=dramaUrl(x),card=element('article','card'),posterLink=element('a','poster-link'),cover=element('div','cover');
  posterLink.href=url;posterLink.setAttribute('aria-label','查看 '+x.title+' 的详情和评价');
  if(x.image){const img=document.createElement('img');img.alt=x.title+' 海报';img.loading=shown===0&&cardIndex<2?'eager':'lazy';img.decoding='async';img.addEventListener('load',()=>cover.classList.toggle('portrait',img.naturalHeight>img.naturalWidth));if(shown===0&&cardIndex===0)img.fetchPriority='high';let fallback=!!x.thumbnail&&x.thumbnail!==x.image;img.addEventListener('error',()=>{if(fallback){fallback=false;img.src=x.image}else{img.remove();cover.append(element('span','poster-empty','☁ 暂无海报'))}});img.src=x.thumbnail||x.image;cover.append(img)}else cover.append(element('span','poster-empty','☁ 暂无海报'));
  posterLink.append(cover);card.append(posterLink);
  const body=element('div','cardbody'),heading=element('h3'),titleLink=element('a','drama-title-link');titleLink.href=url;titleLink.setAttribute('aria-label',x.title+' 的全部评价');titleLink.title=x.title;const [mainTitle,englishTitle]=x.title_zh!=null||x.title_en!=null?[x.title_zh||'',x.title_en||'']:splitTitle(x.title);titleLink.append(element('span','title-main',mainTitle),element('span','title-en',englishTitle));heading.append(titleLink);const dateLine=element('p','date',x.date||'日期未注明');if(showUpdate(x)){const badge=element('span','update-badge','UPDATE');badge.title='这部剧有更新';dateLine.append(' ',badge)}body.append(dateLine,heading);
  const tags=tagList(x);if(tags.length)body.append(makeTags(tags,x));
  body.append(element('p','card-summary',(x.description||'暂无简介').replace(/\s+/g,' ').trim()));
  const stats=element('div','card-stats'),actions=element('div','card-actions');actions.append(CloudLikes.button('drama',likeTarget(x)));if(x.id)actions.append(CloudLikes.button('seen','#'+x.id));actions.append(markButton('fav',x));
  if(review){const score=review.average?`★ ${review.average} / 5 · ${review.count} 条评分`:'☆ 暂无评分';stats.append(element('p','rating rating-live',score))}body.append(stats,actions);
  const links=element('div','card-links');for(const [name,raw] of Object.entries(x.links||{})){const group=resourceLink(name,raw);if(group)links.append(group)}if(links.childElementCount)body.append(links);

  if(review)body.append(reviewPanel(review,x));else body.append(element('p','review-empty',reviewReady?'评价信息更新中…':reviewSyncState==='failed'?'短评暂时无法加载，请重试。':'短评正在加载…'));
  card.append(body);grid.append(card);cardIndex++
 }
 shown=Math.min(shown+size,filtered.length);more.hidden=shown>=filtered.length;more.textContent='加载更多（还有 '+(filtered.length-shown)+' 部）';count.textContent=`${filtered.length} 部剧集`;msg.hidden=filtered.length>0;msg.textContent='没有找到相关剧集，试试其他关键词或日期。';updateDateNav()
}
function filter(preserve=false){if(!preserve)wallPage=1;let keep=preserve?shown:0,s=q.value.trim().toLocaleLowerCase(),tag=tagSelect.value,mark=markSelect.value;filtered=all.filter(x=>(!s||x.title.toLocaleLowerCase().includes(s)||(x.description||'').toLocaleLowerCase().includes(s)||tagList(x).some(t=>t.tag.toLocaleLowerCase().includes(s)))&&(!tag||tagList(x).some(t=>t.tag===tag))&&(!mark||(mark==='fav'?!!marks.fav[markKey(x)]:(mark==='seen')===!!(x.id&&CloudLikes.liked('seen','#'+x.id))))&&(s||tag||mark==='fav'||mark==='seen'||!dateFilter||dateFilter.value==='all'||(x.date||'undated')===dateFilter.value));if(sortOrder.value==='likes'&&CloudLikes.ready?.())filtered.sort((a,b)=>CloudLikes.count('drama',likeTarget(b))-CloudLikes.count('drama',likeTarget(a)));if(sortOrder.value==='rating'&&reviewReady)filtered.sort((a,b)=>{let x=reviewFor(a)?.score,y=reviewFor(b)?.score;return x==null?(y==null?0:1):y==null?-1:y-x});render(keep)}
const dateNav=element('div','date-nav'),prevDay=element('button','date-nav-btn'),allDays=element('button','date-nav-btn','查看全部日期'),nextDay=element('button','date-nav-btn');
prevDay.type=allDays.type=nextDay.type='button';dateNav.hidden=true;dateNav.append(prevDay,allDays,nextDay);document.querySelector('.more').after(dateNav);
const dateList=()=>[...dateFilter.options].map(o=>o.value).filter(v=>v!=='all');
const dateText=v=>v==='undated'?'日期未注明':v;
function stepDate(step){const list=dateList(),target=list[list.indexOf(dateFilter.value)+step];if(!target)return;dateManuallySelected=true;dateFilter.value=target;q.value='';filter();document.querySelector('.listings').scrollIntoView({behavior:'smooth',block:'start'})}
prevDay.addEventListener('click',()=>stepDate(1));nextDay.addEventListener('click',()=>stepDate(-1));
allDays.addEventListener('click',()=>{dateManuallySelected=true;dateFilter.value='all';filter();document.querySelector('.listings').scrollIntoView({behavior:'smooth',block:'start'})});
function updateDateNav(){
 const list=dateList(),i=list.indexOf(dateFilter.value),single=i>=0&&!q.value.trim()&&!tagSelect.value&&!['fav','seen'].includes(markSelect.value);
 dateNav.hidden=!single||shown<filtered.length;
 if(!single)return;
 count.textContent=dateText(list[i])+' 更新 '+filtered.length+' 部';
 prevDay.hidden=i>=list.length-1;nextDay.hidden=i<=0;
 if(!prevDay.hidden)prevDay.textContent='← 更早：'+dateText(list[i+1]);
 if(!nextDay.hidden)nextDay.textContent='更新：'+dateText(list[i-1])+' →';
}
// 记住浏览位置：从详情页返回或点浏览器后退时，恢复日期、搜索、排序和滚动位置。
const VIEW_KEY='cloudflower-view-state-v1';
let pendingView=null;
try{const nav=performance.getEntriesByType('navigation')[0],back=(nav&&nav.type==='back_forward')||/drama\.html/.test(document.referrer),s=JSON.parse(sessionStorage.getItem(VIEW_KEY)||'null');if(back&&s&&Date.now()-s.at<1800000)pendingView=s}catch{}
function saveView(){try{sessionStorage.setItem(VIEW_KEY,JSON.stringify({at:Date.now(),date:dateFilter.value,q:q.value,sort:sortOrder.value,mark:markSelect.value,shown,y:window.scrollY}))}catch{}}
window.addEventListener('pagehide',saveView);document.addEventListener('visibilitychange',()=>{if(document.hidden)saveView()});
const hasDate=v=>[...dateFilter.options].some(o=>o.value===v);
if(pendingView){q.value=pendingView.q||'';sortOrder.value=pendingView.sort||'newest';markSelect.value=pendingView.mark||'';if(hasDate(pendingView.date)){dateFilter.value=pendingView.date;dateManuallySelected=true}}
function restoreView(){
 if(!pendingView||catalogPartial)return;
 const v=pendingView;pendingView=null;
 if(hasDate(v.date)&&dateFilter.value!==v.date){dateFilter.value=v.date;dateManuallySelected=true}
 filter();while(shown<Math.min(v.shown||0,filtered.length))append();
 requestAnimationFrame(()=>window.scrollTo(0,v.y||0));
}
// —— 全部剧集：海报墙，分页，每部剧只出现一次 ——
const WALL_SIZE=48;let wallMode=false,wallPage=1;
const pager=element('nav','wall-pager');pager.setAttribute('aria-label','分页');pager.hidden=true;document.querySelector('.more').after(pager);
function wallItems(){const seen=new Set();return filtered.filter(x=>{const k=x.id?'#'+x.id:x.title;if(seen.has(k))return false;seen.add(k);return true})}
function wallCard(x){
 const review=reviewFor(x),card=element('article','wall-card'),link=element('a','wall-poster'),box=element('div','cover');
 link.href=dramaUrl(x);link.setAttribute('aria-label','查看 '+x.title+' 的详情和评价');
 if(x.image){const img=document.createElement('img');img.alt=x.title+' 海报';img.loading='lazy';img.decoding='async';let fb=!!x.thumbnail&&x.thumbnail!==x.image;img.addEventListener('error',()=>{if(fb){fb=false;img.src=x.image}else{img.remove();box.append(element('span','poster-empty','☁ 暂无海报'))}});img.src=x.thumbnail||x.image;box.append(img)}else box.append(element('span','poster-empty','☁ 暂无海报'));
 link.append(box);
 const [zh,en]=x.title_zh!=null||x.title_en!=null?[x.title_zh||'',x.title_en||'']:splitTitle(x.title);
 const title=element('a','wall-title',zh||x.title);title.href=link.href;title.title=x.title;card.append(link,title);
 if(en)card.append(element('p','wall-en',en));
 if(review&&review.average)card.append(element('p','wall-meta','★ '+review.average+'（'+review.count+' 条评分）'));
 return card;
}
function renderWall(){
 const list=wallItems(),pages=Math.max(1,Math.ceil(list.length/WALL_SIZE));wallPage=Math.min(Math.max(1,wallPage),pages);
 grid.replaceChildren(...list.slice((wallPage-1)*WALL_SIZE,wallPage*WALL_SIZE).map(wallCard));
 shown=filtered.length;more.hidden=true;count.textContent='共 '+list.length+' 部 · 第 '+wallPage+'/'+pages+' 页';
 msg.hidden=list.length>0;msg.textContent='没有找到相关剧集，试试其他关键词。';
 pager.hidden=pages<2;pager.replaceChildren();
 const go=(label,page,current,disabled)=>{const b=element('button','pager-btn',label);b.type='button';if(current)b.setAttribute('aria-current','page');b.disabled=!!disabled;b.addEventListener('click',()=>{wallPage=page;renderWall();document.querySelector('.listings').scrollIntoView({behavior:'smooth',block:'start'})});return b};
 pager.append(go('上一页',wallPage-1,false,wallPage<=1));
 let prev=0;for(const n of [...new Set([1,2,wallPage-1,wallPage,wallPage+1,pages-1,pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b)){if(n-prev>1)pager.append(element('span','pager-gap','·'));pager.append(go(String(n),n,n===wallPage));prev=n}
 pager.append(go('下一页',wallPage+1,false,wallPage>=pages));
}
const modeBar=element('div','mode-tabs'),modeLatest=element('button','mode-tab','最新更新'),modeWall=element('button','mode-tab','全部剧集');
modeLatest.type=modeWall.type='button';modeLatest.setAttribute('aria-pressed','true');modeWall.setAttribute('aria-pressed','false');
modeBar.append(modeLatest,modeWall);document.querySelector('.date-controls').before(modeBar);
function setMode(wall){
 wallMode=wall;document.body.classList.toggle('wall-mode',wall);grid.classList.toggle('wall',wall);
 modeWall.setAttribute('aria-pressed',String(wall));modeLatest.setAttribute('aria-pressed',String(!wall));
 tagSelect.value='';if(typeof markSelect!=='undefined')markSelect.value='';
 if(wall){dateManuallySelected=true;dateFilter.value='all'}
 else{const first=[...dateFilter.options].map(o=>o.value).find(v=>v!=='all');dateManuallySelected=false;if(first)dateFilter.value=first}
 try{sessionStorage.setItem('cloudflower-mode',wall?'wall':'latest')}catch{}
 wallPage=1;filter();
}
modeLatest.addEventListener('click',()=>{if(location.hash==='#all')history.replaceState(null,'',location.pathname+location.search);setMode(false)});
modeWall.addEventListener('click',()=>setMode(true));
window.addEventListener('hashchange',()=>{if(location.hash==='#all')setMode(true)});
// 目录更新后，如果访客停留在较早的日期，提示有新的更新。
const updateBanner=element('button','update-banner');updateBanner.type='button';updateBanner.hidden=true;document.querySelector('.date-controls').before(updateBanner);
let knownNewest=null;
updateBanner.addEventListener('click',()=>{
 updateBanner.hidden=true;
 if(typeof setMode==='function'&&wallMode){setMode(false);return}
 const first=[...dateFilter.options].map(o=>o.value).find(v=>v!=='all');if(!first)return;
 dateManuallySelected=false;dateFilter.value=first;q.value='';filter();
 document.querySelector('.listings').scrollIntoView({behavior:'smooth',block:'start'});
});
let renderQueued=false;
function scheduleFilter(){if(renderQueued)return;renderQueued=true;requestAnimationFrame(()=>{renderQueued=false;filter(true)})}
let searchTimer;const scheduleSearch=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>filter(),120)};document.querySelector('#search-form').addEventListener('submit',e=>{e.preventDefault();clearTimeout(searchTimer);filter()});q.addEventListener('input',e=>{if(!e.isComposing)scheduleSearch()});q.addEventListener('compositionend',scheduleSearch);if(dateFilter)dateFilter.addEventListener('change',()=>{dateManuallySelected=true;q.value='';filter()});more.addEventListener('click',append);sortOrder.addEventListener('change',()=>{updateSortNotice();filter()});document.addEventListener('cloudlikeschange',()=>{updateSortNotice();if((sortOrder.value==='likes'||(markSelect.value==='unseen'||markSelect.value==='seen'))&&all.length)scheduleFilter()});
const retryCatalog=element('button','inline-retry catalog-retry','重试加载目录');retryCatalog.type='button';retryCatalog.hidden=true;msg.after(retryCatalog);retryCatalog.addEventListener('click',loadCatalog);
let catalogPartial=false;
// 同一编号的多次发布：被更晚的完整版或范围更大的发布覆盖的旧发布不在首页显示；较新的发布带 UPDATE 标志。
const UPDATE_DAYS=7;
let updatedItems=new WeakSet();
function epRange(t){let m=/[（(]\s*(?:更新)?\s*(\d+)\s*[-–—~至到]\s*(\d+)\s*(?:集|话)?\s*[)）]/.exec(t||'');if(m)return [Number(m[1]),Number(m[2])];m=/[（(]\s*更新[到至]\s*(\d+)\s*(?:集|话)?\s*[)）]/.exec(t||'');return m?[1,Number(m[1])]:null}
function prepareCatalog(items){
 const groups=new Map(),hidden=new Set();updatedItems=new WeakSet();
 for(const x of items){if(!x.id)continue;let g=groups.get(x.id);if(!g){g=[];groups.set(x.id,g)}g.push(x)}
 for(const g of groups.values()){
  if(g.length<2)continue;
  const sorted=[...g].sort((a,b)=>(a.date||'').localeCompare(b.date||'')||(a.added_at||'').localeCompare(b.added_at||''));
  sorted.forEach((x,i)=>{
   if(i>0)updatedItems.add(x);
   const rx=epRange(x.title);
   if(sorted.slice(i+1).some(y=>{const ry=epRange(y.title);return !ry||(rx?ry[0]<=rx[0]&&ry[1]>=rx[1]:ry[0]===1)}))hidden.add(x);
  });
 }
 return items.filter(x=>!hidden.has(x));
}
const showUpdate=x=>updatedItems.has(x)&&x.date&&Date.now()-Date.parse(x.date)<UPDATE_DAYS*864e5;
function applyCatalog(items,version,partial=false){
  const previousDate=dateFilter.value;all=prepareCatalog(items);catalogVersion=version;catalogLoaded=true;catalogPartial=partial;
  if(!partial){
    const dates=[...new Set(all.map(x=>x.date||'undated'))].sort((a,b)=>a==='undated'?1:b==='undated'?-1:b.localeCompare(a));
    dateFilter.replaceChildren();const allDates=element('option','','全部日期');allDates.value='all';dateFilter.append(allDates);
    for(const date of dates){const opt=element('option','',date==='undated'?'日期未注明':date);opt.value=date;dateFilter.append(opt)}
    dateFilter.value=dateManuallySelected&&(previousDate==='all'||dates.includes(previousDate))?previousDate:(dates[0]||'all');
    const newest=dates.find(d=>d!=='undated')||null;
    if(knownNewest&&newest&&newest>knownNewest&&dateFilter.value!==newest){updateBanner.textContent='有新更新（'+newest+'），点此查看';updateBanner.hidden=false}
    else if(dateFilter.value===newest)updateBanner.hidden=true;
    if(newest)knownNewest=newest;
  }
  document.querySelector('#updated').textContent='最近同步：'+new Date(version).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai'});
  filter(true);
  restoreView();
}
async function fetchJSON(url,timeout=30000){const c=new AbortController(),t=setTimeout(()=>c.abort(),timeout);try{const r=await fetch(url,{cache:'no-cache',signal:c.signal});if(!r.ok)throw Error('HTTP '+r.status);return await r.json()}finally{clearTimeout(t)}}
async function withRetry(fn){let last;for(const wait of [0,2000,5000,10000,20000]){if(wait)await new Promise(r=>setTimeout(r,wait));try{return await fn()}catch(e){last=e}}throw last}
// 目录分块加载：从最新的一块开始，下载一块显示一块；单块失败只重试这一块。
async function loadCatalog(){
 if(catalogPending)return;catalogPending=true;retryCatalog.hidden=true;
 if(!catalogLoaded){msg.hidden=false;msg.textContent='目录正在加载…'}
 let items=[],total=0;
 try{
  const index=await withRetry(()=>fetchJSON('catalog/index.json',15000));
  if(!index||!Array.isArray(index.chunks)||!index.generated)throw Error('invalid index');
  // 网站代码已更新而当前页面还是旧版本：自动重新加载一次。
  const pageBuild=document.querySelector('meta[name="cf-build"]')?.content||'';
  if(index.build&&pageBuild&&index.build!==pageBuild){
   let tried=null;try{tried=sessionStorage.getItem('cloudflower-reloaded')}catch{}
   if(tried!==index.build){try{sessionStorage.setItem('cloudflower-reloaded',index.build)}catch{}location.replace(location.pathname+'?b='+encodeURIComponent(index.build)+location.hash);return}
  }
  catalogFetched=true;total=index.total||0;
  if(catalogVersion&&index.generated<catalogVersion){catalogStatus.textContent='';return}
  if(index.generated===catalogVersion&&!catalogPartial){catalogStatus.textContent='';return}
  for(const c of index.chunks){
   const part=await withRetry(()=>fetchJSON('catalog/'+c.key+'.json'));
   if(!part||!Array.isArray(part.items))throw Error('invalid chunk');
   items=items.concat(part.items);
   if(items.length<total){
    catalogStatus.textContent='正在加载全部剧集：'+items.length+' / '+total;
    if(catalogPartial||!catalogLoaded)applyCatalog(items,index.generated,true);
    cacheWrite('catalog-part',items,index.generated);
   }
  }
  applyCatalog(items,index.generated);cacheWrite('catalog-lite',items,index.generated);catalogStatus.textContent='';
 }catch{
  if(!catalogLoaded||catalogPartial){
   catalogStatus.textContent=items.length?'网络较慢，已加载 '+items.length+(total?' / '+total:'')+' 部，其余暂时没有加载出来。':'网络较慢，全部剧集暂时没有加载出来。';
   retryCatalog.hidden=false;
   if(!catalogLoaded){count.textContent='';msg.hidden=false;msg.textContent='目录暂时无法加载，请检查网络后重试。'}
  }else catalogStatus.textContent='';
 }finally{catalogPending=false}
}
const catalogStatus=element('span','catalog-status');catalogStatus.setAttribute('role','status');document.querySelector('.view-controls').before(catalogStatus,retryCatalog);
const savedCatalog=cacheObject('catalog-lite');
let bootstrap=null;try{bootstrap=JSON.parse(document.querySelector('#catalog-bootstrap')?.textContent||'null')}catch{}
const validSnapshot=x=>x&&Array.isArray(x.items)&&typeof x.generated==='string'&&!Number.isNaN(Date.parse(x.generated));
const savedSnapshot=savedCatalog?{items:savedCatalog.value,generated:savedCatalog.revision}:null;
const useSaved=validSnapshot(savedSnapshot)&&(!validSnapshot(bootstrap)||savedSnapshot.generated>=bootstrap.generated);
const initial=useSaved?savedSnapshot:bootstrap;
if(validSnapshot(initial))applyCatalog(initial.items,initial.generated,!useSaved&&!!bootstrap.partial);
loadCatalog();setInterval(()=>{if(!document.hidden)loadCatalog()},300000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadCatalog()});window.addEventListener('online',loadCatalog);
window.addEventListener('pageshow',e=>{if(e.persisted)loadCatalog()});

{let startWall=location.hash==='#all';try{startWall=startWall||sessionStorage.getItem('cloudflower-mode')==='wall'}catch{}if(startWall)setMode(true)}
