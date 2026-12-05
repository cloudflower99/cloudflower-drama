import os, json, time, re, pathlib, urllib.request, urllib.error, urllib.parse, http.client, shutil, datetime, unicodedata, random
TOKEN=os.environ.get('NOTION_TOKEN')
if not TOKEN: raise SystemExit('Missing NOTION_TOKEN repository secret')
ROOT='41a26fd4d86d80e5ac94e79d297e626a'
ARCHIVE='18826fd4d86d82fdb03001c08cafbf5c'
BASE='https://api.notion.com/v1/'
out=pathlib.Path('site'); images=out/'covers'; images.mkdir(exist_ok=True)
cache_dir=pathlib.Path('.sync-cache'); cache_dir.mkdir(exist_ok=True)
cache_file=cache_dir/'manifest.json'
try:
    cache=json.loads(cache_file.read_text(encoding='utf-8')) if cache_file.exists() else {}
    if cache.get('version') != 3: cache={'images':cache.get('images',{})}
except (ValueError,OSError): cache={}
page_cache=cache.get('pages',{}); image_cache=cache.get('images',{})
raw_drama_names=cache.get('drama_names',{})
drama_names={k:v for k,v in raw_drama_names.items() if isinstance(k,str) and isinstance(v,dict)} if isinstance(raw_drama_names,dict) else {}
raw_drama_ids=cache.get('drama_ids',{})
drama_ids={k:v for k,v in raw_drama_ids.items() if isinstance(k,str) and type(v) is int and v>0} if isinstance(raw_drama_ids,dict) else {}

def use_cached_drama_ids(items, known):
    missing=0
    for item in items:
        item.pop('id',None)
        value=known.get(item.get('_block_id'))
        if type(value) is int and value>0: item['id']=value
        else: missing+=1
    print('警告：登记或选项同步不可用，使用缓存编号；未获得编号',missing,'条',flush=True)

headers={'Authorization':'Bearer '+TOKEN,'Notion-Version':'2022-06-28'}
last=0

def request(url, headers=None, method='GET', data=None):
    global last
    for attempt in range(6):
        if headers:
            wait=.36-(time.monotonic()-last)
            if wait>0: time.sleep(wait)
            last=time.monotonic()
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers=headers or {},method=method,data=data),timeout=45) as r: return r.read(),r.headers
        except (urllib.error.HTTPError,urllib.error.URLError,TimeoutError,ConnectionError,http.client.HTTPException) as e:
            delay=min(2**attempt,30)
            if isinstance(e,urllib.error.HTTPError):
                if e.code not in (429,529,500,502,503,504): raise
                if e.code in (429,529):
                    try: info=json.loads(e.read())
                    except (ValueError,UnicodeDecodeError): info={}
                    reason=info.get('additional_data',{}).get('rate_limit_reason','unknown')
                    raw=e.headers.get('Retry-After')
                    try: delay=max(0,float(raw)) if raw is not None else delay
                    except (ValueError,TypeError): pass
                    print(f'Notion 限流: HTTP {e.code}, reason={reason}, Retry-After={raw}',flush=True)
                    if reason=='public_api_request_blocked': raise RuntimeError('Notion 已限制该连接的 API 访问，请联系 Notion 支持') from None
                    if delay>600: raise RuntimeError(f'Notion 要求等待 {delay} 秒，请稍后重试') from None
            if attempt==5: raise
            print(f'等待 {delay} 秒后重试',flush=True)
            time.sleep(delay+0.25)

def children(block):
    all=[]; cursor=None
    while True:
        url=BASE+'blocks/'+block+'/children?page_size=100'+('&start_cursor='+cursor if cursor else '')
        data=json.loads(request(url,headers)[0]); all.extend(data['results'])
        if not data.get('has_more'): return all
        cursor=data['next_cursor']

def text(b):
    return ''.join(t.get('plain_text','') for t in b.get(b['type'],{}).get('rich_text',[]))

