"""Evidence-linked Persian minutes. Credentials stay in the private state directory."""
import hashlib
import json
import math
import re
import urllib.error
import urllib.request
from pathlib import Path


class MinutesError(Exception):
    def __init__(self, code, message, status=503):
        super().__init__(message)
        self.code, self.status = code, status

CLOUDFLARE_MODEL='@cf/google/gemma-4-26b-a4b-it'
REPORT_STAGES={'extract_meeting','compose_meeting','coverage_meeting','review_meeting'}

def provider_settings(config):
    provider=config.get('provider','openai')
    key=config.get('api_key')
    if not isinstance(key,str) or not key.strip() or any(c.isspace() for c in key):
        raise ValueError('Missing provider credential')
    if provider=='cloudflare':
        account=config.get('account_id','')
        if not isinstance(account,str) or not re.fullmatch(r'[a-fA-F0-9]{32}',account):
            raise ValueError('Invalid Cloudflare account ID')
        if config.get('model',CLOUDFLARE_MODEL)!=CLOUDFLARE_MODEL or config.get('free_plan_confirmed') is not True:
            raise ValueError('Only the selected model on the confirmed Workers Free plan is allowed')
        return provider,f'https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1/chat/completions',CLOUDFLARE_MODEL
    if provider=='openai':
        return provider,'https://api.openai.com/v1/chat/completions',config.get('model','gpt-4.1-mini')
    raise ValueError('Unsupported text provider')

def load_config(directory):
    config=json.loads((Path(directory)/'text-provider.json').read_text())
    provider_settings(config)
    return config

def provider_name(directory):
    try:return load_config(directory).get('provider','openai')
    except (OSError,ValueError,TypeError,AttributeError):return None


