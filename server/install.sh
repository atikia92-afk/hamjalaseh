#!/usr/bin/env bash
set -euo pipefail
source_dir=${1:?Provide the uploaded server source directory}
[[ -f $source_dir/speech_service.py && -f $source_dir/ashvin-speech.service ]]
install -d -m 0755 /opt/ashvin
install -d -m 0700 /etc/ashvin
install -m 0644 "$source_dir/minutes_service.py" /opt/ashvin/minutes_service.py
install -m 0644 "$source_dir/minutes_pipeline.py" /opt/ashvin/minutes_pipeline.py
install -m 0644 "$source_dir/long_minutes.py" /opt/ashvin/long_minutes.py
install -m 0644 "$source_dir/minutes_learning.py" /opt/ashvin/minutes_learning.py
install -m 0644 "$source_dir/meeting_store.py" /opt/ashvin/meeting_store.py
install -m 0644 "$source_dir/test_workspace.py" /opt/ashvin/test_workspace.py
install -m 0644 "$source_dir/test_learning.py" /opt/ashvin/test_learning.py
install -m 0644 "$source_dir/test_evidence_bounds.py" /opt/ashvin/test_evidence_bounds.py
install -m 0644 "$source_dir/test_json_generation.py" /opt/ashvin/test_json_generation.py
install -m 0644 "$source_dir/test_pipeline.py" /opt/ashvin/test_pipeline.py
install -m 0644 "$source_dir/test_text_jobs.py" /opt/ashvin/test_text_jobs.py
install -m 0644 "$source_dir/configure_minutes.py" /opt/ashvin/configure_minutes.py
install -m 0644 "$source_dir/test_minutes.py" /opt/ashvin/test_minutes.py
install -m 0644 "$source_dir/test_workflow.py" /opt/ashvin/test_workflow.py
install -m 0644 "$source_dir/test_cloudflare.py" /opt/ashvin/test_cloudflare.py
install -m 0644 "$source_dir/speech_service.py" /opt/ashvin/speech_service.py
install -m 0644 "$source_dir/test_speech_service.py" /opt/ashvin/test_speech_service.py
(cd /opt/ashvin && python3 -m unittest -v test_speech_service test_minutes test_workflow test_cloudflare test_pipeline test_text_jobs test_learning test_evidence_bounds test_json_generation test_workspace)
if [[ ! -f /etc/ashvin/access.sha256 ]]; then
  python3 - <<'PY'
import hashlib, os, pwd, secrets
from pathlib import Path
token=secrets.token_urlsafe(32)
Path('/etc/ashvin/access.sha256').write_text(hashlib.sha256(token.encode()).hexdigest())
os.chmod('/etc/ashvin/access.sha256',0o600)
path=Path('/home/atie/.ashvin-processing-access.txt')
path.write_text('کد دسترسی خصوصی پردازش اشوین\n\n'+token+'\n\nاین کد را فقط در بخش پردازش صدا در https://ashvin.atiekiaee.ir وارد کنید. آن را عمومی نکنید.\n',encoding='utf-8')
owner=pwd.getpwnam('atie')
os.chown(path,owner.pw_uid,owner.pw_gid)
os.chmod(path,0o600)
print('Created protected access-code file; no credential printed.')
PY
fi
install -m 0644 "$source_dir/ashvin-speech.service" /etc/systemd/system/ashvin-speech.service
install -m 0644 "$source_dir/nginx-location.conf" /etc/nginx/snippets/ashvin-speech.conf
python3 - <<'PY'
from pathlib import Path
p=Path('/etc/nginx/sites-available/atiekiaee.ir')
text=p.read_text()
anchor='    include /etc/nginx/snippets/atiekiaee-contact.conf;'
line='    include /etc/nginx/snippets/ashvin-speech.conf;'
if line not in text:
    assert text.count(anchor)==1
    Path('/etc/nginx/sites-available/atiekiaee.ir.before-ashvin').write_text(text)
    p.write_text(text.replace(anchor,anchor+'\n'+line))
PY
if ! nginx -t; then
  if [[ -f /etc/nginx/sites-available/atiekiaee.ir.before-ashvin ]]; then
    cp /etc/nginx/sites-available/atiekiaee.ir.before-ashvin /etc/nginx/sites-available/atiekiaee.ir
  fi
  exit 1
fi
systemctl daemon-reload
systemctl enable --now ashvin-speech.service
systemctl restart ashvin-speech.service
for attempt in {1..10}; do
  if curl --noproxy '*' -fsS http://127.0.0.1:8766/status >/dev/null; then break; fi
  sleep 1
done
curl --noproxy '*' -fsS http://127.0.0.1:8766/status
systemctl reload nginx
printf '\nAshvin processing backend installed.\n'
