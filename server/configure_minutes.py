"""Run on the server with sudo. Never pass the key as a command argument."""
import getpass
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path
from minutes_service import CLOUDFLARE_MODEL, provider_settings

def verify_key(key,config=None):
    if not key or len(key)>8192 or any(c.isspace() for c in key):
        raise ValueError('Invalid key; nothing changed.')
    config=config or {'provider':'openai','api_key':key}
    provider,endpoint,model=provider_settings(config)
    payload={'model':model,'messages':[{'role':'user','content':'Reply with OK.'}],'max_tokens':64}
    if provider=='cloudflare':
        payload['max_completion_tokens']=payload.pop('max_tokens')
        payload['store']=False
        payload['chat_template_kwargs']={'enable_thinking':False}
    request=urllib.request.Request(endpoint,data=json.dumps(payload).encode(),
        headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(request,timeout=30) as response:
            result=json.loads(response.read(64000))
        if not result.get('choices'):
            raise ValueError('The provider returned no response; nothing changed.')
    except urllib.error.HTTPError as error:
        messages={401:'The API key was not accepted.',403:'The account, region or model does not have access.',429:'Check API credits, billing and limits.'}
        if provider=='cloudflare':
            messages[403]='Check this account ID, Workers AI token permissions and model access.'
            messages[429]='The free daily allocation or current capacity is exhausted; retry later without upgrading.'
        raise ValueError(messages.get(error.code,'The provider rejected the validation request.')+' Nothing changed.') from None
    except (OSError,KeyError,json.JSONDecodeError):
        raise ValueError('Cannot validate the provider connection; nothing changed.') from None

if __name__=='__main__':
    directory=Path('/var/lib/ashvin')
    if not directory.is_dir():raise SystemExit('Install and start Ashvin first.')
    provider='openai' if '--openai' in sys.argv else 'cloudflare'
    config={'provider':provider}
    if provider=='cloudflare':
        config['account_id']=input('Cloudflare Account ID: ').strip()
        config['model']=CLOUDFLARE_MODEL
        if input('Confirm this account uses Workers Free (type FREE): ').strip()!='FREE':
            raise SystemExit('No configuration saved. Keep Workers on Free to avoid overage charges.')
        config['free_plan_confirmed']=True
    key=getpass.getpass(('Cloudflare Workers AI token' if provider=='cloudflare' else 'OpenAI API key')+' (hidden): ').strip()
    config['api_key']=key
    try:verify_key(key,config)
    except ValueError as error:raise SystemExit(str(error)) from None
    destination=directory/'text-provider.json'
    temporary=directory/'text-provider.json.new'
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as output:json.dump(config,output)
    owner=directory.stat()
    os.chown(temporary,owner.st_uid,owner.st_gid)
    os.chmod(temporary,0o600)
    os.replace(temporary,destination)
    print('Connection verified and private configuration saved. The validation used one tiny API request. No restart is required; waiting workflows will resume automatically.')