def image(block):
    if 'image' not in block:
        block=dict(block); block['image']={'type':'external','external':{'url':block['_src']}}
    old=image_cache.get(block['id'],{}); old_path=out/old.get('path','__missing__')
    if old.get('stamp')==block.get('last_edited_time') and old_path.is_file(): return old['path']
    obj=block['image']; kind=obj.get('type'); src=obj.get(kind,{}).get('url')
    if not src or not src.startswith('https://'): raise RuntimeError('Missing image URL for block '+block['id'])
    try:
        body,h=request(src); typ=h.get_content_type(); ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif'}.get(typ)
        if body.startswith(b'\xff\xd8\xff'): ext='jpg'
        elif body.startswith(b'\x89PNG\r\n\x1a\n'): ext='png'
        elif body.startswith((b'GIF87a',b'GIF89a')): ext='gif'
        elif body[:4]==b'RIFF' and body[8:12]==b'WEBP': ext='webp'
        if not ext or len(body)>15000000: raise ValueError('unsupported image: '+typ+' ('+str(len(body))+' bytes)')
        name=block['id']+'.'+ext; (images/name).write_bytes(body); path='covers/'+name; image_cache[block['id']]={'stamp':block.get('last_edited_time'),'path':path}; return path
    except Exception as e:
        raise RuntimeError('Cover download failed for block '+block['id']+'; refusing to publish incomplete data') from e

def parse_group(group, default_date=''):
    columns=children(group['id']); blocks=[]
    for col in columns:
        if col['type']=='column': blocks.extend(children(col['id']))
    title=next((text(b).strip() for b in blocks if b['type'] in ('heading_1','heading_2','heading_3')), '')
    if not title: return None
    paras=[b for b in blocks if b['type']=='paragraph']; date=default_date; rating=''; description=[]; links={}
    for b in paras:
        s=text(b).strip(); matches=re.search(r'(?:更新日期|视频发布日期)\s*[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})日',s)
        if matches: date='%04d-%02d-%02d'%tuple(map(int,matches.groups()));continue
        if '观众评分' in s: rating=s;continue
        for t in b.get('paragraph',{}).get('rich_text',[]):
            u=t.get('href') or ((t.get('text') or {}).get('link') or {}).get('url')
            label=t.get('plain_text','')
            if u and label in ('百度网盘','夸克网盘','迅雷网盘') and u.startswith('https://'): links[label]=u
        if re.fullmatch(r'https://\S+\.(?:jpe?g|png|webp|gif)(?:\?\S*)?',s): continue
        if s and not s.startswith('📥'): description.append(s)
    img=next((b for b in blocks if b['type']=='image'),None)
    if not img:
        for b in blocks:
            o=b.get(b['type'],{}) if isinstance(b.get(b['type']),dict) else {}
            cand=o.get('url') or ''
            if not cand and b['type'] in ('paragraph','embed','bookmark','link_preview'):
                m=re.search(r'https://\S+?\.(?:jpe?g|png|webp|gif)(?:\?\S*)?',text(b) if b['type']=='paragraph' else '')
                cand=m.group(0) if m else ''
            if not cand:
                for t in o.get('rich_text',[]) if isinstance(o,dict) else []:
                    u=t.get('href') or ((t.get('text') or {}).get('link') or {}).get('url') or ''
                    if re.search(r'\.(?:jpe?g|png|webp|gif)(?:\?|$)',u): cand=u;break
            if cand.startswith('https://') and re.search(r'\.(?:jpe?g|png|webp|gif)(?:\?|$)',cand):
                img={'id':b['id'],'_src':cand,'last_edited_time':b.get('last_edited_time')};break
    return {'_block_id':group['id'],'title':title,'date':date,'rating':rating,'description':'\n\n'.join(description),'links':links,'image':image(img) if img else '', 'added_at': group.get('created_time','') if group.get('created_time','') >= '2026-11-17T03:40:00Z' else ''}

def parse_page(page, default_date=''):
    records=[]
    for group in children(page):
        if group['type']=='column_list':
            item=parse_group(group,default_date)
            if item: records.append(item)
    return records

