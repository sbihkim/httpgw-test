# Aspera HTTP Gateway 전송 테스트 페이지

이 패키지는 HTTP Gateway JavaScript SDK와 HSTS Node API를 사용하여 업로드와 다운로드를 시험합니다.

## 보안 구조

- 브라우저는 Gateway에만 HTTPS/WebSocket으로 연결합니다.
- `server.py`만 HSTS Node API에 연결하여 짧은 수명의 transfer spec을 발급합니다.
- 브라우저에서 HSTS Node API URL과 Node API 사용자를 선택할 수 있습니다. URL은 서버의 허용 목록에 있어야 합니다.
- Node API 비밀번호는 브라우저에 저장하지 않으며, 전송 요청에만 사용됩니다. 빈 값이면 서버 환경 파일의 기본 비밀번호를 사용합니다.
- 업로드 경로는 환경 파일에서 고정합니다. 연결 후 Node API 계정이 볼 수 있는 docroot와 지정된 다운로드 디렉터리의 파일 목록을 표시합니다.
- 다운로드는 지정된 다운로드 디렉터리에 표시된 직접 파일 하나만 선택할 수 있습니다. 사용자는 임의의 HSTS 경로를 지정할 수 없습니다.
- 업로드 시 백엔드는 브라우저에서 선택한 단일 파일명을 transfer spec의 `source`에 넣어 SDK가 해당 입력 파일과 바인딩할 수 있게 합니다.

## 1. HSTS 준비

`gwtest` 전송 사용자의 docroot를 테스트 디렉터리로 제한하고, `gwapi` Node API 계정을 연결합니다.

```bash
mkdir -p /data/aspera-gateway-test/{upload,download}
useradd -m gwtest
chown -R gwtest:gwtest /data/aspera-gateway-test
/opt/aspera/bin/asconfigurator -x "set_user_data;user_name,gwtest;absolute,/data/aspera-gateway-test"
/opt/aspera/bin/asnodeadmin -au gwapi -p '<Node_API_password>' -x gwtest
systemctl restart asperanoded
```

HSTS GUI에서 `gwtest`의 Incoming/Outgoing Transfers authorization을 `token`으로 설정합니다. Node API HTTPS 포트는 기본 9092입니다.

## 2. IBM SDK 배치

IBM API Hub의 **Aspera HTTP Gateway JavaScript SDK**를 내려받아, SDK의 JavaScript 파일을 다음 이름으로 배치합니다.

```bash
cp /다운로드/http-gateway.js /opt/httpgw-test/static/http-gateway.js
```

## 3. RHEL 9.6 웹 서버 설치

Nginx + Gunicorn 조합을 사용합니다. Nginx는 TLS와 큰 HTTP 요청을 처리하고, Gunicorn은 Node API 비밀번호를 보호하는 백엔드를 실행합니다.

```bash
dnf install -y nginx python3 python3-pip
useradd --system --home-dir /opt/httpgw-test --shell /sbin/nologin httpgwtest
mkdir -p /opt/httpgw-test /etc/httpgw-test
cp -a . /opt/httpgw-test/
chown -R root:root /opt/httpgw-test

python3 -m venv /opt/httpgw-test/venv
/opt/httpgw-test/venv/bin/pip install --upgrade pip
/opt/httpgw-test/venv/bin/pip install -r /opt/httpgw-test/requirements.txt

install -m 600 -o root -g httpgwtest deploy/httpgw-test.env.example /etc/httpgw-test/httpgw-test.env
vi /etc/httpgw-test/httpgw-test.env
```

`/etc/httpgw-test/httpgw-test.env`에서 `HTTPGW_URL`(기본 HTTP Gateway URL), 기본 HSTS FQDN, Node API 계정/비밀번호, 허용 HSTS 목록, CA 파일, 테스트 경로를 실제 값으로 변경합니다. 여러 HSTS를 사용할 때는 `HSTS_NODE_API_ALLOWED_HOSTS`에 각 FQDN을 쉼표로 구분하여 넣고, CA 파일은 모든 HSTS Node API 인증서를 검증할 수 있는 CA bundle을 사용합니다.

```bash
install -m 644 deploy/httpgw-test.service /etc/systemd/system/httpgw-test.service
install -m 644 deploy/nginx-httpgw-test.conf /etc/nginx/conf.d/httpgw-test.conf
vi /etc/nginx/conf.d/httpgw-test.conf
```

Nginx 설정의 `server_name` 및 TLS 인증서 경로를 변경합니다.

```bash
nginx -t
systemctl daemon-reload
systemctl enable --now httpgw-test nginx
firewall-cmd --permanent --add-service=https
firewall-cmd --reload
```

## 4. HTTP Gateway CORS 및 URL

HTTP Gateway의 `/opt/aspera/httpgateway/config/gatewayconfig.properties`에 테스트 페이지 Origin을 등록합니다.

```properties
serverconfig.cors=["https://test.example.com"]
transferconfig.authorized_hsts_nodes=["hsts01.example.com"]
```

HTTP Gateway가 8443에서 HTTPS를 수신하는 경우 페이지의 **HTTP Gateway URL**에는 다음을 입력합니다.

```text
https://gateway.example.com:8443/aspera/http-gwy/v1/
```

변경 후 Gateway를 재시작합니다.

```bash
systemctl restart aspera_httpgateway
```

`HTTPGW_URL`을 설정하면 페이지의 Gateway URL 입력란에 이 값이 미리 채워지고, 변경하지 않으면 그대로 사용됩니다(입력란을 비워도 동일). `.../aspera/http-gwy`만 적어도 `/v1/`이 자동으로 붙습니다. 페이지를 열 때 자동으로 연결하지 않으려면 `HTTPGW_AUTO_CONNECT=false`로 설정합니다. 값을 바꾼 뒤에는 `systemctl restart httpgw-test`가 필요합니다.

## 5. 시험

1. `https://test.example.com`에 접속합니다. `HTTPGW_URL`이 설정되어 있으면 자동으로 Gateway에 연결됩니다.
2. (자동 연결이 꺼져 있거나 URL을 바꾸려면) Gateway URL을 입력하고 **Connect to Gateway**를 누릅니다.
3. 작은 파일부터 업로드합니다.
4. HSTS의 `upload` 디렉터리를 확인합니다.
5. `DOWNLOAD_DIRECTORY`에 테스트 파일을 준비합니다. 연결 뒤 docroot와 해당 디렉터리의 목록이 표시됩니다.
6. 목록에서 파일 하나를 선택한 뒤 **다운로드 시작**을 누릅니다.

문제 확인:

```bash
systemctl status httpgw-test aspera_httpgateway
journalctl -u httpgw-test -f
journalctl -u aspera_httpgateway -f
```

## 제한 사항

- HTTP Gateway는 0-byte 파일, 디렉터리 업로드, 전송 재개를 지원하지 않습니다.
- 업로드 중에는 브라우저 페이지를 닫지 마십시오.
- 테스트 완료 후 Node API 계정/전송 사용자와 방화벽 예외를 제거하거나 운영용 계정으로 교체하십시오.