def source_digest(segments):
    return hashlib.sha256(json.dumps(segments, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def configured(directory):
    return provider_name(directory) is not None


def validate_report(data, segments):
    if not isinstance(data, dict):
        raise ValueError('Invalid report')
    def text(value, limit=12000):
        if not isinstance(value, str) or len(value)>limit:
            raise ValueError('Invalid text')
        return value.strip()
    def evidence(item):
        refs=item.get('segmentIds')
        if not isinstance(refs, list) or not refs or len(refs)>30 or any(type(i) is not int or not 0<=i<len(segments) for i in refs):
            raise ValueError('Every item requires valid transcript evidence')
        return list(dict.fromkeys(refs))
    result={'title':text(data.get('title'),200),'summary':text(data.get('summary'))}
    speakers={s['speaker'] for s in segments if s.get('speaker')}
    for group in ('topics','decisions','actions','openQuestions'):
        items=data.get(group)
        if not isinstance(items,list) or len(items)>max(40,len(segments)*4):
            raise ValueError('Invalid report section')
        result[group]=[]
        for item in items:
            if not isinstance(item,dict):
                raise ValueError('Invalid report item')
            clean={'segmentIds':evidence(item)}
            if group=='topics':
                clean.update(title=text(item.get('title'),200),summary=text(item.get('summary')))
            else:
                clean['text']=text(item.get('text'))
            if group=='decisions':
                if item.get('status') not in ('agreed','proposed'):
                    raise ValueError('Invalid decision status')
                clean['status']=item['status']
            if group=='actions':
                owner=item.get('ownerSpeaker')
                clean['ownerSpeaker']=owner if owner in speakers else None
                clean['dueText']=text(item['dueText'],200) if item.get('dueText') is not None else None
            result[group].append(clean)
    warnings=data.get('warnings',[])
    if not isinstance(warnings,list) or len(warnings)>15:
        raise ValueError('Invalid warnings')
    result['warnings']=[text(value,1000) for value in warnings]
    return result


def report_schema():
    refs={'type':'array','minItems':1,'maxItems':30,'items':{'type':'integer','minimum':0}}
    def obj(properties):
        return {'type':'object','properties':properties,'required':list(properties),'additionalProperties':False}
    string={'type':'string'}
    return obj({'title':string,'summary':string,
        'topics':{'type':'array','items':obj({'title':string,'summary':string,'segmentIds':refs})},
        'decisions':{'type':'array','items':obj({'text':string,'status':{'type':'string','enum':['agreed','proposed']},'segmentIds':refs})},
        'actions':{'type':'array','items':obj({'text':string,'ownerSpeaker':{'type':['string','null']},'dueText':{'type':['string','null']},'segmentIds':refs})},
        'openQuestions':{'type':'array','items':obj({'text':string,'segmentIds':refs})},
        'warnings':{'type':'array','items':string}})


def bounded_evidence_schema(schema,segment_ids,max_refs=5):
    """Constrain decoding to real source IDs and short witness lists, without mutating input."""
    ids=list(segment_ids)
    if not ids or any(type(i) is not int or i<0 for i in ids) or type(max_refs) is not int or max_refs<1:
        raise ValueError('Invalid source ID bounds')
    ids=sorted(set(ids))
    def visit(value):
        if isinstance(value,list):return [visit(x) for x in value]
        if not isinstance(value,dict):return value
        result={k:visit(v) for k,v in value.items()}
        properties=result.get('properties',{})
        if 'segmentIds' in properties:
            original=properties['segmentIds'];minimum=original.get('minItems',0)
            existing=original.get('items',{}).get('enum',ids)
            permitted=[i for i in ids if i in existing]
            if not permitted:raise ValueError('Empty source ID intersection')
            properties['segmentIds']={'type':'array','minItems':minimum,'maxItems':min(max_refs,len(permitted)),
                'items':{'type':'integer','enum':permitted}}
        if 'segmentId' in properties:
            permitted=[i for i in ids if i in properties['segmentId'].get('enum',ids)]
            if not permitted:raise ValueError('Empty source ID intersection')
            properties['segmentId']={'type':'integer','enum':permitted}
        return result
    return visit(schema)


def validate_evidence_bounds(value,segment_ids,max_refs=5):
    """Recheck locally even if an upstream decoder ignores JSON Schema constraints."""
    allowed=set(segment_ids)
    def visit(item):
        if isinstance(item,list):
            for child in item:visit(child)
        elif isinstance(item,dict):
            if 'segmentIds' in item:
                refs=item['segmentIds']
                if not isinstance(refs,list) or len(refs)>max_refs or any(type(i) is not int or i not in allowed for i in refs):
                    raise ValueError('Invalid source reference bounds')
            if 'segmentId' in item and (type(item['segmentId']) is not int or item['segmentId'] not in allowed):
                raise ValueError('Invalid source reference bounds')
            for child in item.values():visit(child)
    visit(value)


def validate_json_schema(value,schema):
    """Validate the bounded JSON Schema subset emitted by Ashvin, without coercion."""
    def visit(item,spec):
        types=spec.get('type');types=types if isinstance(types,list) else [types] if types else []
        valid={'object':isinstance(item,dict),'array':isinstance(item,list),'string':isinstance(item,str),
            'integer':type(item) is int,'number':type(item) is int or (type(item) is float and math.isfinite(item)),
            'boolean':type(item) is bool,'null':item is None}
        if types and not any(valid.get(t,False) for t in types):raise ValueError('Invalid model output schema')
        if 'enum' in spec and not any(type(item) is type(x) and item==x for x in spec['enum']):
            raise ValueError('Invalid model output schema')
        if isinstance(item,dict):
            properties=spec.get('properties',{})
            if not set(spec.get('required',[]))<=set(item):raise ValueError('Invalid model output schema')
            if spec.get('additionalProperties') is False and not set(item)<=set(properties):raise ValueError('Invalid model output schema')
            for key,child in item.items():
                if key in properties:visit(child,properties[key])
        elif isinstance(item,list):
            if not spec.get('minItems',0)<=len(item)<=spec.get('maxItems',len(item)):
                raise ValueError('Invalid model output schema')
            for child in item:visit(child,spec.get('items',{}))
        elif isinstance(item,str):
            if not spec.get('minLength',0)<=len(item)<=spec.get('maxLength',len(item)):
                raise ValueError('Invalid model output schema')
        elif type(item) in (int,float):
            if item<spec.get('minimum',item) or item>spec.get('maximum',item):raise ValueError('Invalid model output schema')
    visit(value,schema)


def json_object_content(content):
    if not isinstance(content,str):raise ValueError('Missing JSON content')
    text=content.strip()
    # Accept a single complete JSON code fence, never salvage partial/truncated output.
    match=re.fullmatch(r'```(?:json)?\s*\n([\s\S]*?)\n```',text)
    return json.loads(match.group(1) if match else text)


def request_json(config, prompt, data, schema, name='meeting_minutes', output_budget=None):
    """One bounded request; never log content/credentials or silently change providers."""
    provider,endpoint,model=provider_settings(config)
    original_schema=schema
    text_json=provider=='cloudflare' and name in REPORT_STAGES
    if provider=='cloudflare' and not text_json:
        # Keep generic grammar small, but never remove bounds on source references:
        # an unrestricted integer array can degenerate into endless counting.
        def simple(value):
            if isinstance(value,dict):
                bounded_refs=value.get('type')=='array' and value.get('items',{}).get('type')=='integer' and 'enum' in value.get('items',{})
                omitted=('minimum',) if bounded_refs else ('minItems','maxItems','minimum')
                return {k:simple(v) for k,v in value.items() if k not in omitted}
            if isinstance(value,list):return [simple(v) for v in value]
            return value
        schema=simple(schema)
    budget={'section_minutes':1800,'overview_minutes':1100,'extract_meeting':1500,'coverage_meeting':4000,'compose_meeting':6000,'learning_preferences':1500}.get(name,7000)
    if output_budget is not None:
        if type(output_budget) is not int or not 100<=output_budget<=7000:raise ValueError('Invalid internal output budget')
        budget=output_budget
    payload={'model':model,'temperature':0.2,'max_tokens':budget,
             'response_format':{'type':'json_schema','json_schema':{'name':name,'strict':True,'schema':schema}},
             'messages':[{'role':'system','content':prompt},{'role':'user','content':json.dumps(data,ensure_ascii=False)}]}
    if text_json:
        # Gemma's constrained decoder can loop on integer arrays or JSON whitespace.
        # Generate JSON normally, then enforce the full contract locally instead.
        payload.pop('response_format')
        payload['messages'][0]['content']+=('\nفقط یک شیء JSON کامل و فشرده مطابق قالب زیر بدهید. '
            'هیچ Markdown، کدبلاک یا توضیح بیرون JSON ننویسید. فقط از شماره‌های مجاز استفاده کنید.\nJSON Schema:\n'
            +json.dumps(original_schema,ensure_ascii=False,separators=(',',':')))
    if provider=='cloudflare':
        payload['max_completion_tokens']=payload.pop('max_tokens')
        payload['store']=False
        payload['chat_template_kwargs']={'enable_thinking':False}
    request=urllib.request.Request(endpoint,data=json.dumps(payload).encode(),
                                   headers={'Authorization':'Bearer '+config['api_key'],'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(request,timeout=90 if name=='learning_preferences' else 240 if provider=='cloudflare' else 120) as response:
            raw=response.read(2*1024*1024+1)
            if len(raw)>2*1024*1024:
                raise ValueError('Large response')
            output=json.loads(raw)['choices'][0]
            if output.get('finish_reason')!='stop':
                # Safe diagnostics only: never content, transcript, token or provider body.
                print(json.dumps({'event':'minutes_incomplete_output','stage':name,
                    'reason':'length' if output.get('finish_reason')=='length' else 'incomplete'}),flush=True)
                raise ValueError('Incomplete response')
            value=json_object_content(output['message']['content'])
            if not isinstance(value,dict):raise ValueError('Expected object')
            validate_json_schema(value,original_schema)
            return value
    except urllib.error.HTTPError as error:
        code='minutes_quota' if error.code==429 else 'minutes_provider'
        message='سهمیه رایگان یا ظرفیت کلادفلر تمام شده است؛ بعداً دوباره تلاش کنید. هیچ مدل پولی به‌صورت جایگزین استفاده نمی‌شود.' if provider=='cloudflare' and error.code==429 else 'اعتبار یا دسترسی مدل تحلیل متن را بررسی کنید؛ پیش‌نویس قبلی حفظ شده است.'
        raise MinutesError(code,message) from None
    except TimeoutError:
        raise MinutesError('minutes_timeout','زمان پاسخ‌گویی مدل تحلیل متن تمام شد؛ دوباره تلاش کنید. پیش‌نویس قبلی حفظ شده است.',502) from None
    except (OSError,ValueError,KeyError,IndexError,RecursionError):
        raise MinutesError('minutes_output','خروجی تحلیل متن کامل یا معتبر نبود؛ پیش‌نویس قبلی حفظ شده است.',502) from None


def generate_report(directory, segments, progress=None, checkpoint=None, preferences=None):
    if not configured(directory):
        raise MinutesError('minutes_not_configured','تولید خودکار هنوز به فعال‌سازی مدل تحلیل متن روی سرور نیاز دارد.')
    from minutes_pipeline import run_pipeline,ReviewFailure
    config=load_config(directory)
    try:
        provider,endpoint,model=provider_settings(config)
        format_version='json-text-v1' if provider=='cloudflare' else 'json-schema-v1'
        cache=(lambda key,value:checkpoint(provider+':'+model+':'+format_version+':'+key,value)) if checkpoint else None
        complete=lambda prompt,data,schema,name:request_json(config,prompt,data,schema,name)
        repair=lambda prompt,data,schema,name:request_json(config,prompt,data,schema,name,output_budget=4000 if name=='extract_meeting' else None)
        report=run_pipeline(segments,complete,progress,cache,preferences,repair_complete=repair)
    except ReviewFailure as error:
        print(json.dumps({'event':'minutes_review_invalid','stage':error.stage,'reason':error.reason}),flush=True)
        raise MinutesError('minutes_review','خروجی یکی از مراحل بازبینی معتبر نبود؛ مراحل معتبر حفظ شده‌اند. دوباره تلاش کنید.',502) from None
    except (ValueError,KeyError,IndexError,TypeError):
        raise MinutesError('minutes_review','بازبینی صورت‌جلسه کامل یا معتبر نبود؛ پیش‌نویس قبلی حفظ شده است. دوباره تلاش کنید.',502) from None
    report['_provider']=config.get('provider','openai')
    return report
