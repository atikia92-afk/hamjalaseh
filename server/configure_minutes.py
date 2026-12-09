"""Run on the server with sudo. Never pass the key as a command argument."""
import getpass
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

def verify_key(key):
    if not key or len(key)>8192 or any(c.isspace() for c in key):
        raise ValueError('Invalid key; nothing changed.')
    payload={'model':'gpt-4.1-mini','messages':[{'role':'user','content':'Reply with OK.'}],'max_tokens':8}
    request=urllib.request.Request('https://api.openai.com/v1/chat/completions',data=json.dumps(payload).encode(),
        headers={'Authorization':'Bearer '+key,'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(request,timeout=30) as response:
            result=json.loads(response.read(64000))
        if not result.get('choices'):
            raise ValueError('The provider returned no response; nothing changed.')
    except urllib.error.HTTPError as error:
        messages={401:'The API key was not accepted.',403:'The account, region or model does not have access.',429:'Check API credits, billing and limits.'}
        raise ValueError(messages.get(error.code,'The provider rejected the validation request.')+' Nothing changed.') from None
    except (OSError,KeyError,json.JSONDecodeError):
        raise ValueError('Cannot validate the provider connection; nothing changed.') from None

if __name__=='__main__':
    directory=Path('/var/lib/ashvin')
    if not directory.is_dir():raise SystemExit('Install and start Ashvin first.')
    key=getpass.getpass('OpenAI API key (hidden): ').strip()
    try:verify_key(key)
    except ValueError as error:raise SystemExit(str(error)) from None
    destination=directory/'text-provider.json'
    temporary=directory/'text-provider.json.new'
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as output:json.dump({'api_key':key,'model':'gpt-4.1-mini'},output)
    owner=directory.stat()
    os.chown(temporary,owner.st_uid,owner.st_gid)
    os.chmod(temporary,0o600)
    os.replace(temporary,destination)
    print('Connection verified and private configuration saved. The validation used one tiny API request. No restart is required; waiting workflows will resume automatically.')