def stale(ts, now, hours=24):
    try: age=now-datetime.datetime.fromisoformat(ts)
    except (ValueError,TypeError): return True
    if os.environ.get('REFRESH_SCOPE','').strip(): return False
    limit=datetime.timedelta(hours=6 if hours==1 else 168)
    return age>=limit or (age>=limit/2 and random.random()<0.05)

def covers_exist(entries):
    return all(not e.get('image') or (out/e['image']).is_file() for e in entries)

def normalized(value):
    return ''.join(c for c in unicodedata.normalize('NFKC', str(value)).lower() if not c.isspace() and unicodedata.category(c)[0] not in ('P','S'))

def drama_post(path, body):
    secret=os.environ.get('ADMIN_SYNC_SECRET','');base=os.environ.get('ADMIN_DRAMAS_URL','https://api.cloudofflower.ccwu.cc/admin/dramas').rstrip('/')
    if not secret:raise ValueError('missing secret')
    u=urllib.parse.urlsplit(base)
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.query or u.fragment:raise ValueError('invalid registration URL')
    if os.environ.get('DRAMA_OPTIONS_DRY_RUN')=='1' and u.hostname=='api.cloudofflower.ccwu.cc':raise ValueError('dry run cannot access production registry')
    req=urllib.request.Request(base+path,data=json.dumps(body,ensure_ascii=False).encode(),method='POST',headers={'Authorization':'Bearer '+secret,'Content-Type':'application/json','User-Agent':'cloudflower-site-sync/1.0'})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req,timeout=120) as response:return json.load(response)
        except urllib.error.HTTPError as e:
            if e.code!=503 or attempt==4:raise
            time.sleep(min(5*(2**attempt),30))

def registry_error(e):
    if not isinstance(e,urllib.error.HTTPError):return type(e).__name__
    text=''
    try:
        data=json.loads(e.read(2048).decode('utf-8','replace'))
        if isinstance(data,dict) and isinstance(data.get('error'),str):text=data['error']
    except Exception:pass
    secret=os.environ.get('ADMIN_SYNC_SECRET','')
    if secret:text=text.replace(secret,'[redacted]')
    text=re.sub(r'(?i)Bearer\s+\S+|(?:secret_|ntn_)[A-Za-z0-9_-]+|[A-Za-z0-9]{40,}','[redacted]',text)[:200]
    return 'HTTP '+str(e.code)+((': '+text) if text else '')

def register_items(items):
    try:
        body=[{'block_id':x['_block_id'],'title':x['title'],'title_norm':title_normalized(x['title']),'has_progress':has_progress(x['title']),'date':x['date'],'desc_sig':normalized(x.get('description',''))[:40],'option':None} for x in sorted(items,key=lambda v:(v['date'],v.get('added_at',''),v['_block_id']))]
        result=drama_post('',body); ids={x['block_id']:x['id'] for x in result['entries']}; names={x['block_id']:{k:x[k] for k in ('title_zh','title_en') if isinstance(x.get(k),str) and x[k]} for x in result['entries']}; dramas=result['dramas']; options=result['options']
        if len(ids)!=len(items) or any(x['_block_id'] not in ids or type(ids[x['_block_id']]) is not int or ids[x['_block_id']]<1 for x in items) or not isinstance(dramas,list) or not isinstance(options,list):raise ValueError('invalid registry result')
        known={d['id'] for d in dramas if not d.get('merged_into')}
        if not set(ids.values())<=known:raise ValueError('invalid registry groups')
        print('编号统计：',json.dumps(result.get('stats',{}),ensure_ascii=False),'未获得编号 0 条',flush=True)
        print('需人工确认：',json.dumps(result.get('needs_review',[]),ensure_ascii=False),flush=True)
        return ids,dramas,options,names
    except Exception as e:
        print('警告：登记不可用，保持原目录：',registry_error(e),flush=True);return None

