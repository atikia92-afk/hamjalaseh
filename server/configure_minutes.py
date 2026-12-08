"""Run on the server with sudo. Never pass the key as a command argument."""
import getpass
import json
import os
from pathlib import Path

if __name__=='__main__':
    directory=Path('/var/lib/ashvin')
    if not directory.is_dir():raise SystemExit('Install and start Ashvin first.')
    key=getpass.getpass('OpenAI API key (hidden): ').strip()
    if not key or any(c.isspace() for c in key):raise SystemExit('Invalid key; nothing changed.')
    destination=directory/'text-provider.json'
    temporary=directory/'text-provider.json.new'
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(fd,'w') as output:json.dump({'api_key':key,'model':'gpt-4.1-mini'},output)
    owner=directory.stat()
    os.chown(temporary,owner.st_uid,owner.st_gid)
    os.chmod(temporary,0o600)
    os.replace(temporary,destination)
    print('Private text-model configuration saved. The key was not printed. No restart is required.')
