## 1. RHEL 9.6 서버 설정

Python3를  사용합니다. 
다음과 같이 venv 디렉토리에 필요 패키지를 추가 합니다. 

```bash
python3 -m venv /opt/httpgw-test/venv
/opt/httpgw-test/venv/bin/pip install --upgrade pip
/opt/httpgw-test/venv/bin/pip install -r /opt/httpgw-test/requirements.txt
```