# Strip only fully recognized parenthesized progress markers; titles themselves are never rewritten.
_PROGRESS=re.compile(r'\(\s*(?:(?:(?:更新(?:到|至)?|全)\s*)?\d+\s*(?:集|话|話)?\s*[-–—~至到]\s*\d+\s*(?:集|话|話)?|更新(?:到|至)\s*\d+\s*(?:集|话|話)?|连载(?:中)?|已?完结|全\s*[0-9一二三四五六七八九十百]+\s*集)\s*\)',re.I)
def title_normalized(value):
    return normalized(_PROGRESS.sub('',unicodedata.normalize('NFKC',str(value))))
def has_progress(value):
    return bool(_PROGRESS.search(unicodedata.normalize('NFKC',str(value))))

def sync_review_options(items, ids, dramas, stored_options):
    dry=os.environ.get('DRAMA_OPTIONS_DRY_RUN')=='1';review_db='00a26fd4d86d827d959a010d5a9d4f12'
    def option_name(title):return title.replace(',', '，')
    def notion_json(path,method='GET',body=None):
        if dry and method!='GET':raise RuntimeError('演练模式禁止写入 Notion')
        hdr=dict(headers);payload=None
        if body is not None:hdr['Content-Type']='application/json';payload=json.dumps(body,ensure_ascii=False).encode()
        return json.loads(request(BASE+path,hdr,method=method,data=payload)[0])
    def get_options():
        schema=notion_json('databases/'+review_db);result=schema.get('properties',{}).get('评论的剧',{}).get('select',{}).get('options')
        if not isinstance(result,list) or len(result)<100:raise RuntimeError('评价选项读取不完整')
        return [o['name'] for o in result if isinstance(o,dict) and isinstance(o.get('name'),str)]
    all_names=get_options()
    url=os.environ.get('REVIEW_OPTIONS_URL','https://api.cloudofflower.ccwu.cc/options')
    u=urllib.parse.urlsplit(url)
    if u.scheme!='https' or not u.hostname or u.username or u.password or u.query or u.fragment:raise ValueError('invalid options URL')
    if dry and u.hostname=='api.cloudofflower.ccwu.cc':raise ValueError('dry run cannot access production options')
    def fetch_options(refresh=False):
        option_headers={'Origin':'https://aishort.cloudofflowers.com','User-Agent':'cloudflower-site-sync/1.0'}
        if dry and os.environ.get('REVIEW_OPTIONS_TEST_KEY'):option_headers['X-Isolated-Test-Key']=os.environ['REVIEW_OPTIONS_TEST_KEY']
        req=urllib.request.Request(url+('?refresh=1' if refresh else ''),headers=option_headers)
        with urllib.request.urlopen(req,timeout=20) as response:data=json.load(response)
        if not isinstance(data.get('options'),list) or not isinstance(data.get('hidden_options',[]),list):raise ValueError('invalid options result')
        return data
    data=fetch_options(); hidden=set(data.get('hidden_options',[]))
    names=[n for n in all_names if n not in hidden];norm_names=[title_normalized(n) for n in names];raw_names=[normalized(n) for n in names]
    groups={}
    for x in sorted(items,key=lambda x:(x['date'],x.get('added_at',''),x['_block_id'])):groups.setdefault(ids[x['_block_id']],[]).append(x)
    details={d['id']:d for d in dramas};owners={o['option']:o['drama_id'] for o in stored_options}; group_has={o['drama_id'] for o in stored_options}
    title_norms={i:{title_normalized(x['title']) for x in rows} for i,rows in groups.items()}
    proposals=[];to_create=[];warnings=[]
    for ident,rows in groups.items():
        candidate_seen=False
        for x in rows:
            title=x['title'].strip();t=title_normalized(title);raw=normalized(title)
            direct=[names[j] for j,n in enumerate(raw_names) if n==raw]
            canonical=[names[j] for j,n in enumerate(norm_names) if n==t]
            prefix=[names[j] for j,n in enumerate(norm_names) if len(n)>=4 and t.startswith(n) and sum(any(v.startswith(n) for v in ts) for ts in title_norms.values())==1 and sum(v.startswith(n) for v in norm_names)==1]
            candidates=direct if direct else canonical if canonical else prefix
            if len(candidates)==1:
                candidate_seen=True;candidate=candidates[0];owner=owners.get(candidate)
                if owner is not None and owner!=ident:warnings.append((title,'候选选项已属于其他剧'))
                elif owner is None:owners[candidate]=ident;group_has.add(ident);proposals.append({'id':ident,'option':candidate})
            elif candidates or any(len(n)>=4 and (t.startswith(n) or n.startswith(t)) for n in norm_names):candidate_seen=True;warnings.append((title,'评价选项候选不唯一或需人工核对'))
        if ident not in group_has and not candidate_seen:
            title=rows[-1]['title'].strip();t=title_normalized(title);n=option_name(title)
            if n in hidden:warnings.append((title,'评价选项已隐藏，不自动分配或创建'))
            elif sum(t in ts for ts in title_norms.values())>1:warnings.append((title,'同名不同编号，不自动新建共用选项'))
            elif len(n)>100 or n in owners:warnings.append((title,'选项名称过长或已归属其他剧'))
            else:owners[n]=ident;to_create.append((ident,title,n))
    if len(to_create)>200:raise RuntimeError('需新建的评价选项过多')
    if not dry:
        for ident,title,n in to_create:
            page=notion_json('pages','POST',{'parent':{'database_id':review_db},'properties':{'标题':{'title':[{'text':{'content':'系统配置临时条目（请勿评价）'}}]},'评论的剧':{'select':{'name':n}}}})
            notion_json('pages/'+page['id'],'PATCH',{'archived':True})
        if to_create:
            all_names=get_options()
            if not all(n in all_names for _,_,n in to_create):raise RuntimeError('无法确认新评价选项')
            proposals.extend({'id':i,'option':n} for i,_,n in to_create)
    for attempt in range(10):
        try:
            data=fetch_options(refresh=not dry)
            hidden=set(data.get('hidden_options',[]))
            if all(name in data['options'] or name in hidden for name in all_names):break
        except Exception as e:print('评价选项同步重试：',type(e).__name__,flush=True)
        time.sleep(3)
    else:raise RuntimeError('评价和标签选项未同步')
    proposals=[p for p in proposals if p['option'] not in hidden]
    result=drama_post('/options',proposals)
    if not isinstance(result.get('assignments'),list) or not isinstance(result.get('conflicts'),list):raise ValueError('invalid option result')
    print('评价选项', '只读演练' if dry else '已同步','待创建',len(to_create),'候选需确认',len(warnings),'归属冲突',len(result['conflicts']),flush=True)
    if warnings:print('选项待确认：',json.dumps(warnings,ensure_ascii=False),flush=True)
    if result['conflicts']:print('选项归属冲突：',json.dumps(result['conflicts'],ensure_ascii=False),flush=True)


