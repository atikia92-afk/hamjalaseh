"""Evidence-linked Persian minutes. Credentials stay in the private state directory."""
import hashlib
import json
import re
import urllib.error
import urllib.request
from pathlib import Path


class MinutesError(Exception):
    def __init__(self, code, message, status=503):
        super().__init__(message)
        self.code, self.status = code, status

CLOUDFLARE_MODEL='@cf/google/gemma-4-26b-a4b-it'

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
        if not isinstance(items,list) or len(items)>40:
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


def request_json(config, prompt, data, schema, name='meeting_minutes', output_budget=None):
    """One bounded request; never log content/credentials or silently change providers."""
    provider,endpoint,model=provider_settings(config)
    if provider=='cloudflare':
        # Keep the decoding grammar small; cardinality and IDs are checked locally.
        def simple(value):
            if isinstance(value,dict):return {k:simple(v) for k,v in value.items() if k not in ('minItems','maxItems','minimum')}
            if isinstance(value,list):return [simple(v) for v in value]
            return value
        schema=simple(schema)
    budget={'extract_meeting':1500,'coverage_meeting':4000,'compose_meeting':6000,'learning_preferences':1500}.get(name,7000)
    if output_budget is not None:
        if type(output_budget) is not int or not 100<=output_budget<=7000:raise ValueError('Invalid internal output budget')
        budget=output_budget
    payload={'model':model,'temperature':0.2,'max_tokens':budget,
             'response_format':{'type':'json_schema','json_schema':{'name':name,'strict':True,'schema':schema}},
             'messages':[{'role':'system','content':prompt},{'role':'user','content':json.dumps(data,ensure_ascii=False)}]}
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
            value=json.loads(output['message']['content'])
            if not isinstance(value,dict):raise ValueError('Expected object')
            return value
    except urllib.error.HTTPError as error:
        code='minutes_quota' if error.code==429 else 'minutes_provider'
        message='سهمیه رایگان یا ظرفیت کلادفلر تمام شده است؛ بعداً دوباره تلاش کنید. هیچ مدل پولی به‌صورت جایگزین استفاده نمی‌شود.' if provider=='cloudflare' and error.code==429 else 'اعتبار یا دسترسی مدل تحلیل متن را بررسی کنید؛ پیش‌نویس قبلی حفظ شده است.'
        raise MinutesError(code,message) from None
    except TimeoutError:
        raise MinutesError('minutes_timeout','زمان پاسخ‌گویی مدل تحلیل متن تمام شد؛ دوباره تلاش کنید. پیش‌نویس قبلی حفظ شده است.',502) from None
    except (OSError,ValueError,KeyError,IndexError):
        raise MinutesError('minutes_output','خروجی تحلیل متن کامل یا معتبر نبود؛ پیش‌نویس قبلی حفظ شده است.',502) from None


def generate_report(directory, segments, progress=None, checkpoint=None, preferences=None):
    if not configured(directory):
        raise MinutesError('minutes_not_configured','تولید خودکار هنوز به فعال‌سازی مدل تحلیل متن روی سرور نیاز دارد.')
    from minutes_pipeline import run_pipeline,ReviewFailure
    config=load_config(directory)
    try:
        provider,endpoint,model=provider_settings(config)
        cache=(lambda key,value:checkpoint(provider+':'+model+':'+key,value)) if checkpoint else None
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