now=datetime.datetime.now(datetime.timezone.utc)
home_groups=cache.get('home_groups',{}); updated_home={}; home=[]
for group in children(ROOT):
    if group['type']!='column_list': continue
    old=home_groups.get(group['id'],{}); entry=old.get('entry')
    refresh=(not entry or old.get('source_stamp')!=group.get('last_edited_time') or stale(old.get('refreshed_at',''),now) or not covers_exist([entry]))
    if refresh:
        entry=parse_group(group)
        if not entry: raise SystemExit('Cannot parse home resource; refusing to publish incomplete catalog: '+group['id'])
        updated_home[group['id']]={'source_stamp':group.get('last_edited_time'),'refreshed_at':now.isoformat(),'entry':entry}
        print('Home:',entry['title'],'refreshed',flush=True)
    else:
        updated_home[group['id']]=old
        print('Home:',entry['title'],'cached',flush=True)
    home.append(entry)
archive_pages=[x for x in children(ARCHIVE) if x['type']=='child_page' and re.match(r'^\d{4}-\d{2}-\d{2} 剧集$', x['child_page']['title'])]
if len(archive_pages)<50: raise SystemExit('Archive looks incomplete: fewer than 50 daily pages; refusing to publish.')
items=home[:]; updated_pages={}
recent_days=set(sorted((p['child_page']['title'][:10] for p in archive_pages),reverse=True)[:2])
for p in archive_pages:
    day=p['child_page']['title'][:10]; old=page_cache.get(p['id'],{}); entries=old.get('entries',[])
    needs_refresh=(not entries or old.get('day')!=day or old.get('source_stamp')!=p.get('last_edited_time') or stale(old.get('refreshed_at',''),now) or not covers_exist(entries))
    if day in recent_days:
        groups=[g for g in children(p['id']) if g['type']=='column_list']
        if not groups: raise SystemExit('No entries found in '+day+'; refusing to publish.')
        previous=old.get('groups',{}); updated_groups={}; entries=[]; refreshed=0
        for group in groups:
            cached=previous.get(group['id'],{}); entry=cached.get('entry')
            changed=(not entry or cached.get('source_stamp')!=group.get('last_edited_time') or stale(cached.get('refreshed_at',''),now,1) or not covers_exist([entry]))
            if changed:
                entry=parse_group(group,day)
                if not entry: raise SystemExit('Cannot parse resource in '+day+': '+group['id'])
                updated_groups[group['id']]={'source_stamp':group.get('last_edited_time'),'refreshed_at':now.isoformat(),'entry':entry}; refreshed+=1
            else: updated_groups[group['id']]=cached
            entries.append(entry)
        updated_pages[p['id']]={'day':day,'source_stamp':p.get('last_edited_time'),'refreshed_at':now.isoformat(),'entries':entries,'groups':updated_groups}
        print(day,len(entries),'checked,',refreshed,'groups refreshed',flush=True)
    elif needs_refresh:
        entries=parse_page(p['id'],day)
        if not entries: raise SystemExit('No entries found in '+day+'; refusing to publish.')
        updated_pages[p['id']]={'day':day,'source_stamp':p.get('last_edited_time'),'refreshed_at':now.isoformat(),'entries':entries}
        print(day,len(entries),'refreshed',flush=True)
    else:
        updated_pages[p['id']]=old
        print(day,len(entries),'cached',flush=True)
    items.extend(entries)
if len(items)<350: raise SystemExit('Too few shows; refusing to publish incomplete catalog.')
items.sort(key=lambda x:(x['date'],x.get('added_at','')),reverse=True)
registration=register_items(items)
ids=None
using_cached_ids=False
if registration:
    try:
        ids,dramas,stored_options,names=registration
        drama_ids.update(ids); drama_names.update(names)
        sync_review_options(items,ids,dramas,stored_options)
    except Exception as e:
        print('警告：选项登记不可用，保持原目录：',registry_error(e),flush=True)
        ids=None
if ids is not None:
    for x in items:
        x['id']=ids[x['_block_id']]
    if os.environ.get('DRAMA_DEDUP_ENABLED') == '1':
        kept={};output=[]
        for x in items:
            if x['id'] in kept:
                print('隐藏旧发布：',x['title'],x['date'],'保留',kept[x['id']]['date'],flush=True)
            else: kept[x['id']]=x;output.append(x)
    else:
        output=items
else:
    output=items
    use_cached_drama_ids(items,drama_ids)
    using_cached_ids=True
for x in output:
    x.pop('title_zh',None); x.pop('title_en',None)
    x.update({k:v for k,v in drama_names.get(x.get('_block_id'),{}).items() if k in ('title_zh','title_en') and isinstance(v,str) and v})
if len(output)<350:raise SystemExit('Too few shows after deduplication; refusing to publish incomplete catalog.')
output=[{k:v for k,v in x.items() if k!='_block_id' and (ids is not None or using_cached_ids or k!='id')} for x in output]
(out/'data.json').write_text(json.dumps({'generated':now.isoformat(),'items':output},ensure_ascii=False),encoding='utf-8')
tmp=cache_file.with_suffix('.tmp'); tmp.write_text(json.dumps({'version':3,'pages':updated_pages,'images':image_cache,'home_groups':updated_home,'drama_ids':drama_ids,'drama_names':drama_names},ensure_ascii=False),encoding='utf-8');tmp.replace(cache_file)
print('Built',len(output),'shows; source entries',len(items))
